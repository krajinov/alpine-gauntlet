import type {
  BiomeId,
  SegmentEvent,
  ThreatKind,
  WorkoutPlan,
  WorkoutSegment,
  Zone,
} from '../types/game';

export interface ZoneDefinition {
  zone: Zone;
  name: string;
  shortName: string;
  /** Inclusive lower bound in % FTP. */
  minPercent: number;
  /** Exclusive upper bound in % FTP (Infinity for Z6). */
  maxPercent: number;
  color: string;
  /** Broad gameplay family for the zone. */
  family: 'recovery' | 'climb' | 'sprint';
}

export const ZONE_DEFINITIONS: Record<Zone, ZoneDefinition> = {
  1: {
    zone: 1,
    name: 'Active Recovery',
    shortName: 'Recovery',
    minPercent: 0,
    maxPercent: 55,
    color: '#86b7dc',
    family: 'recovery',
  },
  2: {
    zone: 2,
    name: 'Endurance',
    shortName: 'Endurance',
    minPercent: 55,
    maxPercent: 75,
    color: '#5fd0bd',
    family: 'recovery',
  },
  3: {
    zone: 3,
    name: 'Tempo',
    shortName: 'Tempo',
    minPercent: 75,
    maxPercent: 90,
    color: '#e7c45c',
    family: 'climb',
  },
  4: {
    zone: 4,
    name: 'Threshold',
    shortName: 'Threshold',
    minPercent: 90,
    maxPercent: 105,
    color: '#f39a4a',
    family: 'climb',
  },
  5: {
    zone: 5,
    name: 'VO2 Max',
    shortName: 'VO2',
    minPercent: 105,
    maxPercent: 120,
    color: '#f26450',
    family: 'sprint',
  },
  6: {
    zone: 6,
    name: 'Anaerobic',
    shortName: 'Anaerobic',
    minPercent: 120,
    maxPercent: Number.POSITIVE_INFINITY,
    color: '#e05cf2',
    family: 'sprint',
  },
};

export const ALL_ZONES: Zone[] = [1, 2, 3, 4, 5, 6];

/** First % FTP at which Z5 (sprint / impulse) begins. */
export const SPRINT_MIN_PERCENT = ZONE_DEFINITIONS[5].minPercent;

/** Classic Coggan-style zone lookup: 55 / 75 / 90 / 105 / 120 % FTP boundaries. */
export function zoneForPercent(percentFtp: number): Zone {
  if (!Number.isFinite(percentFtp)) return 1;
  if (percentFtp < 55) return 1;
  if (percentFtp < 75) return 2;
  if (percentFtp < 90) return 3;
  if (percentFtp < 105) return 4;
  if (percentFtp < 120) return 5;
  return 6;
}

export function zoneDefinition(zone: Zone): ZoneDefinition {
  return ZONE_DEFINITIONS[zone];
}

export function zoneColor(zone: Zone): string {
  return ZONE_DEFINITIONS[zone].color;
}

export function powerToPercentFtp(powerWatts: number, ftp: number): number {
  if (!Number.isFinite(powerWatts) || !Number.isFinite(ftp) || ftp <= 0) return 0;
  return (Math.max(0, powerWatts) / ftp) * 100;
}

/** The gameplay event family associated with a training zone. */
export function defaultEventForZone(zone: Zone): SegmentEvent {
  if (zone <= 2) return 'recovery';
  if (zone <= 4) return 'rockfall';
  return 'chasm';
}

export function describeEvent(event: SegmentEvent): string {
  switch (event) {
    case 'recovery':
      return 'Recovery · perk draft between segments';
    case 'rockfall':
      return 'Climb · rockfall avoidance';
    case 'chasm':
      return 'Sprint · chasm jumps';
    case 'chase':
      return 'Sprint · predator chase';
    case 'finale':
      return 'Finale · chasms + sled-dog chase';
  }
}

export function formatClock(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '00:00';
  const rounded = Math.floor(totalSeconds + 0.0001);
  const minutes = Math.floor(rounded / 60);
  const seconds = rounded % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function getCurrentSegment(plan: WorkoutPlan, elapsedSec: number): WorkoutSegment {
  let cursor = 0;
  for (const segment of plan.segments) {
    if (elapsedSec < cursor + segment.durationSec) return segment;
    cursor += segment.durationSec;
  }
  return plan.segments[plan.segments.length - 1];
}

const ALLOWED_EVENTS_BY_ZONE: Record<SegmentEvent, readonly Zone[]> = {
  recovery: [1, 2],
  rockfall: [3, 4],
  chasm: [5, 6],
  chase: [5, 6],
  finale: [6],
};

const BIOMES: readonly BiomeId[] = ['meadow', 'forest', 'alpine', 'ridge', 'glacier', 'summit'];
const EVENTS: readonly SegmentEvent[] = ['recovery', 'rockfall', 'chasm', 'chase', 'finale'];
const THREAT_KINDS: readonly ThreatKind[] = ['bear', 'dog'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, key: string, context: string): string {
  const value = record[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${context}: "${key}" must be a non-empty string.`);
  }
  return value.trim();
}

function readFiniteNumber(record: Record<string, unknown>, key: string, context: string): number {
  const value = record[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${context}: "${key}" must be a finite number.`);
  }
  return value;
}

