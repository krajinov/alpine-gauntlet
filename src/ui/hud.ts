import type { TelemetryStatus } from '../telemetry/ble';
import type { GameEvent, GameState } from '../types/game';
import { ZONE_DEFINITIONS, formatClock, type ZoneDefinition } from '../engine/workout';
import type { Zone } from '../types/game';

export interface HudCallbacks {
  onConnectBle: () => void;
  onDisconnectBle: () => void;
  onFtpChange: (ftp: number) => void;
  onTimeScaleChange: (timeScale: number) => void;
  onPickPerk: (index: number) => void;
  onRestart: () => void;
}

const TIME_SCALES = [1, 2, 4] as const;
const MIN_FTP = 100;
const MAX_FTP = 600;

function zoneFor(zone: Zone): ZoneDefinition {
  return ZONE_DEFINITIONS[zone];
}

function eventTitle(event: GameState['segmentEvent']): string {
  switch (event) {
    case 'recovery':
      return 'RECOVERY';
    case 'rockfall':
      return 'ROCKFALL';
    case 'chasm':
      return 'CHASMS';
    case 'chase':
      return 'PURSUIT';
    case 'finale':
      return 'FINALE';
  }
}

function buildHudMarkup(initialFtp: number): string {
  return `
  <div class="hud" data-ref="root">
    <div class="hit-vignette" data-ref="flash" aria-hidden="true"></div>

    <header class="topbar">
      <div class="brand panel">
        <div class="brand-mark" aria-hidden="true">▲</div>
        <div class="brand-text">
          <span class="eyebrow">30-MIN SURVIVAL RIDE</span>
          <h1>ALPINE GAUNTLET</h1>
        </div>
        <div class="clock"><span data-ref="elapsed">00:00</span><small>/ <span data-ref="total">30:00</span></small></div>
      </div>
      <div class="tether panel">
        <div class="tether-row">
          <span class="ble-dot" data-ref="bleDot" aria-hidden="true"></span>
          <span class="source-badge" data-ref="sourceBadge">SIM</span>
          <p class="ble-status" data-ref="bleStatus">Simulation mode</p>
          <button class="btn btn-ble" data-ref="bleButton" type="button">Connect BLE</button>
        </div>
        <div class="tether-row tether-settings">
          <label class="ftp-field">FTP
            <input data-ref="ftpInput" type="number" min="${MIN_FTP}" max="${MAX_FTP}" step="1" inputmode="numeric" value="${initialFtp}" aria-label="Functional threshold power in watts" />
            <span>W</span>
          </label>
          <button class="btn btn-small" data-ref="ftpApply" type="button">Set</button>
          <div class="speed-chips" role="group" aria-label="Game speed">
            ${TIME_SCALES.map((scale) => `<button class="chip" data-speed="${scale}" type="button">×${scale}</button>`).join('')}
          </div>
        </div>
      </div>
    </header>

    <div class="progress" aria-hidden="true"><div class="progress-fill" data-ref="progressFill"></div></div>

    <div class="under-top">
      <div class="segment panel">
        <div class="segment-head">
          <span class="zone-chip" data-ref="zoneChip">Z2</span>
          <strong data-ref="segmentName">Valley Warm-up</strong>
          <span class="event-chip" data-ref="eventChip">RECOVERY</span>
        </div>
        <p class="segment-desc" data-ref="segmentDesc"></p>
      </div>
      <div class="threat panel" data-ref="threatPanel">
        <div class="threat-top"><span class="threat-label" data-ref="threatName">NO PURSUIT</span><span class="threat-kind" data-ref="threatKind">CLEAR</span></div>
        <div class="threat-row"><strong data-ref="threatDistance">—</strong><span data-ref="threatHint">threat distance</span></div>
        <div class="bar threat-bar"><div data-ref="threatFill"></div></div>
      </div>
    </div>

    <div class="event-banner" data-ref="eventBanner"><span class="event-pip" aria-hidden="true"></span><span data-ref="eventText">Spin easy. Recover shield.</span></div>
    <div class="toasts" data-ref="toastStack" aria-live="assertive"></div>

    <section class="dashboard" aria-label="Ride telemetry">
      <div class="dash-card power panel">
        <div class="power-top">
          <span class="power-number" data-ref="watts">0</span>
          <span class="power-unit">W</span>
          <span class="zone-badge" data-ref="zoneBadge">Z1</span>
        </div>
        <div class="power-meta"><span data-ref="percentFtp">0% FTP</span><span>·</span><span data-ref="cadence">0 rpm</span></div>
        <div class="zone-ladder" data-ref="zoneLadder" aria-hidden="true">
          ${([1, 2, 3, 4, 5, 6] as Zone[])
            .map((z) => `<span class="zone-step zone-${z}" data-zone="${z}"><i>Z${z}</i></span>`)
            .join('')}
        </div>
      </div>

      <div class="dash-card vitals panel">
        <div class="bar-block">
          <div class="bar-labels"><span>SHIELD</span><strong data-ref="shieldText">100</strong></div>
          <div class="bar shield-bar" data-ref="shieldBar"><div data-ref="shieldFill" style="width:100%"></div></div>
        </div>
        <div class="bar-block">
          <div class="bar-labels"><span>SPRINT IMPULSE</span><strong data-ref="impulseText">0%</strong></div>
          <div class="bar impulse-bar" data-ref="impulseBar"><div data-ref="impulseFill" style="width:0%"></div></div>
        </div>
        <div class="mini-stats">
          <span><b data-ref="speed">0</b> km/h</span>
          <span><b data-ref="distance">0</b> m</span>
          <span>SCORE <b data-ref="score">0</b></span>
        </div>
      </div>
    </section>

    <div class="controls-hint">SPACE sprint / jump &nbsp;·&nbsp; ← → steer &nbsp;·&nbsp; 1–3 pick perk</div>

    <div class="modal" data-ref="draftModal" role="dialog" aria-modal="true" aria-labelledby="draft-title" hidden>
      <div class="modal-card draft-card">
        <span class="eyebrow">RECOVERY VALLEY · GAME PAUSED</span>
        <h2 id="draft-title">Draft a perk</h2>
        <p class="modal-sub">Press <kbd>1</kbd>, <kbd>2</kbd> or <kbd>3</kbd>, or click a card.</p>
        <div class="perk-grid" data-ref="draftCards"></div>
      </div>
    </div>

    <div class="modal" data-ref="finishModal" role="dialog" aria-modal="true" aria-labelledby="finish-title" hidden>
      <div class="modal-card finish-card">
        <span class="eyebrow">SUMMIT REACHED</span>
        <h2 id="finish-title">Alpine Gauntlet complete</h2>
        <div class="finish-body" data-ref="finishBody"></div>
        <button class="btn btn-primary btn-wide" data-ref="restartButton" type="button">RIDE AGAIN</button>
      </div>
    </div>
  </div>`;
}

