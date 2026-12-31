import type { TelemetryData, TelemetrySource } from '../types/game';

/* -------------------------------------------------------------------------- */
/*  Minimal Web Bluetooth typings (kept local so no extra packages are needed) */
/* -------------------------------------------------------------------------- */

interface BleCharacteristic {
  readonly uuid: string;
  readonly value?: DataView | null;
  startNotifications(): Promise<BleCharacteristic>;
  stopNotifications(): Promise<BleCharacteristic>;
  addEventListener(type: string, listener: (event: { target: BleCharacteristic | null }) => void): void;
  removeEventListener(type: string, listener: (event: { target: BleCharacteristic | null }) => void): void;
}

interface BleService {
  readonly uuid: string;
  getCharacteristic(uuid: string): Promise<BleCharacteristic>;
}

interface BleServer {
  readonly connected: boolean;
  connect(): Promise<BleServer>;
  disconnect(): void;
  getPrimaryServices(): Promise<BleService[]>;
  getPrimaryService?(uuid: string): Promise<BleService>;
}

interface BleDevice {
  readonly name?: string;
  readonly gatt?: BleServer;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

interface BleApi {
  requestDevice(options: { acceptAllDevices: boolean; optionalServices: string[] }): Promise<BleDevice>;
}

interface RequestedBleDeviceOptions {
  acceptAllDevices: boolean;
  optionalServices: string[];
}

const FTMS_SERVICE = '00001826-0000-1000-8000-00805f9b34fb';
const FTMS_INDOOR_BIKE_DATA = '00002ad2-0000-1000-8000-00805f9b34fb';
const CPS_SERVICE = '00001818-0000-1000-8000-00805f9b34fb';
const CPS_MEASUREMENT = '00002a63-0000-1000-8000-00805f9b34fb';

function getBluetoothApi(): BleApi | null {
  if (typeof navigator === 'undefined') return null;
  const candidate = (navigator as Navigator & { bluetooth?: BleApi }).bluetooth;
  return candidate ?? null;
}

/* -------------------------------------------------------------------------- */
/*  Standard GATT parsers (0x2AD2 Indoor Bike Data, 0x2A63 Cycling Power)      */
/* -------------------------------------------------------------------------- */

export interface ParsedPowerSample {
  power: number | null;
  cadence: number | null;
  speedKmh: number | null;
  heartRate: number | null;
}

export interface ParsedCyclingPower extends ParsedPowerSample {
  crankRevolutions: number | null;
  crankEventTime: number | null;
}

function emptyParsedSample(): ParsedPowerSample {
  return { power: null, cadence: null, speedKmh: null, heartRate: null };
}

/**
 * Parse Fitness Machine Service "Indoor Bike Data" (0x2AD2).
 * Bit 0 is inverted: 0 means instantaneous speed IS present.
 * Bits 1-12: avg speed, inst cadence (0.5 rpm), avg cadence, total distance,
 * resistance, inst power, avg power, expended energy (5 bytes), heart rate,
 * metabolic equivalent, elapsed time, remaining time.
 */
export function parseFtmsIndoorBikeData(view: DataView): ParsedPowerSample | null {
  if (view.byteLength < 2) return null;

  const flags = view.getUint16(0, true);
  const out = emptyParsedSample();
  let offset = 2;

  const has = (bit: number): boolean => (flags & (1 << bit)) !== 0;
  const canRead = (bytes: number): boolean => offset + bytes <= view.byteLength;
  const skip = (bytes: number): boolean => {
    if (!canRead(bytes)) return false;
    offset += bytes;
    return true;
  };

  // Bit 0 = More Data. When cleared, instantaneous speed (0.01 km/h) is present.
  if (!has(0)) {
    if (!canRead(2)) return out;
    out.speedKmh = view.getUint16(offset, true) * 0.01;
    offset += 2;
  }
  if (has(1)) {
    if (!skip(2)) return out;
  }
  if (has(2)) {
    if (!canRead(2)) return out;
    out.cadence = view.getUint16(offset, true) * 0.5;
    offset += 2;
  }
  if (has(3)) {
    if (!skip(2)) return out;
  }
  if (has(4)) {
    if (!skip(3)) return out; // total distance is uint24
  }
  if (has(5)) {
    // GSS specifies uint8. Accept older two-byte resistance only on an exact length match.
    if (flags & 0xe000) return null;
    let tail = 0;
    for (const [index, size] of [2, 2, 5, 1, 1, 2, 2].entries()) {
      if (has(6 + index)) tail += size;
    }
    const width = view.byteLength - offset - tail;
    if (width !== 1 && width !== 2) return null;
    offset += width;
  }
  if (has(6)) {
    if (!canRead(2)) return out;
    out.power = Math.max(0, view.getInt16(offset, true));
    offset += 2;
  }
  if (has(7)) {
    if (!skip(2)) return out;
  }
  if (has(8)) {
    // Expended energy group: total energy (2) + energy/hour (2) + energy/minute (1).
    if (!skip(5)) return out;
  }
  if (has(9)) {
    if (!canRead(1)) return out;
    out.heartRate = view.getUint8(offset);
    offset += 1;
  }
  if (has(10)) {
    if (!skip(1)) return out;
  }
  if (has(11)) {
    if (!skip(2)) return out;
  }
  if (has(12)) {
    if (!skip(2)) return out;
  }

  return out;
}

/**
 * Parse Cycling Power Measurement (0x2A63).
 * Instantaneous power (sint16, watts) is always the first field after flags.
 */
export function parseCpsMeasurement(view: DataView): ParsedCyclingPower | null {
  if (view.byteLength < 4) return null;

  const flags = view.getUint16(0, true);
  const out: ParsedCyclingPower = {
    ...emptyParsedSample(),
    power: Math.max(0, view.getInt16(2, true)),
    crankRevolutions: null,
    crankEventTime: null,
  };

  let offset = 4;
  const has = (bit: number): boolean => (flags & (1 << bit)) !== 0;
  const canRead = (bytes: number): boolean => offset + bytes <= view.byteLength;
  const skip = (bytes: number): boolean => {
    if (!canRead(bytes)) return false;
    offset += bytes;
    return true;
  };

  if (has(0)) {
    if (!skip(1)) return out; // pedal power balance
  }
  if (has(2)) {
    if (!skip(2)) return out; // accumulated torque
  }
  if (has(4)) {
    if (!skip(6)) return out; // wheel revolutions (uint32) + event time (uint16)
  }
  if (has(5)) {
    if (!canRead(4)) return out;
    out.crankRevolutions = view.getUint16(offset, true);
    out.crankEventTime = view.getUint16(offset + 2, true);
    offset += 4;
  }
  if (has(6)) {
    if (!skip(4)) return out; // extreme force magnitudes
  }
  if (has(7)) {
    if (!skip(4)) return out; // extreme torque magnitudes
  }
  if (has(8)) {
    if (!skip(3)) return out; // extreme angles (uint24)
  }
  if (has(9)) {
    if (!skip(2)) return out; // top dead spot angle
  }
  if (has(10)) {
    if (!skip(2)) return out; // bottom dead spot angle
  }
  if (has(11)) {
    if (!skip(2)) return out; // accumulated energy
  }

  return out;
}

class CrankCadenceEstimator {
  private lastRevolutions: number | null = null;
  private lastEventTime: number | null = null;
  private lastUpdateAt = 0;
  private cadence = 0;

