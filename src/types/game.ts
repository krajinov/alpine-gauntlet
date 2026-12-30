/**
 * Shared domain types for Alpine Gauntlet.
 * Everything in the game (telemetry, workout, physics, scene and HUD) agrees on these shapes.
 */

export type Zone = 1 | 2 | 3 | 4 | 5 | 6;

export type TelemetrySource = 'ble' | 'simulation';

export type BiomeId = 'meadow' | 'forest' | 'alpine' | 'ridge' | 'glacier' | 'summit';

/**
 * Gameplay event tied to a workout segment.
 * Z1-Z2: recovery (perk draft between segments)
 * Z3-Z4: rockfall avoidance
 * Z5-Z6: chasm jumps / chase
 * finale: Z6 chasm jumps + chase together
 */
export type SegmentEvent = 'recovery' | 'rockfall' | 'chasm' | 'chase' | 'finale';

export type ThreatKind = 'bear' | 'dog';

export type GamePhase = 'riding' | 'draft' | 'finished';

export type GameEventTone = 'info' | 'good' | 'warn' | 'danger';

export type GameEventType =
  | 'info'
  | 'jump'
  | 'hit'
  | 'chasm_failed'
  | 'chasm_cleared'
  | 'caught'
  | 'escaped'
  | 'perk_draft'
  | 'perk_picked'
  | 'segment_start'
  | 'segment_complete'
  | 'workout_complete';

export interface TelemetryData {
  /** Instantaneous rider power in watts. */
  power: number;
  /** Pedal cadence in rpm. */
  cadence: number;
  /** Optional heart rate in bpm when the device exposes it. */
  heartRate?: number;
  /** Milliseconds since epoch (Date.now()). */
  timestamp: number;
  source: TelemetrySource;
}

export interface WorkoutSegment {
  id: string;
  name: string;
  durationSec: number;
  zone: Zone;
  targetPercentFtp: number;
  event: SegmentEvent;
  biome: BiomeId;
  description: string;
  threatKind?: ThreatKind;
}

export interface WorkoutPlan {
  version: number;
  title: string;
  subtitle: string;
  totalDurationSec: number;
  segments: WorkoutSegment[];
}

export interface Perk {
  id: string;
  name: string;
  description: string;
  /** Short unicode glyph shown on the draft card. */
  glyph: string;
  /** CSS accent colour for the draft card. */
  accent: string;
  maxLevel: number;
}

export type ObstacleKind = 'boulder' | 'ice';

export interface Obstacle {
  id: number;
  kind: ObstacleKind;
  /** Route-space distance (metres from the start line). */
  s: number;
  /** Lateral offset from the road centre (metres). */
  x: number;
  /** Lateral anchor around which rolling boulders wander. */
  baseX: number;
  radius: number;
  /** Jump height (metres) needed to clear this obstacle. */
  clearHeight: number;
  /** Downhill roll speed toward the rider (m/s). Zero for static ice. */
  rollSpeed: number;
  /** Lateral wander amplitude (metres) for rolling rocks. */
  drift: number;
  phase: number;
  rotation: number;
  damage: number;
  /** True once the obstacle hit the rider. */
  hit: boolean;
  /** True once the obstacle has hit or been cleanly passed. */
  resolved: boolean;
}

export interface Chasm {
  id: number;
  startS: number;
  endS: number;
  /** Random seed used by the renderer for jagged edges. */
  seed: number;
  cleared: boolean;
  failed: boolean;
}

export interface ThreatState {
  active: boolean;
  kind: ThreatKind | null;
  /** Gap between the rider's rear wheel and the pursuing animal (metres). */
  distance: number;
  maxDistance: number;
  /** Distance at which the animal catches the rider. */
  catchThreshold: number;
  /** Positive = closing in, negative = falling back (m/s). */
  closingRate: number;
}

export interface PerkDraftState {
  active: boolean;
  options: Perk[];
}

export interface GameState {
  phase: GamePhase;

  // Workout timeline
  elapsedSec: number;
  totalDurationSec: number;
  segmentIndex: number;
  segmentCount: number;
  segmentName: string;
  segmentDescription: string;
  segmentEvent: SegmentEvent;
  segmentBiome: BiomeId;
  segmentZone: Zone;
  segmentTargetFtp: number;
  segmentElapsed: number;
  segmentDuration: number;
  segmentProgress: number;
  overallProgress: number;

  // Rider input / telemetry
  ftp: number;
  timeScale: number;
  source: TelemetrySource;
  power: number;
  cadence: number;
  percentFtp: number;
  riderZone: Zone;

  // Survival resources
  shield: number;
  maxShield: number;

  // Movement
  speed: number;
  speedKmh: number;
  distance: number;
  lateralX: number;
  steer: number;
  jumpHeight: number;
  verticalSpeed: number;
  airborne: boolean;

  // Sprint impulse
  impulse: number;
  impulseMax: number;
  sprinting: boolean;

  // Dynamic entities
  obstacles: Obstacle[];
  chasms: Chasm[];
  threat: ThreatState;

  // Roguelike progression
  draft: PerkDraftState;
  perks: Record<string, number>;

  // Scoring / stats
  score: number;
  bonusScore: number;
  hits: number;
  caught: number;
  chasmClears: number;
  chasmFails: number;
  dodges: number;
  combo: number;
  bestCombo: number;
  segmentsCleared: number;

  /** Decays from 1 to 0 after a hit; used for HUD/World feedback. */
  hitFlash: number;
}

export interface GameEvent {
  type: GameEventType;
  message: string;
  tone: GameEventTone;
}