function requireRef<T extends HTMLElement>(root: ParentNode, ref: string): T {
  const element = root.querySelector<T>(`[data-ref="${ref}"]`);
  if (!element) throw new Error(`HUD element [data-ref="${ref}"] is missing.`);
  return element;
}

function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

function setWidth(element: HTMLElement, fraction: number): void {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
  const width = `${(clamped * 100).toFixed(1)}%`;
  if (element.style.width !== width) element.style.width = width;
}

function setFlag(element: HTMLElement, name: string, on: boolean): void {
  if (on) {
    if (!element.hasAttribute(name)) element.setAttribute(name, '');
  } else if (element.hasAttribute(name)) {
    element.removeAttribute(name);
  }
}

const EVENT_HINTS: Record<GameState['segmentEvent'], string> = {
  recovery: 'Spin easy to rebuild shield.',
  rockfall: 'Dodge boulders & ice slabs — steer with ← →, hop with SPACE.',
  chasm: 'Hold SPACE to charge impulse — chasms auto-jump at the lip (105%+ FTP).',
  chase: 'Hold SPACE to pour on power and keep the predator behind you.',
  finale: 'Finale — hold SPACE, clear chasms and out-sprint the sled dogs!',
};

function bannerHintFor(state: GameState): string {
  const hasDraft =
    state.segmentEvent === 'recovery' &&
    state.segmentZone <= 2 &&
    state.segmentIndex > 0 &&
    state.segmentIndex < state.segmentCount - 1;
  if (hasDraft) {
    return 'Spin easy to rebuild shield — perk draft unlocked.';
  }
  return EVENT_HINTS[state.segmentEvent];
}

const THREAT_NAMES: Record<'bear' | 'dog', { name: string; kind: string }> = {
  bear: { name: 'GRIZZLY BEAR', kind: 'BEAR' },
  dog: { name: 'SLED DOG PACK', kind: 'DOGS' },
};

