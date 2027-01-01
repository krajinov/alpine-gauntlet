import type {
  Chasm,
  GameEvent,
  GameEventType,
  GameState,
  Obstacle,
  ObstacleKind,
  Perk,
  TelemetryData,
  TelemetrySource,
  ThreatKind,
  ThreatState,
  WorkoutPlan,
  WorkoutSegment,
} from '../types/game';
import type { KeyboardControls } from '../telemetry/ble';
import { SPRINT_MIN_PERCENT, powerToPercentFtp, zoneForPercent } from './workout';

export const DEFAULT_FTP = 250;
export const MIN_FTP = 100;
export const MAX_FTP = 600;

const GRAVITY = 22;
const RIDER_HALF_LENGTH = 0.42;
const IMPULSE_MAX = 100;
const JUMP_IMPULSE_COST = 28;
const LATERAL_LIMIT = 4.25;
const START_SHIELD = 100;

const THREAT_BASE_MAX = 7.2;
const THREAT_CATCH_GAP = 0.7;

/** Roguelike perk pool. Every effect is implemented in GameLoop. */
export const PERKS: readonly Perk[] = [
  {
    id: 'tailwind',
    name: 'Valley Tailwind',
    glyph: '≋',
    description: '+8% cruising speed per level.',
    accent: '#6fdcff',
    maxLevel: 2,
  },
  {
    id: 'plating',
    name: 'Reinforced Plating',
    glyph: '⬢',
    description: '+30 max shield and restore 30 shield per level.',
    accent: '#7ef0ba',
    maxLevel: 2,
  },
  {
    id: 'climber',
    name: 'Diesel Climber',
    glyph: '▲',
    description: '+9% speed at Z3–Z4 during rockfall climbs per level.',
    accent: '#ffd166',
    maxLevel: 2,
  },
  {
    id: 'beastbane',
    name: 'Beastbane',
    glyph: '✦',
    description: 'Beasts close 30% slower and start 1.2 m farther back per level.',
    accent: '#ff9b6a',
    maxLevel: 2,
  },
  {
    id: 'quickcharge',
    name: 'Capacitor Legs',
    glyph: 'ϟ',
    description: 'Sprint impulse charges 35% faster per level.',
    accent: '#ffe66d',
    maxLevel: 2,
  },
  {
    id: 'recovery',
    name: 'Alpine Recovery',
    glyph: '✚',
    description: '+1.5 shield/s and +2% speed during Z1–Z2 recovery segments per level.',
    accent: '#8fe3ff',
    maxLevel: 2,
  },
  {
    id: 'feather',
    name: 'Featherweight Wheels',
    glyph: '◇',
    description: '+20% jump lift from impulse and 15% less speed lost on hits per level.',
    accent: '#d8c7ff',
    maxLevel: 2,
  },
  {
    id: 'magnet',
    name: 'Line Hunter',
    glyph: '◎',
    description: 'Obstacle hitboxes are 12% narrower and clean dodges restore +2 impulse per level.',
    accent: '#a7f3d0',
    maxLevel: 2,
  },
  {
    id: 'secondwind',
    name: 'Second Wind',
    glyph: '↻',
    description: 'Shield regenerates +0.35/s at all times per level.',
    accent: '#9ef01a',
    maxLevel: 2,
  },
  {
    id: 'descender',
    name: 'Gravel Descender',
    glyph: '▼',
    description: 'Slowdown after hits lasts 25% less time and invulnerability lasts 0.2 s longer per level.',
    accent: '#ffb4a2',
    maxLevel: 2,
  },
];

export interface GameLoopOptions {
  plan: WorkoutPlan;
  ftp?: number;
  timeScale?: number;
  source?: TelemetrySource;
  /** Seed for deterministic obstacle/chasm layout. */
  seed?: number;
  onEvent?: (event: GameEvent) => void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampTimeScale(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return clamp(value, 1, 4);
}

function emptyThreat(): ThreatState {
  return {
    active: false,
    kind: null,
    distance: 0,
    maxDistance: THREAT_BASE_MAX,
    catchThreshold: THREAT_CATCH_GAP,
    closingRate: 0,
  };
}

/**
 * Core deterministic game simulation.
 * Owns workout progression, physics, impulses, rubber-band threat, shield
 * penalties (always non-fatal) and the roguelike perk draft.
 */
export class GameLoop {
  readonly state: GameState;

  private readonly plan: WorkoutPlan;
  private readonly onEvent: ((event: GameEvent) => void) | undefined;
  private readonly baseSeed: number;
  private readonly segmentOffsets: number[];