  reset(): void {
    this.lastRevolutions = null;
    this.lastEventTime = null;
    this.lastUpdateAt = 0;
    this.cadence = 0;
  }

  update(revolutions: number, eventTime: number, now: number): number {
    if (this.lastRevolutions === null || this.lastEventTime === null) {
      this.lastRevolutions = revolutions;
      this.lastEventTime = eventTime;
      this.lastUpdateAt = now;
      return this.cadence;
    }

    const deltaRevolutions = (revolutions - this.lastRevolutions + 65536) % 65536;
    const deltaTicks = (eventTime - this.lastEventTime + 65536) % 65536;
    this.lastRevolutions = revolutions;
    this.lastEventTime = eventTime;

    if (deltaRevolutions > 0 && deltaTicks > 0) {
      // CPS crank event time has a resolution of 1/1024 s.
      const seconds = deltaTicks / 1024;
      const instantaneous = (deltaRevolutions / seconds) * 60;
      if (Number.isFinite(instantaneous) && instantaneous > 0 && instantaneous < 240) {
        this.cadence = this.cadence === 0 ? instantaneous : this.cadence * 0.5 + instantaneous * 0.5;
        this.lastUpdateAt = now;
      }
    }

    if (now - this.lastUpdateAt > 3000) this.cadence = 0;
    return this.cadence;
  }