function threatHint(distance: number, threshold: number): string {
  if (distance <= threshold + 0.7) return 'RIGHT BEHIND YOU!';
  if (distance <= threshold + 2.2) return 'CLOSING IN!';
  return 'gap to rider';
}

function gradeFor(state: GameState): { grade: string; label: string } {
  const penalties = state.hits + state.caught * 2 + state.chasmFails * 2;
  if (penalties === 0 && state.shield >= state.maxShield * 0.8) {
    return { grade: 'S', label: 'Untouchable — flawless summit line' };
  }
  if (penalties <= 1 && state.shield >= state.maxShield * 0.55) {
    return { grade: 'A', label: 'Alpine Legend — ice-cold under pressure' };
  }
  if (penalties <= 3) {
    return { grade: 'B', label: 'Mountain Goat — battered but climbing strong' };
  }
  if (penalties <= 6) {
    return { grade: 'C', label: 'Survivor — the mountain let you pass' };
  }
  return { grade: 'D', label: 'Barely Made It — the summit still counts' };
}

export class Hud {
  private readonly root: HTMLElement;
  private readonly callbacks: HudCallbacks;
  private readonly abort = new AbortController();
  private ftp: number;

  private readonly elapsed: HTMLElement;
  private readonly total: HTMLElement;
  private readonly progressFill: HTMLElement;
  private readonly bleDot: HTMLElement;
  private readonly sourceBadge: HTMLElement;
  private readonly bleButton: HTMLButtonElement;
  private readonly bleStatus: HTMLElement;
  private readonly ftpInput: HTMLInputElement;
  private readonly ftpApply: HTMLButtonElement;
  private readonly speedChips: HTMLButtonElement[];
  private readonly zoneChip: HTMLElement;
  private readonly segmentName: HTMLElement;
  private readonly eventChip: HTMLElement;
  private readonly segmentDesc: HTMLElement;
  private readonly threatPanel: HTMLElement;
  private readonly threatName: HTMLElement;
  private readonly threatKind: HTMLElement;
  private readonly threatDistance: HTMLElement;
  private readonly threatHintEl: HTMLElement;
  private readonly threatFill: HTMLElement;
  private readonly eventBanner: HTMLElement;
  private readonly eventText: HTMLElement;
  private readonly toastStack: HTMLElement;
  private readonly watts: HTMLElement;
  private readonly powerCard: HTMLElement;
  private readonly zoneBadge: HTMLElement;
  private readonly percentFtp: HTMLElement;
  private readonly cadence: HTMLElement;
  private readonly zoneSteps: HTMLElement[];
  private readonly shieldText: HTMLElement;
  private readonly shieldBar: HTMLElement;
  private readonly shieldFill: HTMLElement;
  private readonly impulseText: HTMLElement;
  private readonly impulseBar: HTMLElement;
  private readonly impulseFill: HTMLElement;
  private readonly speed: HTMLElement;
  private readonly distance: HTMLElement;
  private readonly score: HTMLElement;
  private readonly flash: HTMLElement;
  private readonly draftModal: HTMLElement;
  private readonly draftCards: HTMLElement;
  private readonly finishModal: HTMLElement;
  private readonly finishBody: HTMLElement;
  private readonly restartButton: HTMLButtonElement;
  private readonly hudRoot: HTMLElement;

  private lastDraftSignature = '';
  private lastSegmentIndex = -1;
  private lastBannerKey: string | null = null;
  private finishShown = false;
  private lastTimeScale = 0;