  private ftp: number;
  private timeScale: number;
  private defaultSource: TelemetrySource;

  private rngState = 1;
  private restartCount = 0;
  private nextEntityId = 1;
  private readonly draftTriggered = new Set<number>();

  private hitCooldown = 0;
  private slowTimer = 0;
  private jumpCooldown = 0;
  private spawnTimer = 0;
  private nextChasmS = 0;
  /** Segment-local time of the last predator catch; -Infinity when never caught. */
  private lastCatchAt = Number.NEGATIVE_INFINITY;

  constructor(options: GameLoopOptions) {
    this.plan = options.plan;
    this.onEvent = options.onEvent;
    this.baseSeed = (options.seed ?? ((Date.now() ^ 0x9e3779b9) >>> 0)) >>> 0;
    this.ftp = clamp(Math.round(options.ftp ?? DEFAULT_FTP), MIN_FTP, MAX_FTP);
    this.timeScale = clampTimeScale(options.timeScale ?? 1);
    this.defaultSource = options.source ?? 'simulation';

    this.segmentOffsets = [];
    let cursor = 0;
    for (const segment of this.plan.segments) {
      this.segmentOffsets.push(cursor);
      cursor += segment.durationSec;
    }

    this.state = this.buildFreshState();
    this.resetRuntime();
    this.enterSegment(0, false);
  }

  /* ---------------------------------------------------------------------- */
  /*  Public controls                                                        */
  /* ---------------------------------------------------------------------- */

  setFtp(ftp: number): void {
    if (!Number.isFinite(ftp)) return;
    this.ftp = clamp(Math.round(ftp), MIN_FTP, MAX_FTP);
    this.applyPower(this.state.power, this.state.cadence, this.state.source, false);
  }

  setTimeScale(timeScale: number): void {
    this.timeScale = clampTimeScale(timeScale);
    this.state.timeScale = this.timeScale;
  }

  setSource(source: TelemetrySource): void {
    this.defaultSource = source;
    this.state.source = source;
  }

  /** Feed the latest real/BLE or simulated telemetry before calling update(). */
  setTelemetry(sample: TelemetryData): void {
    this.applyPower(sample.power, sample.cadence, sample.source, true);
  }

  /** Base wattage for the keyboard simulator. Sprint segments ask for ~82% FTP so Space matters. */
  getSimulationBaseWatts(): number {
    const targetWatts = (this.state.ftp * this.state.segmentTargetFtp) / 100;
    return this.isSprintEvent(this.state.segmentEvent) ? targetWatts * 0.82 : targetWatts;
  }

  /** Simulated time rate (0 while paused/drafting/finished). */
  getSimulationRate(): number {
    return this.state.phase === 'riding' ? this.state.timeScale : 0;
  }

  get isDrafting(): boolean {
    return this.state.phase === 'draft';
  }

  /** Pick one of the three drafted perks by index (0-2). Also used by keys 1-3. */
  pickPerk(index: number): boolean {
    if (this.state.phase !== 'draft' || !this.state.draft.active) return false;
    const perk = this.state.draft.options[index];
    if (!perk) return false;

    const currentLevel = this.state.perks[perk.id] ?? 0;
    if (currentLevel >= perk.maxLevel) return false;
    const nextLevel = currentLevel + 1;
    this.state.perks[perk.id] = nextLevel;

    if (perk.id === 'plating') {
      this.state.maxShield = START_SHIELD + 30 * nextLevel;
      this.state.shield = Math.min(this.state.maxShield, this.state.shield + 30);
    }

    this.state.draft.active = false;
    this.state.draft.options = [];
    this.state.phase = 'riding';
    this.emit('perk_picked', `${perk.name} Lv ${nextLevel} — ${perk.description}`, 'good');
    return true;
  }

  /** Restart the 30-minute run, keeping the rider's FTP and time scale. */
  restart(): void {
    this.restartCount += 1;
    Object.assign(this.state, this.buildFreshState());
    this.resetRuntime();
    this.enterSegment(0, false);
  }

  /** Jump straight to a segment by 0-based index (clamped to valid range). */
  jumpToSegment(index: number): void {
    const maxIndex = this.plan.segments.length - 1;
    const clamped = Number.isFinite(index) ? clamp(Math.floor(index), 0, maxIndex) : 0;

    this.hitCooldown = 0;
    this.slowTimer = 0;
    this.jumpCooldown = 0;

    const state = this.state;
    state.phase = 'riding';
    state.draft = { active: false, options: [] };
    state.obstacles = [];
    state.chasms = [];
    state.airborne = false;
    state.jumpHeight = 0;
    state.verticalSpeed = 0;
    state.steer = 0;
    state.hitFlash = 0;

    this.enterSegment(clamped, true);
  }

