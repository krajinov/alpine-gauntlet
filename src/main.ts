import './style.css';
import { DEFAULT_FTP, GameLoop, MAX_FTP, MIN_FTP } from './engine/gameLoop';
import { loadWorkoutPlan } from './engine/workout';
import { KeyboardRig, TelemetryManager, type KeyboardControls } from './telemetry/ble';
import { AlpineWorld } from './scene/world';
import { Hud } from './ui/hud';
import type { GameEvent, TelemetrySource } from './types/game';

const FTP_STORAGE_KEY = 'alpine-gauntlet:ftp';
const MAX_FRAME_DT = 0.1;
const STATUS_REFRESH_SEC = 0.25;

function readStoredFtp(): number {
  try {
    const raw = window.localStorage.getItem(FTP_STORAGE_KEY);
    if (raw === null) return DEFAULT_FTP;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_FTP;
    return Math.min(MAX_FTP, Math.max(MIN_FTP, Math.round(parsed)));
  } catch {
    return DEFAULT_FTP;
  }
}

function storeFtp(ftp: number): void {
  try {
    window.localStorage.setItem(FTP_STORAGE_KEY, String(ftp));
  } catch {
    // Private mode or blocked storage: the FTP still applies for this session.
  }
}

function showFatalError(root: HTMLElement, title: string, detail: string): void {
  root.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'fatal-screen';
  const card = document.createElement('div');
  card.className = 'fatal-card';
  const mark = document.createElement('div');
  mark.className = 'brand-mark';
  mark.textContent = '▲';
  const heading = document.createElement('h1');
  heading.textContent = title;
  const copy = document.createElement('p');
  copy.textContent = detail;
  const hint = document.createElement('p');
  hint.className = 'fatal-hint';
  hint.textContent = 'Tip: use a recent desktop Chrome, Edge or Opera with WebGL and Web Bluetooth for the full experience.';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'btn btn-primary';
  retry.textContent = 'Reload';
  retry.addEventListener('click', () => window.location.reload());
  card.append(mark, heading, copy, hint, retry);
  wrap.append(card);
  root.append(wrap);
}

function showLoading(root: HTMLElement): void {
  root.innerHTML = `
    <div class="boot-screen">
      <div class="boot-card">
        <div class="brand-mark boot-mark">▲</div>
        <span class="eyebrow">30-MIN SURVIVAL RIDE</span>
        <h1>ALPINE GAUNTLET</h1>
        <p class="boot-status">Loading the mountain…</p>
        <div class="boot-bar"><i></i></div>
      </div>
    </div>`;
}

function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function perkIndexFromCode(code: string): number {
  switch (code) {
    case 'Digit1':
    case 'Numpad1':
      return 0;
    case 'Digit2':
    case 'Numpad2':
      return 1;
    case 'Digit3':
    case 'Numpad3':
      return 2;
    default:
      return -1;
  }
}

/**
 * Parse an optional 1-based `?segment=N` URL query parameter (e.g. `?segment=1`
 * for Valley Warm-up, `?segment=2` for Pine Switchbacks) into a clamped 0-based index.
 */
function parseSegmentQueryParam(search: string, segmentCount: number): number | null {
  const raw = new URLSearchParams(search).get('segment');
  if (raw === null || raw.trim() === '') return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return null;
  return Math.min(segmentCount - 1, Math.max(0, Math.floor(parsed) - 1));
}