  constructor(root: HTMLElement, callbacks: HudCallbacks, initialFtp: number) {
    this.root = root;
    this.callbacks = callbacks;
    this.ftp = initialFtp;
    root.innerHTML = buildHudMarkup(initialFtp);

    const ref = <T extends HTMLElement>(name: string): T => requireRef<T>(root, name);
    this.hudRoot = ref<HTMLElement>('root');
    this.elapsed = ref('elapsed');
    this.total = ref('total');
    this.progressFill = ref('progressFill');
    this.bleDot = ref('bleDot');
    this.sourceBadge = ref('sourceBadge');
    this.bleButton = ref<HTMLButtonElement>('bleButton');
    this.bleStatus = ref('bleStatus');
    this.ftpInput = ref<HTMLInputElement>('ftpInput');
    this.ftpApply = ref<HTMLButtonElement>('ftpApply');
    this.speedChips = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-speed]'));
    this.zoneChip = ref('zoneChip');
    this.segmentName = ref('segmentName');
    this.eventChip = ref('eventChip');
    this.segmentDesc = ref('segmentDesc');
    this.threatPanel = ref('threatPanel');
    this.threatName = ref('threatName');
    this.threatKind = ref('threatKind');
    this.threatDistance = ref('threatDistance');
    this.threatHintEl = ref('threatHint');
    this.threatFill = ref('threatFill');
    this.eventBanner = ref('eventBanner');
    this.eventText = ref('eventText');
    this.toastStack = ref('toastStack');
    this.watts = ref('watts');
    this.powerCard = root.querySelector<HTMLElement>('.dash-card.power') ?? ref('zoneBadge');
    this.zoneBadge = ref('zoneBadge');
    this.percentFtp = ref('percentFtp');
    this.cadence = ref('cadence');
    this.zoneSteps = Array.from(root.querySelectorAll<HTMLElement>('.zone-step'));
    this.shieldText = ref('shieldText');
    this.shieldBar = ref('shieldBar');
    this.shieldFill = ref('shieldFill');
    this.impulseText = ref('impulseText');
    this.impulseBar = ref('impulseBar');
    this.impulseFill = ref('impulseFill');
    this.speed = ref('speed');
    this.distance = ref('distance');
    this.score = ref('score');
    this.flash = ref('flash');
    this.draftModal = ref('draftModal');
    this.draftCards = ref('draftCards');
    this.finishModal = ref('finishModal');
    this.finishBody = ref('finishBody');
    this.restartButton = ref<HTMLButtonElement>('restartButton');