  /* ---------------------------------------------------------------------- */
  /*  Main update                                                            */
  /* ---------------------------------------------------------------------- */

  update(dtRealSec: number, controls: KeyboardControls): void {
    if (!Number.isFinite(dtRealSec) || dtRealSec <= 0) return;

    this.state.hitFlash = Math.max(0, this.state.hitFlash - dtRealSec * 2.9);
    if (this.state.phase !== 'riding') return;

    // Clamp huge tab-switch gaps, then sub-step for stable collisions at 2x/4x speed.
    const scaled = Math.min(dtRealSec, 0.1) * this.timeScale;
    const steps = Math.max(1, Math.min(12, Math.ceil(scaled / 0.0334)));
    const subDt = scaled / steps;

    for (let i = 0; i < steps; i += 1) {
      if (this.state.phase !== 'riding') break;
      this.step(subDt, controls, i === 0);
    }
  }

  /* ---------------------------------------------------------------------- */
  /*  State construction                                                     */
  /* ---------------------------------------------------------------------- */

  private buildFreshState(): GameState {
    const first = this.plan.segments[0];
    return {
      phase: 'riding',
      elapsedSec: 0,
      totalDurationSec: this.plan.totalDurationSec,
      segmentIndex: 0,
      segmentCount: this.plan.segments.length,
      segmentName: first.name,
      segmentDescription: first.description,
      segmentEvent: first.event,
      segmentBiome: first.biome,
      segmentZone: first.zone,
      segmentTargetFtp: first.targetPercentFtp,
      segmentElapsed: 0,
      segmentDuration: first.durationSec,
      segmentProgress: 0,
      overallProgress: 0,
      ftp: this.ftp,
      timeScale: this.timeScale,
      source: this.defaultSource,
      power: 0,
      cadence: 0,
      percentFtp: 0,
      riderZone: 1,
      shield: START_SHIELD,
      maxShield: START_SHIELD,
      speed: 0,
      speedKmh: 0,
      distance: 0,
      lateralX: 0,
      steer: 0,
      jumpHeight: 0,
      verticalSpeed: 0,
      airborne: false,
      impulse: 0,
      impulseMax: IMPULSE_MAX,
      sprinting: false,
      obstacles: [],
      chasms: [],
      threat: emptyThreat(),
      draft: { active: false, options: [] },
      perks: {},
      score: 0,
      bonusScore: 0,
      hits: 0,
      caught: 0,
      chasmClears: 0,
      chasmFails: 0,
      dodges: 0,
      combo: 0,
      bestCombo: 0,
      segmentsCleared: 0,
      hitFlash: 0,
    };
  }

  private resetRuntime(): void {
    this.rngState = (this.baseSeed + this.restartCount * 0x9e3779b9) >>> 0;
    this.nextEntityId = 1;
    this.draftTriggered.clear();
    this.hitCooldown = 0;
    this.slowTimer = 0;
    this.jumpCooldown = 0;
    this.spawnTimer = 0;
    this.nextChasmS = 0;
    this.lastCatchAt = Number.NEGATIVE_INFINITY;
  }

  private applyPower(powerWatts: number, cadence: number, source: TelemetrySource, markSource: boolean): void {
    const safePower = Number.isFinite(powerWatts) ? Math.max(0, Math.round(powerWatts)) : 0;
    const safeCadence = Number.isFinite(cadence) ? Math.max(0, Math.round(cadence)) : 0;
    this.state.power = safePower;
    this.state.cadence = safeCadence;
    this.state.ftp = this.ftp;
    this.state.percentFtp = powerToPercentFtp(safePower, this.ftp);
    this.state.riderZone = zoneForPercent(this.state.percentFtp);
    this.state.sprinting = this.state.percentFtp >= SPRINT_MIN_PERCENT;
    if (markSource) this.state.source = source;
  }

  /* ---------------------------------------------------------------------- */
  /*  Segment lifecycle                                                      */
  /* ---------------------------------------------------------------------- */