async function boot(): Promise<void> {
  const canvas = document.getElementById('game-canvas');
  const hudRoot = document.getElementById('hud');
  if (!(canvas instanceof HTMLCanvasElement) || !hudRoot) {
    throw new Error('The page is missing the #game-canvas or #hud element.');
  }

  showLoading(hudRoot);

  const plan = await loadWorkoutPlan();
  const storedFtp = readStoredFtp();

  // World first: if WebGL is unavailable we fail before wiring any listeners.
  const world = new AlpineWorld(canvas);
  const telemetry = new TelemetryManager();
  const rig = new KeyboardRig(window);

  let ftp = storedFtp;
  let game: GameLoop | null = null;

  const handleGameEvent = (event: GameEvent): void => {
    hud.toast(event);
    switch (event.type) {
      case 'jump':
        world.pulse('jump');
        break;
      case 'hit':
      case 'chasm_failed':
        world.pulse('hit');
        break;
      case 'caught':
        world.pulse('catch');
        break;
      case 'chasm_cleared':
      case 'escaped':
      case 'workout_complete':
        world.pulse('clear');
        break;
      default:
        break;
    }
  };

  const hud = new Hud(
    hudRoot,
    {
      onConnectBle: () => {
        void telemetry.connectBle();
      },
      onDisconnectBle: () => {
        void telemetry.disconnectBle();
      },
      onFtpChange: (nextFtp: number) => {
        const clamped = Math.min(MAX_FTP, Math.max(MIN_FTP, Math.round(nextFtp)));
        ftp = clamped;
        game?.setFtp(clamped);
        telemetry.setFtp(clamped);
        hud.setFtp(clamped);
        storeFtp(clamped);
      },
      onTimeScaleChange: (scale: number) => {
        const g = game;
        if (!g) return;
        g.setTimeScale(scale);
        hud.setTimeScale(g.state.timeScale);
      },
      onPickPerk: (index: number) => {
        if (!game) return;
        // If a finished run is somehow still on screen, ignore picks.
        game.pickPerk(index);
      },
      onRestart: () => {
        if (!game) return;
        world.reset();
        rig.reset();
        game.restart();
        hud.setTimeScale(game.state.timeScale);
      },
    },
    storedFtp,
  );

  game = new GameLoop({
    plan,
    ftp,
    timeScale: 1,
    source: 'simulation',
    seed: (Date.now() ^ 0x51a7e) >>> 0,
    onEvent: handleGameEvent,
  });
  const loop = game;

  // Optional 1-based `?segment=N` query param to boot straight into a segment for testing.
  const initialSegment = parseSegmentQueryParam(window.location.search, plan.segments.length);
  if (initialSegment !== null && initialSegment > 0) {
    world.reset();
    loop.jumpToSegment(initialSegment);
  }

  telemetry.setFtp(ftp);
  hud.setTotalDuration(plan.totalDurationSec);
  hud.setFtp(ftp);
  hud.setTimeScale(loop.state.timeScale);

  const refreshTelemetryStatus = (): void => {
    hud.setBleStatus(telemetry.getStatus());
  };
  refreshTelemetryStatus();
  telemetry.subscribe(() => refreshTelemetryStatus());

  // Perk draft hotkeys (1-3 / numpad 1-3) and segment-jump shortcuts ([ / ]).
  window.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || isTextEntry(event.target)) return;
    if (loop.isDrafting) {
      const index = perkIndexFromCode(event.code);
      if (index < 0) return;
      if (loop.pickPerk(index)) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }

    if (loop.state.phase !== 'riding') return;
    if (event.key === ']' || event.key === '[') {
      const delta = event.key === ']' ? 1 : -1;
      const target = Math.min(
        loop.state.segmentCount - 1,
        Math.max(0, loop.state.segmentIndex + delta),
      );
      if (target !== loop.state.segmentIndex) {
        world.reset();
        loop.jumpToSegment(target);
      }
      event.preventDefault();
      event.stopPropagation();
    }
  });

  // Pause the simulation clock while the tab is hidden so nobody returns to a wipeout.
  let lastFrame = performance.now();
  let elapsed = 0;
  let statusTimer = 0;
  let sourceBefore: TelemetrySource = 'simulation';

  let frameId: number;
  document.addEventListener('visibilitychange', () => {
    lastFrame = performance.now();
    if (document.hidden) rig.reset();
  });

  const frame = (now: number): void => {
    frameId = window.requestAnimationFrame(frame);
    if (document.hidden) return;

    const rawDt = (now - lastFrame) / 1000;
    lastFrame = now;
    const dt = Math.min(MAX_FRAME_DT, Math.max(0, rawDt));
    elapsed += dt;

    const state = loop.state;
    let controls = rig.read();
    if (loop.isDrafting || state.phase !== 'riding') {
      // No sprint boost or jumps while the draft modal / summit screen is up.
      const idle: KeyboardControls = { steer: 0, sprintHeld: false, jumpPressed: false };
      controls = idle;
    }

    // Telemetry runs on simulated time so fast-forward also speeds up the pedalling model.
    const dtSim = dt * loop.getSimulationRate();
    const sample = telemetry.poll(dtSim, loop.getSimulationBaseWatts(), controls.sprintHeld);
    loop.setTelemetry(sample);
    loop.update(dt, controls);

    // Keep the HUD's SIM/BLE badge in sync with live sample freshness.
    if (sample.source !== sourceBefore) {
      sourceBefore = sample.source;
      refreshTelemetryStatus();
    }
    statusTimer += dt;
    if (statusTimer >= STATUS_REFRESH_SEC) {
      statusTimer = 0;
      refreshTelemetryStatus();
    }

    world.update(loop.state, dt, elapsed);
    hud.update(loop.state);
  };

  refreshTelemetryStatus();
  frameId = window.requestAnimationFrame(frame);

  window.addEventListener('pagehide', (event) => {
    rig.reset();
    if (event.persisted) return;
    window.cancelAnimationFrame(frameId);
    void telemetry.disconnectBle();
    hud.dispose();
    rig.dispose();
    world.dispose();
  });
}

boot().catch((error: unknown) => {
  const root = document.getElementById('hud');
  const message = error instanceof Error ? error.message : String(error);
  const webglFailure = /webgl|context/i.test(message);
  if (root) {
    showFatalError(
      root,
      webglFailure ? '3D graphics unavailable' : 'Could not start Alpine Gauntlet',
      webglFailure
        ? 'Alpine Gauntlet needs WebGL to render the mountain. Enable hardware acceleration or try another browser.'
        : message,
    );
  }
  console.error('[Alpine Gauntlet] boot failed:', error);
});