function isZone(value: unknown): value is Zone {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 6;
}

function isBiome(value: unknown): value is BiomeId {
  return typeof value === 'string' && (BIOMES as readonly string[]).includes(value);
}

function isSegmentEvent(value: unknown): value is SegmentEvent {
  return typeof value === 'string' && (EVENTS as readonly string[]).includes(value);
}

function isThreatKind(value: unknown): value is ThreatKind {
  return typeof value === 'string' && (THREAT_KINDS as readonly string[]).includes(value);
}

function parseSegment(raw: unknown, index: number): WorkoutSegment {
  const context = `Workout segment #${index + 1}`;
  if (!isRecord(raw)) throw new Error(`${context} must be an object.`);

  const id = readString(raw, 'id', context);
  const name = readString(raw, 'name', context);
  const description = readString(raw, 'description', context);
  const durationSec = readFiniteNumber(raw, 'durationSec', context);
  const targetPercentFtp = readFiniteNumber(raw, 'targetPercentFtp', context);

  if (durationSec <= 0) throw new Error(`${context}: "durationSec" must be greater than zero.`);
  if (targetPercentFtp <= 0) {
    throw new Error(`${context}: "targetPercentFtp" must be greater than zero.`);
  }
  if (!isZone(raw.zone)) throw new Error(`${context}: "zone" must be an integer from 1 to 6.`);
  if (!isSegmentEvent(raw.event)) {
    throw new Error(`${context}: "event" must be recovery, rockfall, chasm, chase or finale.`);
  }
  if (!isBiome(raw.biome)) {
    throw new Error(`${context}: "biome" must be meadow, forest, alpine, ridge, glacier or summit.`);
  }

  const zone = raw.zone;
  const event = raw.event;
  if (!ALLOWED_EVENTS_BY_ZONE[event].includes(zone)) {
    throw new Error(`${context}: event "${event}" is not valid for Z${zone}.`);
  }

  const targetZone = zoneForPercent(targetPercentFtp);
  if (targetZone !== zone) {
    throw new Error(
      `${context}: targetPercentFtp ${targetPercentFtp}% falls in Z${targetZone}, but the segment is Z${zone}.`,
    );
  }

  let threatKind: ThreatKind | undefined;
  if (raw.threatKind !== undefined) {
    if (!isThreatKind(raw.threatKind)) {
      throw new Error(`${context}: "threatKind" must be "bear" or "dog" when provided.`);
    }
    threatKind = raw.threatKind;
  }

  const segment: WorkoutSegment = {
    id,
    name,
    durationSec,
    zone,
    targetPercentFtp,
    event,
    biome: raw.biome,
    description,
  };
  if (threatKind) segment.threatKind = threatKind;
  return segment;
}

/** Validate and normalise unknown JSON into a typed 30-minute workout plan. */
export function parseWorkoutPlan(raw: unknown): WorkoutPlan {
  if (!isRecord(raw)) throw new Error('Workout file must contain a JSON object.');
  const context = 'Workout plan';

  const version = readFiniteNumber(raw, 'version', context);
  const title = readString(raw, 'title', context);
  const subtitle = readString(raw, 'subtitle', context);
  const totalDurationSec = readFiniteNumber(raw, 'totalDurationSec', context);

  if (totalDurationSec <= 0) throw new Error('Workout plan: "totalDurationSec" must be positive.');
  if (!Array.isArray(raw.segments) || raw.segments.length === 0) {
    throw new Error('Workout plan: "segments" must be a non-empty array.');
  }

  const segments = raw.segments.map((entry, index) => parseSegment(entry, index));
  const ids = new Set<string>();
  let computedTotal = 0;
  for (const segment of segments) {
    if (ids.has(segment.id)) throw new Error(`Workout plan: duplicate segment id "${segment.id}".`);
    ids.add(segment.id);
    computedTotal += segment.durationSec;
  }

  if (Math.abs(computedTotal - totalDurationSec) > 0.5) {
    throw new Error(
      `Workout plan: totalDurationSec is ${totalDurationSec}s but segments add up to ${computedTotal}s.`,
    );
  }

  return { version, title, subtitle, totalDurationSec, segments };
}

/** Fetch and validate alpine-gauntlet.json (served from /public). */
export async function loadWorkoutPlan(
  url = `${import.meta.env.BASE_URL}alpine-gauntlet.json`,
): Promise<WorkoutPlan> {
  let response: Response;
  try {
    response = await fetch(url, { cache: 'no-store' });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not fetch workout "${url}": ${reason}`);
  }

  if (!response.ok) {
    throw new Error(`Could not load workout "${url}" (HTTP ${response.status}).`);
  }

  let raw: unknown;
  try {
    raw = await response.json();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Workout "${url}" is not valid JSON: ${reason}`);
  }

  return parseWorkoutPlan(raw);
}