  private enterSegment(index: number, announce: boolean): void {
    const segment = this.plan.segments[index];
    const state = this.state;

    state.segmentIndex = index;
    state.segmentCount = this.plan.segments.length;
    state.segmentName = segment.name;
    state.segmentDescription = segment.description;
    state.segmentEvent = segment.event;
    state.segmentBiome = segment.biome;
    state.segmentZone = segment.zone;
    state.segmentTargetFtp = segment.targetPercentFtp;
    state.segmentDuration = segment.durationSec;
    state.segmentElapsed = 0;
    state.elapsedSec = this.segmentOffsets[index];
    state.segmentProgress = 0;
    state.overallProgress = clamp(state.elapsedSec / state.totalDurationSec, 0, 1);

    state.obstacles = [];
    state.chasms = [];
    state.threat = emptyThreat();

    this.spawnTimer = 0.9;
    this.nextChasmS = 0;
    this.lastCatchAt = Number.NEGATIVE_INFINITY;

    if (announce) {
      this.emit('segment_start', `${segment.name} — ${this.segmentCue(segment)}`, 'info');
    }

    if (segment.event === 'rockfall') {
      this.spawnObstacleAt(state.distance + 50 + this.nextRandom() * 8);
      this.spawnObstacleAt(state.distance + 80 + this.nextRandom() * 8);
      this.spawnObstacleAt(state.distance + 110 + this.nextRandom() * 8);
    }

    if (this.isChasmEvent(segment.event)) {
      this.nextChasmS = state.distance + 44 + this.nextRandom() * 10;
    }

    if (segment.event === 'chase' || segment.event === 'finale') {
      const fallbackKind: ThreatKind = segment.zone === 6 ? 'dog' : 'bear';
      this.activateThreat(segment.threatKind ?? fallbackKind);
    }

    if (this.shouldOfferDraft(index)) {
      this.beginDraft(index);
    }
  }

  private segmentCue(segment: WorkoutSegment): string {
    switch (segment.event) {
      case 'recovery':
        return 'easy spin, recover shield';
      case 'rockfall':
        return 'hold Z3–Z4 and steer through the rockfall';
      case 'chasm':
        return 'build Z5+ impulse and leap the chasms';
      case 'chase':
        return 'hold Z5–Z6 to outrun the pursuit';
      case 'finale':
        return 'jump the chasms and drop the sled-dog pack';
    }
  }

  private shouldOfferDraft(index: number): boolean {
    const segment = this.plan.segments[index];
    if (index <= 0 || index >= this.plan.segments.length - 1) return false;
    if (this.draftTriggered.has(index)) return false;
    return segment.event === 'recovery' && segment.zone <= 2;
  }

  private beginDraft(index: number): void {
    const options = this.rollDraftOptions(3);
    if (options.length === 0) return;
    this.draftTriggered.add(index);
    this.state.draft = { active: true, options };
    this.state.phase = 'draft';
    this.emit('perk_draft', 'Recovery valley — draft a perk with 1, 2 or 3.', 'info');
  }

  private rollDraftOptions(count: number): Perk[] {
    const available = PERKS.filter((perk) => (this.state.perks[perk.id] ?? 0) < perk.maxLevel);
    for (let i = available.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.nextRandom() * (i + 1));
      [available[i], available[j]] = [available[j], available[i]];
    }
    return available.slice(0, count);
  }

  private completeSegment(): void {
    const state = this.state;
    const finished = this.plan.segments[state.segmentIndex];

    if (state.threat.active) {
      // Only count as "dropped the predator" if it wasn't on your wheel in the final stretch.
      const shookIt = state.segmentElapsed - this.lastCatchAt > 2.5;
      this.endThreat(shookIt);
    }
    state.segmentsCleared += 1;
    state.bonusScore += 100;
    this.emit('segment_complete', `${finished.name} cleared! +100`, 'good');

    const nextIndex = state.segmentIndex + 1;
    if (nextIndex >= this.plan.segments.length) {
      this.finishWorkout();
      return;
    }

    // The next segment begins cleanly at its scheduled offset (draft may pause it).
    this.enterSegment(nextIndex, true);
  }

  private finishWorkout(): void {
    const state = this.state;
    state.phase = 'finished';
    state.elapsedSec = state.totalDurationSec;
    state.segmentElapsed = state.segmentDuration;
    state.segmentProgress = 1;
    state.overallProgress = 1;

    if (state.threat.active) this.endThreat(false);
    state.obstacles = [];
    state.chasms = [];
    state.draft = { active: false, options: [] };

    // Summit bonus: consistency reward + remaining shield.
    state.bonusScore += 250 + Math.floor(state.shield) * 4;
    state.score = Math.floor(state.distance) + state.bonusScore;

    state.speed = 0;
    state.speedKmh = 0;
    state.verticalSpeed = 0;
    state.jumpHeight = 0;
    state.airborne = false;
    state.steer = 0;

    this.emit('workout_complete', 'Summit reached! The Alpine Gauntlet is complete.', 'good');
  }