  read(now: number): number {
    return now - this.lastUpdateAt > 3000 ? 0 : this.cadence;
  }
}

/* -------------------------------------------------------------------------- */
/*  Keyboard rig                                                               */
/* -------------------------------------------------------------------------- */

export interface KeyboardControls {
  /** -1 = left, 0 = straight, +1 = right. */
  steer: -1 | 0 | 1;
  /** Space is currently held (simulated sprint / power boost). */
  sprintHeld: boolean;
  /** True for one read only after a fresh Space press. */
  jumpPressed: boolean;
}

function isTextEntryTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/** Global keyboard listener: Space = sprint/jump, ArrowLeft/ArrowRight = steer. */
export class KeyboardRig {
  private left = false;
  private right = false;
  private sprint = false;
  private jumpQueued = false;
  private readonly target: Window;

  constructor(target: Window = window) {
    this.target = target;
    this.target.addEventListener('keydown', this.onKeyDown, { passive: false });
    this.target.addEventListener('keyup', this.onKeyUp);
    this.target.addEventListener('blur', this.onBlur);
  }

  /** Read the current controls. Clears the one-shot jump press. */
  read(): KeyboardControls {
    const rawSteer = (this.right ? 1 : 0) - (this.left ? 1 : 0);
    const steer: -1 | 0 | 1 = rawSteer > 0 ? 1 : rawSteer < 0 ? -1 : 0;
    const controls: KeyboardControls = {
      steer,
      sprintHeld: this.sprint,
      jumpPressed: this.jumpQueued,
    };
    this.jumpQueued = false;
    return controls;
  }

  /** Release every held key (used when input focus moves into a text field). */
  reset(): void {
    this.left = false;
    this.right = false;
    this.sprint = false;
    this.jumpQueued = false;
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onKeyDown);
    this.target.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('blur', this.onBlur);
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (isTextEntryTarget(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;

    switch (event.code) {
      case 'Space':
        event.preventDefault();
        if (!event.repeat) this.jumpQueued = true;
        this.sprint = true;
        break;
      case 'ArrowLeft':
        event.preventDefault();
        this.left = true;
        break;
      case 'ArrowRight':
        event.preventDefault();
        this.right = true;
        break;
      default:
        break;
    }
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    switch (event.code) {
      case 'Space':
        this.sprint = false;
        break;
      case 'ArrowLeft':
        this.left = false;
        break;
      case 'ArrowRight':
        this.right = false;
        break;
      default:
        break;
    }
  };

  private readonly onBlur = (): void => {
    this.reset();
  };
}

/* -------------------------------------------------------------------------- */
/*  Simulated power meter                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Smooth simulated rider used whenever BLE is unavailable or idle.
 * Tracks a target wattage (from the current workout segment) and adds a
 * +38% FTP sprint boost while Space is held.
 */
export class SimulatedPowerMeter {
  private ftp = 250;
  private power = 0;
  private cadence = 0;
  private clock = 0;

  setFtp(ftp: number): void {
    if (Number.isFinite(ftp) && ftp > 0) this.ftp = ftp;
  }

  reset(): void {
    this.power = 0;
    this.cadence = 0;
    this.clock = 0;
  }