    this.total.textContent = formatClock(30 * 60);
    this.bindEvents();
    this.setTimeScale(1);
  }

  /* ---------------------------------------------------------------------- */
  /*  External updates                                                       */
  /* ---------------------------------------------------------------------- */

  setTotalDuration(seconds: number): void {
    setText(this.total, formatClock(seconds));
  }

  setFtp(ftp: number): void {
    this.ftp = ftp;
    if (document.activeElement !== this.ftpInput) this.ftpInput.value = String(ftp);
  }

  setTimeScale(scale: number): void {
    if (this.lastTimeScale === scale) return;
    this.lastTimeScale = scale;
    for (const chip of this.speedChips) {
      const active = Number(chip.dataset.speed) === scale;
      chip.classList.toggle('active', active);
      chip.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  setBleStatus(status: TelemetryStatus): void {
    const busy = status.bluetoothState === 'requesting' || status.bluetoothState === 'connecting';
    const connected = status.bluetoothState === 'connected';

    this.bleDot.dataset.state = status.bluetoothState;
    this.bleDot.dataset.source = status.source;
    this.sourceBadge.textContent = status.source === 'ble' ? 'BLE' : 'SIM';
    this.sourceBadge.dataset.source = status.source;
    this.bleStatus.textContent = status.message;
    this.bleStatus.title = status.message;

    this.bleButton.disabled = !status.bluetoothSupported || busy;
    this.bleButton.classList.toggle('is-connected', connected);
    if (!status.bluetoothSupported) {
      this.bleButton.textContent = 'BLE unavailable';
      this.bleButton.title = 'Web Bluetooth is not available in this browser. Simulation mode is always active.';
    } else if (busy) {
      this.bleButton.textContent = status.bluetoothState === 'requesting' ? 'Choose device…' : 'Connecting…';
      this.bleButton.title = 'Waiting for the Bluetooth device.';
    } else if (connected) {
      this.bleButton.textContent = 'Disconnect';
      this.bleButton.title = `Disconnect ${status.deviceName ?? 'BLE device'}`;
    } else {
      this.bleButton.textContent = 'Connect BLE';
      this.bleButton.title = 'Connect a Bluetooth FTMS / Cycling Power trainer or power meter.';
    }
  }

  toast(event: GameEvent): void {
    const node = document.createElement('div');
    node.className = `toast toast-${event.tone}`;
    const pip = document.createElement('span');
    pip.className = 'toast-pip';
    const text = document.createElement('span');
    text.className = 'toast-text';
    text.textContent = event.message;
    node.append(pip, text);
    this.toastStack.append(node);

    while (this.toastStack.children.length > 4) {
      this.toastStack.firstElementChild?.remove();
    }
    const timer = window.setTimeout(() => {
      node.classList.add('leaving');
      window.setTimeout(() => node.remove(), 320);
    }, 3600);
    this.abort.signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true });
  }

  /* ---------------------------------------------------------------------- */
  /*  Per-frame render                                                       */
  /* ---------------------------------------------------------------------- */

  update(state: GameState): void {
    // Header.
    setText(this.elapsed, formatClock(state.elapsedSec));
    setWidth(this.progressFill, state.overallProgress);
    this.progressFill.dataset.event = state.segmentEvent;

    // Segment card.
    const zoneDef = zoneFor(state.riderZone);
    if (this.lastSegmentIndex !== state.segmentIndex) {
      this.lastSegmentIndex = state.segmentIndex;
      setText(this.segmentName, state.segmentName);
      setText(this.segmentDesc, state.segmentDescription);
      const chipLabel = eventTitle(state.segmentEvent);
      this.eventChip.textContent = chipLabel;
      this.eventChip.dataset.event = state.segmentEvent;
    }
    this.zoneChip.textContent = `Z${state.riderZone}`;
    this.zoneChip.style.setProperty('--zone-color', zoneDef.color);
    this.zoneChip.title = `${zoneDef.name} (${Math.round(zoneDef.minPercent)}%+ FTP)`;

    // Event banner.
    const bannerHint = bannerHintFor(state);
    const bannerKey = `${state.segmentEvent}:${bannerHint}`;
    if (this.lastBannerKey !== bannerKey) {
      const animate = this.lastBannerKey !== null;
      this.lastBannerKey = bannerKey;
      this.eventText.textContent = bannerHint;
      this.eventBanner.dataset.event = state.segmentEvent;
      if (animate) {
        this.eventBanner.classList.remove('pulse-in');
        // Force a reflow so the animation restarts on every new event type.
        void this.eventBanner.offsetWidth;
        this.eventBanner.classList.add('pulse-in');
      }
    }

    // Threat panel.
    const threat = state.threat;
    this.hudRoot.dataset.chase = threat.active ? 'on' : 'off';
    if (threat.active && threat.kind) {
      const names = THREAT_NAMES[threat.kind];
      setFlag(this.threatPanel, 'data-active', true);
      this.threatPanel.dataset.kind = threat.kind;
      setText(this.threatName, names.name);
      setText(this.threatKind, names.kind);
      const gap = Math.max(0, threat.distance);
      setText(this.threatDistance, `${gap.toFixed(1)} m`);
      setText(this.threatHintEl, threatHint(gap, threat.catchThreshold));
      this.threatDistance.dataset.danger = gap <= threat.catchThreshold + 1.5 ? 'high' : gap <= 3 ? 'mid' : 'low';
      setWidth(this.threatFill, threat.maxDistance > 0 ? gap / threat.maxDistance : 0);
      this.eventBanner.dataset.threat = 'on';
    } else {
      setFlag(this.threatPanel, 'data-active', false);
      this.threatPanel.removeAttribute('data-kind');
      setText(this.threatName, 'NO PURSUIT');
      setText(this.threatKind, 'CLEAR');
      setText(this.threatDistance, '—');
      setText(this.threatHintEl, 'threat distance');
      delete this.threatDistance.dataset.danger;
      setWidth(this.threatFill, 0);
      this.eventBanner.dataset.threat = 'off';
    }

    // Power card.
    const zone = zoneFor(state.riderZone);
    this.hudRoot.style.setProperty('--zone', zone.color);
    this.hudRoot.dataset.zone = String(state.riderZone);
    this.hudRoot.dataset.sprinting = state.sprinting ? 'on' : 'off';
    this.hudRoot.dataset.airborne = state.airborne ? 'on' : 'off';
    this.hudRoot.dataset.source = state.source;
    setText(this.watts, String(Math.round(state.power)));
    setText(this.zoneBadge, `Z${state.riderZone}`);
    this.zoneBadge.style.setProperty('--zone-color', zone.color);
    this.zoneBadge.title = zone.name;
    setText(this.percentFtp, `${Math.round(state.percentFtp)}% FTP`);
    setText(this.cadence, `${Math.round(state.cadence)} rpm`);
    for (const step of this.zoneSteps) {
      const value = Number(step.dataset.zone);
      step.classList.toggle('active', value === state.riderZone);
      step.classList.toggle('below', value < state.riderZone);
    }
    this.powerCard.dataset.sprinting = state.sprinting ? 'on' : 'off';

    // Vitals.
    const shieldFrac = state.maxShield > 0 ? state.shield / state.maxShield : 0;
    setText(this.shieldText, `${Math.ceil(Math.max(0, state.shield))} / ${Math.round(state.maxShield)}`);
    setWidth(this.shieldFill, shieldFrac);
    this.shieldBar.dataset.level = shieldFrac <= 0.2 ? 'critical' : shieldFrac <= 0.45 ? 'low' : 'ok';

    const impulseFrac = state.impulseMax > 0 ? state.impulse / state.impulseMax : 0;
    setText(this.impulseText, `${Math.round(impulseFrac * 100)}%`);
    setWidth(this.impulseFill, impulseFrac);
    this.impulseBar.dataset.level = state.impulse >= state.impulseMax - 0.5 ? 'full' : state.impulse >= 20 ? 'ready' : 'charging';

    setText(this.speed, state.speedKmh.toFixed(1));
    setText(this.distance, String(Math.floor(state.distance)));
    setText(this.score, Math.floor(state.score).toLocaleString('en-US'));

    // Hit vignette.
    const flash = Math.min(1, Math.max(0, state.hitFlash));
    this.flash.style.opacity = flash > 0.01 ? (flash * 0.9).toFixed(3) : '0';

    // Modals.
    this.updateDraft(state);
    this.updateFinish(state);
  }

  dispose(): void {
    this.abort.abort();
    this.root.innerHTML = '';
  }

  /* ---------------------------------------------------------------------- */
  /*  Draft + finish overlays                                                */
  /* ---------------------------------------------------------------------- */

  private updateDraft(state: GameState): void {
    const drafting = state.phase === 'draft' && state.draft.active && state.draft.options.length > 0;
    if (!drafting) {
      if (!this.draftModal.hidden) {
        this.draftModal.hidden = true;
        this.hudRoot.querySelector<HTMLElement>('.topbar')!.inert = false;
        this.lastDraftSignature = '';
      }
      return;
    }

    const options = state.draft.options;
    const signature = `${options.map((perk) => perk.id).join(',')}|${options
      .map((perk) => state.perks[perk.id] ?? 0)
      .join(',')}`;
    if (signature !== this.lastDraftSignature) {
      this.lastDraftSignature = signature;
      this.draftCards.replaceChildren();
      options.forEach((perk, index) => {
        const level = state.perks[perk.id] ?? 0;
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'perk-card';
        card.style.setProperty('--accent', perk.accent);
        card.dataset.index = String(index);

        const key = document.createElement('span');
        key.className = 'perk-key';
        key.textContent = String(index + 1);

        const glyph = document.createElement('span');
        glyph.className = 'perk-glyph';
        glyph.textContent = perk.glyph;

        const name = document.createElement('strong');
        name.className = 'perk-name';
        name.textContent = perk.name;

        const pips = document.createElement('span');
        pips.className = 'perk-pips';
        pips.setAttribute('aria-label', `Level ${level + 1} of ${perk.maxLevel}`);
        for (let step = 1; step <= perk.maxLevel; step += 1) {
          const pip = document.createElement('i');
          if (step <= level) pip.className = 'owned';
          else if (step === level + 1) pip.className = 'next';
          pips.append(pip);
        }

        const levelText = document.createElement('span');
        levelText.className = 'perk-level';
        levelText.textContent = level > 0 ? `Lv ${level} → ${level + 1}` : `New · Lv 1 of ${perk.maxLevel}`;

        const desc = document.createElement('span');
        desc.className = 'perk-desc';
        desc.textContent = perk.description;

        card.append(key, glyph, name, pips, levelText, desc);
        card.addEventListener(
          'click',
          () => {
            this.callbacks.onPickPerk(index);
          },
          { signal: this.abort.signal },
        );
        this.draftCards.append(card);
      });
    }
    if (this.draftModal.hidden) {
      this.hudRoot.querySelector<HTMLElement>('.topbar')!.inert = true;
      this.draftModal.hidden = false;
      this.draftCards.querySelector('button')?.focus({ preventScroll: true });
    }
  }

  private updateFinish(state: GameState): void {
    if (state.phase !== 'finished') {
      this.finishShown = false;
      if (!this.finishModal.hidden) this.finishModal.hidden = true;
      return;
    }
    if (this.finishShown) return;
    this.finishShown = true;

    const grade = gradeFor(state);
    this.finishBody.replaceChildren();

    const gradeRow = document.createElement('div');
    gradeRow.className = 'finish-grade';
    const gradeLetter = document.createElement('span');
    gradeLetter.className = 'grade-letter';
    gradeLetter.dataset.grade = grade.grade;
    gradeLetter.textContent = grade.grade;
    const gradeCopy = document.createElement('div');
    const gradeTitle = document.createElement('strong');
    gradeTitle.textContent = `${grade.label}`;
    const gradeScore = document.createElement('span');
    gradeScore.textContent = `${Math.floor(state.score).toLocaleString('en-US')} points · ${Math.floor(state.distance)} m ridden`;
    gradeCopy.append(gradeTitle, gradeScore);
    gradeRow.append(gradeLetter, gradeCopy);

    const grid = document.createElement('div');
    grid.className = 'finish-grid';
    const stats: Array<[string, string]> = [
      ['Shield left', `${Math.ceil(Math.max(0, state.shield))} / ${Math.round(state.maxShield)}`],
      ['Hits taken', String(state.hits)],
      ['Times caught', String(state.caught)],
      ['Chasms cleared', `${state.chasmClears} / ${state.chasmClears + state.chasmFails}`],
      ['Obstacles dodged', String(state.dodges)],
      ['Best combo', `×${state.bestCombo}`],
    ];
    for (const [label, value] of stats) {
      const cell = document.createElement('div');
      cell.className = 'finish-stat';
      const valueEl = document.createElement('b');
      valueEl.textContent = value;
      const labelEl = document.createElement('span');
      labelEl.textContent = label;
      cell.append(valueEl, labelEl);
      grid.append(cell);
    }

    const perks = document.createElement('div');
    perks.className = 'finish-perks';
    const owned = Object.entries(state.perks).filter(([, level]) => level > 0);
    if (owned.length === 0) {
      const none = document.createElement('span');
      none.className = 'finish-empty';
      none.textContent = 'No perks drafted — raw watts only.';
      perks.append(none);
    } else {
      for (const [id, level] of owned) {
        const chip = document.createElement('span');
        chip.className = 'finish-perk';
        chip.textContent = `${id.replace(/([a-z])([A-Z])/g, '$1 $2')} Lv ${level}`;
        perks.append(chip);
      }
    }

    this.finishBody.append(gradeRow, grid, perks);
    this.finishModal.hidden = false;
    this.restartButton.focus({ preventScroll: true });
  }

  /* ---------------------------------------------------------------------- */
  /*  Events                                                                 */
  /* ---------------------------------------------------------------------- */

  private bindEvents(): void {
    const signal = this.abort.signal;

    this.bleButton.addEventListener(
      'click',
      () => {
        const state = this.bleDot.dataset.state;
        if (state === 'connected') this.callbacks.onDisconnectBle();
        else this.callbacks.onConnectBle();
      },
      { signal },
    );

    this.speedChips.forEach((chip) => {
      chip.addEventListener(
        'click',
        () => {
          const scale = Number(chip.dataset.speed);
          if (Number.isFinite(scale)) this.callbacks.onTimeScaleChange(scale);
        },
        { signal },
      );
    });

    const applyFtp = (): void => {
      const parsed = Number(this.ftpInput.value);
      if (!Number.isFinite(parsed)) {
        this.ftpInput.value = String(this.ftp);
        return;
      }
      const clamped = Math.round(Math.min(MAX_FTP, Math.max(MIN_FTP, parsed)));
      this.ftpInput.value = String(clamped);
      this.ftp = clamped;
      this.callbacks.onFtpChange(clamped);
    };

    this.ftpApply.addEventListener('click', applyFtp, { signal });
    this.ftpInput.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          applyFtp();
          this.ftpInput.blur();
        } else if (event.key === 'Escape') {
          this.ftpInput.value = String(this.ftp);
          this.ftpInput.blur();
        }
      },
      { signal },
    );
    this.ftpInput.addEventListener(
      'blur',
      () => {
        if (this.ftpInput.value.trim() === '') this.ftpInput.value = String(this.ftp);
      },
      { signal },
    );

    this.restartButton.addEventListener('click', () => this.callbacks.onRestart(), { signal });
  }
}