  private syncTimeline(): void {
    const state = this.state;
    state.segmentProgress = clamp(state.segmentElapsed / state.segmentDuration, 0, 1);
    state.elapsedSec = clamp(
      this.segmentOffsets[state.segmentIndex] + state.segmentElapsed,
      0,
      state.totalDurationSec,
    );
    state.overallProgress = clamp(state.elapsedSec / state.totalDurationSec, 0, 1);
  }

  /* ---------------------------------------------------------------------- */
  /*  Fixed-step physics                                                     */
  /* ---------------------------------------------------------------------- */

  private step(dt: number, controls: KeyboardControls, allowJumpInput: boolean): void {
    const state = this.state;

    this.hitCooldown = Math.max(0, this.hitCooldown - dt);
    this.slowTimer = Math.max(0, this.slowTimer - dt);
    this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);

    // Advance the workout clock first so the timeline is always coherent.
    state.segmentElapsed += dt;
    if (state.segmentElapsed >= state.segmentDuration) {
      state.segmentElapsed = state.segmentDuration;
      this.syncTimeline();
      this.completeSegment();
      return;
    }
    this.syncTimeline();

    const percent = state.percentFtp;
    const event = state.segmentEvent;
    const sprinting = percent >= SPRINT_MIN_PERCENT;
    state.sprinting = sprinting;

    // --- Steering ---------------------------------------------------------
    state.steer += (controls.steer - state.steer) * (1 - Math.exp(-dt * 12));
    const airControl = state.airborne ? 0.62 : 1;
    state.lateralX = clamp(
      state.lateralX + controls.steer * 8.2 * airControl * dt,
      -LATERAL_LIMIT,
      LATERAL_LIMIT,
    );

    // --- Shield regeneration (recovery segments + perks) -------------------
    const recoveryLvl = this.perkLevel('recovery');
    const secondWindLvl = this.perkLevel('secondwind');
    let regenPerSec = 0.35 * secondWindLvl;
    if (event === 'recovery') regenPerSec += 1.0 + 1.5 * recoveryLvl;
    if (regenPerSec > 0 && state.shield < state.maxShield) {
      state.shield = Math.min(state.maxShield, state.shield + regenPerSec * dt);
    }

    // --- Sprint impulse ----------------------------------------------------
    const quickLvl = this.perkLevel('quickcharge');
    if (sprinting) {
      const chargeRate = Math.max(0, percent - 100) * 2.2 * (1 + 0.35 * quickLvl);
      state.impulse = Math.min(IMPULSE_MAX, state.impulse + chargeRate * dt);
    } else if (percent < 90) {
      state.impulse = Math.max(0, state.impulse - 15 * dt);
    } else {
      state.impulse = Math.max(0, state.impulse - 4 * dt);
    }

    // --- Momentum / speed --------------------------------------------------
    let targetSpeed = this.computeTargetSpeed(percent, event);
    if (this.slowTimer > 0) targetSpeed *= 0.76;
    const speedDelta = targetSpeed - state.speed;
    const maxChange = (speedDelta >= 0 ? 4.2 : 2.9) * dt;
    state.speed = Math.max(0, state.speed + clamp(speedDelta, -maxChange, maxChange));

    // --- Dynamic spawns ----------------------------------------------------
    this.updateSpawning(dt);

    // --- Jump start (manual Space press or automatic chasm launch) ---------
    if (!state.airborne && this.jumpCooldown <= 0) {
      const manualJump = allowJumpInput && controls.jumpPressed;
      if (manualJump) {
        this.performJump(false);
      } else if (this.isChasmEvent(event) && percent >= SPRINT_MIN_PERCENT && state.impulse >= 20) {
        const chasm = this.nextUnresolvedChasm();
        if (chasm) {
          // Allow one full step plus time to rise above 0.08 m at minimum launch speed.
          const lead = Math.max(state.speed * 0.055 + 0.05, RIDER_HALF_LENGTH + state.speed * (dt + 0.012));
          if (state.distance + lead >= chasm.startS) {
            this.performJump(true);
          }
        }
      }
    }

    // --- Vertical motion ---------------------------------------------------
    if (state.airborne) {
      state.jumpHeight += state.verticalSpeed * dt;
      state.verticalSpeed -= GRAVITY * dt;
      if (state.jumpHeight <= 0) {
        state.jumpHeight = 0;
        state.verticalSpeed = 0;
        state.airborne = false;
      }
    }

    // --- Advance along the course ------------------------------------------
    state.distance += state.speed * dt;

    // --- Hazards & pursuit -------------------------------------------------
    this.updateChasms();
    this.updateObstacles(dt);
    this.updateThreat(dt);