  /**
   * @param dtSec Simulated/gameplay seconds elapsed (may be 0 while paused or multiplied by game speed).
   * @param targetBaseWatts Base simulated power for the current segment.
   * @param sprintHeld Whether the Space key is held.
   */
  update(dtSec: number, targetBaseWatts: number, sprintHeld: boolean): TelemetryData {
    const dt = Number.isFinite(dtSec) && dtSec > 0 ? Math.min(dtSec, 0.5) : 0;

    if (dt > 0) {
      this.clock += dt;
      const base = Number.isFinite(targetBaseWatts) ? Math.max(0, targetBaseWatts) : 0;
      const goal = base + (sprintHeld ? this.ftp * 0.38 : 0);
      const rate = goal > this.power ? (sprintHeld ? 3.4 : 2.2) : 1.6;
      this.power += (goal - this.power) * (1 - Math.exp(-dt * rate));

      const effort = Math.max(0, this.power) / this.ftp;
      const targetCadence = 58 + effort * 100 * 0.36 + (sprintHeld ? 8 : 0);
      const cadenceRate = 2.4;
      this.cadence += (targetCadence - this.cadence) * (1 - Math.exp(-dt * cadenceRate));
    }

    const wobble = (Math.sin(this.clock * 1.9) * 2.2 + Math.sin(this.clock * 0.57 + 1.3) * 1.6) * Math.min(1, this.power / 100);
    const sprintShudder = sprintHeld ? Math.sin(this.clock * 12.5) * 1.5 : 0;
    const watts = Math.max(0, Math.min(this.ftp * 2.4, this.power + wobble + sprintShudder));
    const cadenceWobble = Math.sin(this.clock * 2.1) * 1.5;
    const rpm = Math.max(0, Math.min(150, this.cadence + cadenceWobble));

    return {
      power: Math.round(watts),
      cadence: Math.round(rpm),
      timestamp: Date.now(),
      source: 'simulation',
    };
  }
}

/* -------------------------------------------------------------------------- */
/*  Web Bluetooth power client                                                 */
/* -------------------------------------------------------------------------- */

export type BluetoothState =
  | 'unsupported'
  | 'idle'
  | 'requesting'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'error';

export interface TelemetryStatus {
  bluetoothSupported: boolean;
  bluetoothState: BluetoothState;
  deviceName: string | null;
  source: TelemetrySource;
  message: string;
  lastBleSampleAt: number | null;
  lastBlePower: number | null;
}

type CharacteristicValueListener = (event: { target: BleCharacteristic | null }) => void;

interface Subscription {
  characteristic: BleCharacteristic;
  listener: CharacteristicValueListener;
}

const BLE_STALE_MS = 5000;

function errorName(error: unknown): string {
  if (error instanceof DOMException) return error.name;
  if (typeof error === 'object' && error !== null && 'name' in error) {
    const name = (error as { name?: unknown }).name;
    if (typeof name === 'string') return name;
  }
  return '';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

class BlePowerClient {
  state: BluetoothState = 'idle';
  deviceName: string | null = null;
  message = 'Simulation mode — connect a BLE power meter for real watts.';
  lastSample: TelemetryData | null = null;

  private device: BleDevice | null = null;
  private server: BleServer | null = null;
  private readonly subscriptions: Subscription[] = [];
  private readonly crankEstimator = new CrankCadenceEstimator();
  private lastCadence = 0;
  private lastHeartRate: number | null = null;
  private active = false;
  private session = 0;
  private ftmsCadenceAt = -Infinity;

  constructor(private readonly onStateChange: () => void) {
    if (!getBluetoothApi()) {
      this.state = 'unsupported';
      this.message = 'Web Bluetooth unavailable — simulation mode active (use Chrome or Edge over HTTPS).';
    }
  }

  isSupported(): boolean {
    return getBluetoothApi() !== null;
  }

  isFresh(now = Date.now()): boolean {
    return (
      this.state === 'connected' &&
      this.lastSample !== null &&
      now - this.lastSample.timestamp <= BLE_STALE_MS
    );
  }

  async connect(): Promise<void> {
    const bluetooth = getBluetoothApi();
    if (!bluetooth) {
      this.state = 'unsupported';
      this.message = 'Web Bluetooth unavailable — simulation mode active (use Chrome or Edge over HTTPS).';
      this.onStateChange();
      return;
    }
    if (this.active || this.state === 'connected') return;

    const session = ++this.session;
    this.ftmsCadenceAt = -Infinity;
    this.active = true;
    this.lastSample = null;
    this.lastCadence = 0;
    this.lastHeartRate = null;
    this.crankEstimator.reset();
    this.state = 'requesting';
    this.message = 'Choose a smart trainer or power meter in the Bluetooth picker…';
    this.onStateChange();

    let device: BleDevice | null = null;
    try {
      const options: RequestedBleDeviceOptions = {
        acceptAllDevices: true,
        optionalServices: [FTMS_SERVICE, CPS_SERVICE],
      };
      device = await bluetooth.requestDevice(options);
      if (session !== this.session) return;
      this.device = device;
      this.deviceName = device.name?.trim() || 'BLE device';

      if (!device.gatt) throw new Error('The selected device does not expose a GATT server.');

      this.state = 'connecting';
      this.message = `Connecting to ${this.deviceName}…`;
      this.onStateChange();

      const server = await device.gatt.connect();
      if (session !== this.session) {
        if (device !== this.device && server.connected) server.disconnect();
        return;
      }
      this.server = server;
      device.addEventListener('gattserverdisconnected', this.handleGattDisconnected);

      const services = await this.discoverServices(server);
      if (session !== this.session) return;
      const protocols = new Set<string>();

      for (const service of services) {
        if (session !== this.session) return;
        const serviceUuid = service.uuid.toLowerCase();
        if (serviceUuid === FTMS_SERVICE) {
          const attached = await this.attachCharacteristic(
            service,
            FTMS_INDOOR_BIKE_DATA,
            this.handleFtmsNotification,
          );
          if (attached) protocols.add('FTMS');
        } else if (serviceUuid === CPS_SERVICE) {
          const attached = await this.attachCharacteristic(
            service,
            CPS_MEASUREMENT,
            this.handleCpsNotification,
          );
          if (attached) protocols.add('CPS');
        }
      }

      if (session !== this.session) return;
      if (!server.connected) throw new Error('Device disconnected during setup.');
      if (protocols.size === 0) {
        throw new Error(
          'No FTMS Indoor Bike Data (0x2AD2) or Cycling Power Measurement (0x2A63) characteristic found on this device.',
        );
      }

      this.active = false;
      this.state = 'connected';
      this.message = `Connected to ${this.deviceName} · ${Array.from(protocols).join(' + ')}`;
      this.onStateChange();
    } catch (error) {
      if (session !== this.session) return;
      const name = errorName(error);
      const cancelled = !device && name === 'NotFoundError';
      await this.teardown();
      this.active = false;
      this.deviceName = cancelled ? null : this.deviceName;
      this.state = cancelled ? 'idle' : 'error';
      if (cancelled) {
        this.message = 'Bluetooth selection cancelled — simulation mode active.';
      } else if (name === 'SecurityError') {
        this.message = 'Bluetooth permission blocked — allow Bluetooth access and try again.';
      } else if (name === 'NetworkError') {
        this.message = 'Bluetooth connection failed — wake the device and move it closer.';
      } else {
        this.message = `Bluetooth unavailable: ${errorMessage(error)}`;
      }
      this.onStateChange();
    }
  }

  async disconnect(): Promise<void> {
    const wasActive = this.state === 'connected' || this.state === 'connecting';
    await this.teardown();
    this.active = false;
    this.lastSample = null;
    this.deviceName = null;
    if (this.isSupported()) {
      this.state = 'idle';
      this.message = wasActive
        ? 'Bluetooth disconnected — simulation mode active.'
        : 'Simulation mode — connect a BLE power meter for real watts.';
    }
    this.onStateChange();
  }

  private async discoverServices(server: BleServer): Promise<BleService[]> {
    try {
      return await server.getPrimaryServices();
    } catch {
      const services: BleService[] = [];
      if (server.getPrimaryService) {
        for (const uuid of [FTMS_SERVICE, CPS_SERVICE]) {
          try {
            services.push(await server.getPrimaryService(uuid));
          } catch {
            // Service not present on this device; keep probing the other one.
          }
        }
      }
      return services;
    }
  }

  private async attachCharacteristic(
    service: BleService,
    characteristicUuid: string,
    listener: CharacteristicValueListener,
  ): Promise<boolean> {
    const session = this.session;
    try {
      const characteristic = await service.getCharacteristic(characteristicUuid);
      if (session !== this.session) return false;
      await characteristic.startNotifications();
      if (session !== this.session) return false;
      characteristic.addEventListener('characteristicvaluechanged', listener);
      this.subscriptions.push({ characteristic, listener });
      return true;
    } catch {
      return false;
    }
  }

  private readonly handleFtmsNotification = (event: { target: BleCharacteristic | null }): void => {
    const characteristic = event.target;
    const value = characteristic?.value;
    if (!value) return;
    const parsed = parseFtmsIndoorBikeData(value);
    if (!parsed) return;

    if (parsed.cadence !== null) {
      this.lastCadence = parsed.cadence;
      this.ftmsCadenceAt = Date.now();
    }
    if (parsed.heartRate !== null) this.lastHeartRate = parsed.heartRate;
    if (parsed.power !== null) this.publishSample(parsed.power);
  };

  private readonly handleCpsNotification = (event: { target: BleCharacteristic | null }): void => {
    const characteristic = event.target;
    const value = characteristic?.value;
    if (!value) return;
    const parsed = parseCpsMeasurement(value);
    if (!parsed) return;

    const now = Date.now();
    if (parsed.crankRevolutions !== null && parsed.crankEventTime !== null) {
      this.crankEstimator.update(parsed.crankRevolutions, parsed.crankEventTime, now);
    }
    this.publishSample(parsed.power ?? 0);
  };

  private publishSample(powerWatts: number): void {
    const now = Date.now();
    const sample: TelemetryData = {
      power: Math.max(0, Math.round(powerWatts)),
      cadence: Math.round(now - this.ftmsCadenceAt <= 3000 ? this.lastCadence : this.crankEstimator.read(now)),
      timestamp: now,
      source: 'ble',
    };
    if (this.lastHeartRate !== null) sample.heartRate = Math.round(this.lastHeartRate);
    this.lastSample = sample;
  }

  private readonly handleGattDisconnected = (): void => {
    if (!this.active && this.state !== 'connected') return;
    void this.handleUnexpectedDisconnect();
  };

  private async handleUnexpectedDisconnect(): Promise<void> {
    const name = this.deviceName;
    await this.teardown();
    this.active = false;
    this.lastSample = null;
    this.deviceName = null;
    this.state = 'disconnected';
    this.message = `${name ?? 'Bluetooth device'} disconnected — simulation mode active.`;
    this.onStateChange();
  }

  private async teardown(): Promise<void> {
    ++this.session;
    const device = this.device;
    const server = this.server;
    if (device && server) {
      device.removeEventListener('gattserverdisconnected', this.handleGattDisconnected);
    }
    for (const subscription of this.subscriptions) {
      subscription.characteristic.removeEventListener('characteristicvaluechanged', subscription.listener);
      try {
        await subscription.characteristic.stopNotifications();
      } catch {
        // The device may already be gone; nothing else to clean up.
      }
    }
    this.subscriptions.length = 0;
    try {
      if (server?.connected) server.disconnect();
    } catch {
      // GATT server already closed.
    }
    this.server = null;
    this.device = null;
  }
}

/* -------------------------------------------------------------------------- */
/*  Unified telemetry manager: BLE when fresh, simulator otherwise             */
/* -------------------------------------------------------------------------- */

export class TelemetryManager {
  private readonly ble = new BlePowerClient(() => this.notify());
  private readonly simulator = new SimulatedPowerMeter();
  private readonly listeners = new Set<(status: TelemetryStatus) => void>();

  setFtp(ftp: number): void {
    if (!Number.isFinite(ftp) || ftp <= 0) return;
    this.simulator.setFtp(ftp);
  }

  isBleSupported(): boolean {
    return this.ble.isSupported();
  }

  subscribe(listener: (status: TelemetryStatus) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getStatus(now = Date.now()): TelemetryStatus {
    const fresh = this.ble.isFresh(now);
    const source: TelemetrySource = fresh ? 'ble' : 'simulation';
    let message = this.ble.message;

    if (this.ble.state === 'connected' && !fresh) {
      message = `${this.ble.deviceName ?? 'BLE device'} connected — waiting for power data (simulator active).`;
    } else if (this.ble.state === 'idle' && this.ble.isSupported()) {
      message = 'Simulation mode — connect a BLE power meter for real watts.';
    }

    return {
      bluetoothSupported: this.ble.isSupported(),
      bluetoothState: this.ble.state,
      deviceName: this.ble.deviceName,
      source,
      message,
      lastBleSampleAt: this.ble.lastSample?.timestamp ?? null,
      lastBlePower: this.ble.lastSample?.power ?? null,
    };
  }

  async connectBle(): Promise<void> {
    await this.ble.connect();
  }

  async disconnectBle(): Promise<void> {
    await this.ble.disconnect();
  }

  /**
   * Produce the frame's telemetry sample. The simulator keeps running in the
   * background so a BLE dropout falls back seamlessly without a watts spike.
   */
  poll(dtSec: number, targetBaseWatts: number, sprintHeld: boolean): TelemetryData {
    const fallback = this.simulator.update(dtSec, targetBaseWatts, sprintHeld);
    const now = Date.now();
    if (this.ble.isFresh(now) && this.ble.lastSample) {
      return this.ble.lastSample;
    }
    return fallback;
  }

  private notify(): void {
    const status = this.getStatus();
    for (const listener of this.listeners) listener(status);
  }
}