    // --- Derived HUD values ------------------------------------------------
    state.speedKmh = state.speed * 3.6;
    state.score = Math.floor(state.distance) + state.bonusScore;
  }

  private computeTargetSpeed(percent: number, event: WorkoutSegment['event']): number {
    const performance = Math.max(0, percent) / 100;
    let target = 5.4 + 7.9 * Math.pow(performance, 0.92);

    if (event === 'rockfall') target *= 0.94; // climbing grade
    if (event === 'recovery') target *= 1.04; // valley tailwind
    if (this.isSprintEvent(event) && percent >= SPRINT_MIN_PERCENT) target *= 1.04;

    target *= 1 + 0.08 * this.perkLevel('tailwind');

    if (event === 'rockfall' && percent >= 75 && percent < SPRINT_MIN_PERCENT) {
      target *= 1 + 0.09 * this.perkLevel('climber');
    }
    if (event === 'recovery') {
      target *= 1 + 0.02 * this.perkLevel('recovery');
    }

    return clamp(target, 4.5, 24);
  }

  private performJump(automatic: boolean): void {
    const state = this.state;
    const featherLvl = this.perkLevel('feather');
    state.verticalSpeed = 7.3 + state.impulse * 0.035 * (1 + 0.2 * featherLvl);
    state.jumpHeight = 0.001;
    state.airborne = true;
    this.jumpCooldown = 0.38;
    state.impulse = Math.max(0, state.impulse - JUMP_IMPULSE_COST);
    this.emit('jump', automatic ? 'Auto-launch! Impulse spent.' : 'Jump! Impulse spent.', 'good');
  }

  private isSprintEvent(event: WorkoutSegment['event']): boolean {
    return event === 'chasm' || event === 'chase' || event === 'finale';
  }

  private isChasmEvent(event: WorkoutSegment['event']): boolean {
    return event === 'chasm' || event === 'finale';
  }

  private perkLevel(id: string): number {
    return this.state.perks[id] ?? 0;
  }

  /* ---------------------------------------------------------------------- */
  /*  Spawning                                                               */
  /* ---------------------------------------------------------------------- */

  private updateSpawning(dt: number): void {
    const state = this.state;
    const event = state.segmentEvent;

    if (event === 'rockfall') {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnObstacleAt(state.distance + 92 + this.nextRandom() * 22);
        this.spawnTimer = 1.15 + this.nextRandom() * 0.75;
      }
    }

    if (this.isChasmEvent(event)) {
      let guard = 0;
      while (this.nextChasmS < state.distance + 135 && guard < 4) {
        guard += 1;
        const remaining = state.segmentDuration - state.segmentElapsed;
        const eta = (this.nextChasmS - state.distance) / Math.max(state.speed, 8);
        if (eta + 2.2 > remaining) break;
        const gap = this.spawnChasmAt(this.nextChasmS, event === 'finale');
        this.nextChasmS += gap + 48 + this.nextRandom() * 22;
      }
    }
  }

  private spawnObstacleAt(s: number): void {
    const state = this.state;
    const kind: ObstacleKind = this.nextRandom() < 0.55 ? 'boulder' : 'ice';
    const baseX = (this.nextRandom() * 2 - 1) * 3.7;
    const isBoulder = kind === 'boulder';
    const obstacle: Obstacle = {
      id: this.nextEntityId++,
      kind,
      s,
      x: baseX,
      baseX,
      radius: isBoulder ? 0.72 + this.nextRandom() * 0.3 : 0.78 + this.nextRandom() * 0.16,
      clearHeight: isBoulder ? 3.0 : 0.72,
      rollSpeed: isBoulder ? 2.8 + this.nextRandom() * 2.0 : 0,
      drift: isBoulder ? 0.35 + this.nextRandom() * 0.55 : 0,
      phase: this.nextRandom() * Math.PI * 2,
      rotation: this.nextRandom() * Math.PI * 2,
      damage: isBoulder ? 19 : 14,
      hit: false,
      resolved: false,
    };
    state.obstacles.push(obstacle);
  }

  private spawnChasmAt(startS: number, finale: boolean): number {
    const gap = (finale ? 5.8 : 5.0) + this.nextRandom() * (finale ? 1.7 : 1.5);
    const chasm: Chasm = {
      id: this.nextEntityId++,
      startS,
      endS: startS + gap,
      seed: this.nextRandom(),
      cleared: false,
      failed: false,
    };
    this.state.chasms.push(chasm);
    return gap;
  }

  private nextUnresolvedChasm(): Chasm | null {
    let best: Chasm | null = null;
    for (const chasm of this.state.chasms) {
      if (chasm.cleared || chasm.failed) continue;
      if (chasm.endS + 0.5 < this.state.distance) continue;
      if (!best || chasm.startS < best.startS) best = chasm;
    }
    return best;
  }

  /* ---------------------------------------------------------------------- */
  /*  Hazard resolution                                                      */
  /* ---------------------------------------------------------------------- */

  private updateChasms(): void {
    const state = this.state;

    for (const chasm of state.chasms) {
      if (!chasm.failed && !chasm.cleared) {
        const nearGround = state.jumpHeight <= 0.08;
        const overlapping = state.distance + RIDER_HALF_LENGTH > chasm.startS &&
          state.distance - RIDER_HALF_LENGTH < chasm.endS;

        if (nearGround && overlapping) {
          chasm.failed = true;
          state.chasmFails += 1;
          state.jumpHeight = 0;
          state.verticalSpeed = 0;
          state.airborne = false;
          // Scramble out on the far lip instead of ending the run.
          state.distance = Math.max(state.distance, chasm.endS + 1.5);
          if (this.hitCooldown > 0) continue;
          this.applyHit(22, 'chasm_failed', (lost) =>
            lost > 0
              ? `Missed the gap! Scrambled out · shield −${lost}.`
              : 'Missed the gap! Scrambled out with a broken shield.',
          );
        } else if (!chasm.failed && state.distance - RIDER_HALF_LENGTH > chasm.endS) {
          chasm.cleared = true;
          state.chasmClears += 1;
          state.bonusScore += 120;
          state.combo += 1;
          state.bestCombo = Math.max(state.bestCombo, state.combo);
          state.shield = Math.min(state.maxShield, state.shield + 6);
          state.impulse = Math.min(IMPULSE_MAX, state.impulse + 12);
          this.emit('chasm_cleared', `Clean leap! +120 · combo ×${state.combo}`, 'good');
        }
      }
    }

    // Drop chasms that are well behind the rider.
    state.chasms = state.chasms.filter((chasm) => chasm.endS > state.distance - 22);
  }

  private updateObstacles(dt: number): void {
    const state = this.state;
    const magnetLvl = this.perkLevel('magnet');

    for (const obstacle of state.obstacles) {
      if (obstacle.kind === 'boulder') {
        obstacle.s -= obstacle.rollSpeed * dt;
        const travelled = state.distance - obstacle.s;
        obstacle.x = clamp(
          obstacle.baseX + Math.sin(obstacle.phase + travelled * 0.11) * obstacle.drift,
          -4.1,
          4.1,
        );
        obstacle.rotation += (obstacle.rollSpeed * dt) / Math.max(0.4, obstacle.radius);
      }

      if (!obstacle.resolved) {
        const lateralLimit = (obstacle.radius + 0.36) * (1 - 0.12 * magnetLvl);
        const longitudinalLimit = obstacle.radius + 0.55;
        const closeLongitudinally = Math.abs(obstacle.s - state.distance) < longitudinalLimit;
        const closeLaterally = Math.abs(obstacle.x - state.lateralX) < lateralLimit;
        const lowEnoughToHit = state.jumpHeight < obstacle.clearHeight;

        if (this.hitCooldown <= 0 && closeLongitudinally && closeLaterally && lowEnoughToHit) {
          obstacle.hit = true;
          obstacle.resolved = true;
          const pushDir = state.lateralX >= obstacle.x ? 1 : -1;
          state.lateralX = clamp(state.lateralX + pushDir * 0.7, -LATERAL_LIMIT, LATERAL_LIMIT);
          const label = obstacle.kind === 'boulder' ? 'Boulder' : 'Ice slab';
          this.applyHit(obstacle.damage, 'hit', (lost) =>
            lost > 0
              ? `${label} impact! Shield −${lost} · momentum dropped.`
              : `${label} impact! Momentum dropped — shield is broken.`,
          );
        } else if (obstacle.s < state.distance - 1.35) {
          obstacle.resolved = true;
          state.dodges += 1;
          state.bonusScore += 20;
          state.combo += 1;
          state.bestCombo = Math.max(state.bestCombo, state.combo);
          if (magnetLvl > 0) {
            state.impulse = Math.min(IMPULSE_MAX, state.impulse + 2 * magnetLvl);
          }
        }
      }
    }

    state.obstacles = state.obstacles.filter(
      (obstacle) => obstacle.s > state.distance - 16 && obstacle.s < state.distance + 170,
    );
  }

  /* ---------------------------------------------------------------------- */
  /*  Rubber-band predator chase                                             */
  /* ---------------------------------------------------------------------- */

  private activateThreat(kind: ThreatKind): void {
    const beastLvl = this.perkLevel('beastbane');
    const maxDistance = THREAT_BASE_MAX + 0.6 * beastLvl;
    const startDistance = Math.min(maxDistance, 4.6 + 1.2 * beastLvl + this.nextRandom() * 0.5);

    this.state.threat = {
      active: true,
      kind,
      distance: startDistance,
      maxDistance,
      catchThreshold: THREAT_CATCH_GAP,
      closingRate: 0,
    };
  }

  private updateThreat(dt: number): void {
    const threat = this.state.threat;
    if (!threat.active) return;

    const state = this.state;
    const percent = state.percentFtp;
    const sprinting = percent >= SPRINT_MIN_PERCENT;
    const beastLvl = this.perkLevel('beastbane');

    // Rider output opens or loses ground.
    let gapChange =
      percent >= SPRINT_MIN_PERCENT
        ? 0.3 + (percent - SPRINT_MIN_PERCENT) * 0.085
        : -0.25 + (percent - SPRINT_MIN_PERCENT) * 0.06;

    // Rubber-banding: a distant beast surges to stay in frame; a sprinting
    // rider gets a little mercy when the beast is right on the rear wheel.
    if (threat.distance > 5.6) {
      gapChange -= (threat.distance - 5.6) * 0.8;
    }
    if (sprinting && threat.distance < 2.3) {
      gapChange += (2.3 - threat.distance) * 0.65;
    }
    if (gapChange < 0) {
      gapChange *= Math.max(0.1, 1 - 0.3 * beastLvl);
    }
    gapChange = clamp(gapChange, -2.6, 2.2);

    threat.distance = clamp(threat.distance + gapChange * dt, 0, threat.maxDistance);
    threat.closingRate = -gapChange;

    if (threat.distance <= threat.catchThreshold && this.hitCooldown <= 0) {
      threat.distance = Math.min(threat.maxDistance, 4.4 + 1.2 * beastLvl + this.nextRandom() * 0.8);
      state.caught += 1;
      this.lastCatchAt = state.segmentElapsed;
      const predator = threat.kind === 'dog' ? 'The sled-dog pack' : 'The grizzly';
      this.applyHit(26, 'caught', (lost) =>
        lost > 0
          ? `${predator} caught your wheel! Shield −${lost} · sprint away!`
          : `${predator} caught your wheel! Shaken off with zero shield.`,
      );
      // applyHit resets slowTimer and speed; ensure gap stays valid after any tuning.
      threat.distance = Math.min(threat.maxDistance, Math.max(threat.distance, 4.4));
    }
  }

  private endThreat(escaped: boolean): void {
    const threat = this.state.threat;
    if (!threat.active) return;
    const kind = threat.kind;
    this.state.threat = emptyThreat();
    if (escaped) {
      this.state.bonusScore += 100;
      const name = kind === 'dog' ? 'sled-dog pack' : 'grizzly';
      this.emit('escaped', `You dropped the ${name}! +100`, 'good');
    }
  }

  /* ---------------------------------------------------------------------- */
  /*  Damage (always non-fatal)                                              */
  /* ---------------------------------------------------------------------- */

  private applyHit(
    damage: number,
    eventType: GameEventType,
    buildMessage: (shieldLost: number) => string,
  ): void {
    const state = this.state;
    const featherLvl = this.perkLevel('feather');
    const descenderLvl = this.perkLevel('descender');

    const before = state.shield;
    state.shield = Math.max(0, state.shield - damage);
    const rawLost = before - state.shield;
    const lost = rawLost <= 0 ? 0 : Math.max(1, Math.round(rawLost));

    state.hits += 1;
    state.combo = 0;
    state.hitFlash = 1;

    // Momentum drops on every hit, but the ride never ends.
    const speedKeep = Math.min(0.85, 0.58 + 0.07 * featherLvl);
    state.speed = Math.max(0, state.speed * speedKeep);
    this.slowTimer = 1.9 * (1 - 0.25 * descenderLvl);
    this.hitCooldown = 0.9 + 0.2 * descenderLvl;

    this.emit(eventType, buildMessage(lost), 'danger');
  }

  /* ---------------------------------------------------------------------- */
  /*  Utilities                                                              */
  /* ---------------------------------------------------------------------- */

  private emit(type: GameEventType, message: string, tone: GameEvent['tone']): void {
    this.onEvent?.({ type, message, tone });
  }

  /** Deterministic mulberry32 PRNG. */
  private nextRandom(): number {
    let t = (this.rngState += 0x6d2b79f5) >>> 0;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}
