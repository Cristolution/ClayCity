import { SeededRNG } from '../core/rng.ts';

/**
 * Parameters and painted layout for the "Clay Engine" map maker.
 *
 * This module owns the knob set, the painted zone layout, the share code and
 * the TWO randomness channels the world generator uses:
 *
 *  1. Structural RNG (`makeStructuralRng`) — an ordered, seeded stream. It
 *     makes the decisions that define the world's shape (hill slope, peak,
 *     building footprints, heights, stairs, ladders). Because the stream is
 *     ordered, adding or removing a call anywhere shifts everything after it.
 *     That is exactly what we want for structure: the layout is authored by
 *     the sequence of decisions, not by positions.
 *
 *  2. Position hash (`hash01`) — NOT an RNG. It is a pure function of a
 *     position plus a salt, so it is order-independent. Decoration (window
 *     placement, railings, plants, per-building tint, door choice) uses it so
 *     that refactoring the structural pass, or adding an unrelated RNG call,
 *     never moves a decorative detail. The reference project states the rule
 *     plainly: "Decoration randomness must use position hashes, never `_rng`,
 *     or seeds/share codes change."
 *
 * Never use the structural RNG for decoration, and never use a position hash
 * for structure.
 */

// ---------------------------------------------------------------------------
// Painted layout
// ---------------------------------------------------------------------------

/** Side length of the painted layout grid. */
export const LAYOUT_N = 16;
/** Number of cells in a painted layout (LAYOUT_N * LAYOUT_N). */
export const LAYOUT_CELL_COUNT = LAYOUT_N * LAYOUT_N;

/** Every layout cell carries one of these zone kinds. */
export type Zone = 'auto' | 'plaza' | 'street' | 'low' | 'tall' | 'garden' | 'empty';

/** The peak marker. It is a paintable brush and lives inside the layout string. */
export const PEAK_CHAR = '^';
/** Colour the painter uses for the peak marker (the clay accent). */
export const PEAK_COLOR = '#19B3A6';

export interface PlaceZoneDef {
  /** The character that paints this zone into the layout string. */
  char: string;
  /** The zone kind this character means. */
  zone: Zone;
  /** Short label for the UI. */
  label: string;
  /** What the generator does with the zone. */
  meaning: string;
  /** Hex colour the painter fills the cell with. */
  color: string;
}

/**
 * The zone table. Colours are the reference project's palette converted from
 * 0..1 floats to CSS hex.
 */
export const PLACE_ZONES: readonly PlaceZoneDef[] = [
  {
    char: '.',
    zone: 'auto',
    label: 'Auto',
    meaning: 'Automatic — the generator decides.',
    color: '#E0DED9',
  },
  {
    char: 'P',
    zone: 'plaza',
    label: 'Plaza',
    meaning: 'Flattens to its lowest point.',
    color: '#F0DBAD',
  },
  {
    char: 'S',
    zone: 'street',
    label: 'Street',
    meaning: 'Becomes an alley.',
    color: '#999694',
  },
  {
    char: 'L',
    zone: 'low',
    label: 'Low',
    meaning: 'Building height capped at 2; towers forbidden.',
    color: '#C2C9DB',
  },
  {
    char: 'T',
    zone: 'tall',
    label: 'Tall',
    meaning: 'Height cap +6; tower chance 0.6.',
    color: '#666B80',
  },
  {
    char: 'G',
    zone: 'garden',
    label: 'Garden',
    meaning: 'Left open.',
    color: '#8CA87A',
  },
  {
    char: 'E',
    zone: 'empty',
    label: 'Empty',
    meaning: 'Dropped to ground level 0.',
    color: '#FCFCFA',
  },
];

const ZONE_BY_CHAR: ReadonlyMap<string, PlaceZoneDef> = new Map(
  PLACE_ZONES.map((z) => [z.char, z]),
);

/** Every layout character that is not the peak marker. */
export const PLACE_ZONE_CHARS = PLACE_ZONES.map((z) => z.char).join('');

/** Zone colour lookup by layout character. */
export const PLACE_ZONE_COLORS: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(PLACE_ZONES.map((z) => [z.char, z.color])),
);

/** The zone a layout character means. Unknown characters and the peak marker are AUTO. */
export function zoneFromChar(char: string): Zone {
  return ZONE_BY_CHAR.get(char)?.zone ?? 'auto';
}

// ---------------------------------------------------------------------------
// Knobs
// ---------------------------------------------------------------------------

export type PlaceParamGroup = 'world' | 'buildings' | 'pieces';

export type PlaceParamId =
  | 'size'
  | 'steepness'
  | 'density'
  | 'height'
  | 'towers'
  | 'alleys'
  | 'ladders'
  | 'windows'
  | 'arches'
  | 'domes'
  | 'railings'
  | 'scaffolds'
  | 'stairs'
  | 'doors'
  | 'plants'
  | 'lanterns'
  | 'time';

export interface PlaceParamChoice {
  value: number;
  label: string;
}

export interface PlaceParamDef {
  id: PlaceParamId;
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
  group: PlaceParamGroup;
  /** True when the knob only takes whole numbers. */
  integer: boolean;
  /** One line explaining what the knob does. */
  hint?: string;
  /** When present the UI renders a segmented picker instead of a slider. */
  choices?: readonly PlaceParamChoice[];
}

/**
 * Every knob, in UI order. The numeric knobs are stored in this order in the
 * share code, so appending is safe and reordering is a format break.
 */
export const PLACE_PARAM_DEFS: readonly PlaceParamDef[] = [
  {
    id: 'size',
    label: 'City size',
    min: 24,
    max: 64,
    step: 2,
    default: 46,
    group: 'world',
    integer: true,
    hint: 'Cells per side of the city.',
  },
  {
    id: 'steepness',
    label: 'Hill steepness',
    min: 0,
    max: 1,
    step: 0.05,
    default: 0.5,
    group: 'world',
    integer: false,
    hint: 'Scales the slope of the hill the city sits on.',
  },
  {
    id: 'time',
    label: 'Time of day',
    min: 0,
    max: 2,
    step: 1,
    default: 0,
    group: 'world',
    integer: true,
    hint: 'Lighting only — it does not change the layout.',
    choices: [
      { value: 0, label: 'Day' },
      { value: 1, label: 'Dusk' },
      { value: 2, label: 'Night' },
    ],
  },
  {
    id: 'density',
    label: 'Building density',
    min: 0.1,
    max: 0.5,
    step: 0.02,
    default: 0.34,
    group: 'buildings',
    integer: false,
    hint: 'Building attempts per cell.',
  },
  {
    id: 'height',
    label: 'Building height',
    min: 3,
    max: 12,
    step: 1,
    default: 8,
    group: 'buildings',
    integer: true,
    hint: 'How far buildings may rise above the hill.',
  },
  {
    id: 'towers',
    label: 'Towers',
    min: 0,
    max: 0.5,
    step: 0.05,
    default: 0.15,
    group: 'buildings',
    integer: false,
    hint: 'Chance that a small building shoots up.',
  },
  {
    id: 'alleys',
    label: 'Alleys',
    min: 0,
    max: 6,
    step: 1,
    default: 3,
    group: 'buildings',
    integer: true,
    hint: 'Number of alleys carved through the city.',
  },
  {
    id: 'ladders',
    label: 'Extra ladders',
    min: 0,
    max: 20,
    step: 1,
    default: 6,
    group: 'buildings',
    integer: true,
    hint: 'Decorative ladders beyond the ones that guarantee reachability.',
  },
  {
    id: 'windows',
    label: 'Windows',
    min: 0.1,
    max: 0.8,
    // Step 0.02 rather than the reference's 0.05 so that the default rate of
    // 0.42 is a value the slider can actually sit on.
    step: 0.02,
    default: 0.42,
    group: 'buildings',
    integer: false,
    hint: 'How often a wall gets a window.',
  },
  {
    id: 'arches',
    label: 'Arches',
    min: 0,
    max: 2,
    step: 0.1,
    default: 1,
    group: 'pieces',
    integer: false,
  },
  {
    id: 'domes',
    label: 'Domes',
    min: 0,
    max: 2,
    step: 0.1,
    default: 1,
    group: 'pieces',
    integer: false,
  },
  {
    id: 'railings',
    label: 'Railings',
    min: 0,
    max: 2,
    step: 0.1,
    default: 1,
    group: 'pieces',
    integer: false,
  },
  {
    id: 'scaffolds',
    label: 'Scaffolds',
    min: 0,
    max: 2,
    step: 0.1,
    default: 1,
    group: 'pieces',
    integer: false,
  },
  {
    id: 'stairs',
    label: 'Stairs',
    min: 0,
    max: 2,
    step: 0.1,
    default: 1,
    group: 'pieces',
    integer: false,
  },
  {
    id: 'doors',
    label: 'Doors',
    min: 0,
    max: 2,
    step: 0.1,
    default: 1,
    group: 'pieces',
    integer: false,
  },
  {
    id: 'plants',
    label: 'Plants & trees',
    min: 0,
    max: 2,
    step: 0.1,
    default: 1,
    group: 'pieces',
    integer: false,
  },
  {
    id: 'lanterns',
    label: 'Lanterns',
    min: 0,
    max: 2,
    step: 0.1,
    default: 1,
    group: 'pieces',
    integer: false,
  },
];

/** Group metadata used to lay the knob panel out. */
export const PLACE_PARAM_GROUPS: readonly { id: PlaceParamGroup; label: string }[] = [
  { id: 'world', label: 'World' },
  { id: 'buildings', label: 'Buildings' },
  { id: 'pieces', label: 'Pieces' },
];

/** The peak position, in 0..1 layout coordinates. Negative means "automatic". */
export interface PlacePeak {
  x: number;
  y: number;
}

export interface PlaceParams extends Record<PlaceParamId, number> {
  /** The painted layout. An empty string means "all AUTO". */
  layout: string;
  /** Hill peak in 0..1 layout coordinates; negative on either axis means automatic. */
  peak: PlacePeak;
}

/** The reference project's defaults. `layout` is the "all AUTO" shorthand. */
export const DEFAULT_PLACE_PARAMS: PlaceParams = {
  size: 46,
  steepness: 0.5,
  density: 0.34,
  height: 8,
  towers: 0.15,
  alleys: 3,
  ladders: 6,
  windows: 0.42,
  arches: 1,
  domes: 1,
  railings: 1,
  scaffolds: 1,
  stairs: 1,
  doors: 1,
  plants: 1,
  lanterns: 1,
  time: 0,
  layout: '',
  peak: { x: -1, y: -1 },
};

// ---------------------------------------------------------------------------
// Normalisation
// ---------------------------------------------------------------------------

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Clamps a knob into its range and snaps it onto the knob's step grid. */
export function clampPlaceParam(def: PlaceParamDef, value: unknown): number {
  const n = finiteNumber(value);
  if (n === null) return def.default;
  const clamped = Math.min(def.max, Math.max(def.min, n));
  const steps = Math.round((clamped - def.min) / def.step);
  let snapped = def.min + steps * def.step;
  if (!Number.isFinite(snapped)) snapped = def.default;
  snapped = Math.min(def.max, Math.max(def.min, snapped));
  if (def.integer) snapped = Math.round(snapped);
  // Snapshots keep the value free of binary-float dust such as 0.30000000000000004.
  return Number(snapped.toFixed(6));
}

function sanitizeLayoutChar(char: string): string {
  if (char === PEAK_CHAR) return PEAK_CHAR;
  return ZONE_BY_CHAR.has(char) ? char : '.';
}

/** A layout of LAYOUT_CELL_COUNT AUTO cells — the canonical "nothing painted". */
export function emptyLayout(): string {
  return '.'.repeat(LAYOUT_CELL_COUNT);
}

/**
 * Normalises a layout string to exactly LAYOUT_CELL_COUNT characters.
 * Unknown characters become AUTO and short strings are padded with AUTO.
 */
export function parseLayout(str: unknown): string {
  const src = typeof str === 'string' ? str : '';
  let out = '';
  for (let i = 0; i < LAYOUT_CELL_COUNT; i++) {
    out += sanitizeLayoutChar(src.charAt(i) || '.');
  }
  return out;
}

/** The painted layout as a row-major grid of zone kinds. */
export function layoutToZones(str: unknown): Zone[][] {
  const flat = parseLayout(str);
  const rows: Zone[][] = [];
  for (let y = 0; y < LAYOUT_N; y++) {
    const row: Zone[] = [];
    for (let x = 0; x < LAYOUT_N; x++) {
      row.push(zoneFromChar(flat.charAt(y * LAYOUT_N + x)));
    }
    rows.push(row);
  }
  return rows;
}

/**
 * Writes one cell of the layout. Out-of-bounds writes are ignored.
 * Painting the peak marker clears any other peak marker, because a city has
 * one hill.
 */
export function setZone(layout: string, x: number, y: number, zone: string): string {
  if (!Number.isInteger(x) || !Number.isInteger(y)) return layout;
  if (x < 0 || y < 0 || x >= LAYOUT_N || y >= LAYOUT_N) return layout;

  const char =
    zone === PEAK_CHAR ? PEAK_CHAR : ZONE_BY_CHAR.has(zone) ? zone : '.';
  let base = parseLayout(layout);
  if (char === PEAK_CHAR) base = base.replace(/\^/g, '.');

  const i = y * LAYOUT_N + x;
  if (base.charAt(i) === char) return base;
  return base.slice(0, i) + char + base.slice(i + 1);
}

/**
 * The peak painted into the layout, in 0..1 layout coordinates, or null when
 * the layout holds no peak marker.
 */
export function peakFromLayout(layout: unknown): PlacePeak | null {
  const flat = parseLayout(layout);
  const i = flat.indexOf(PEAK_CHAR);
  if (i < 0) return null;
  const x = i % LAYOUT_N;
  const y = Math.floor(i / LAYOUT_N);
  return { x: (x + 0.5) / LAYOUT_N, y: (y + 0.5) / LAYOUT_N };
}

/** The grid cell a 0..1 peak coordinate falls in, or null for an automatic peak. */
export function peakToCell(peak: PlacePeak | null | undefined): { x: number; y: number } | null {
  if (!peak) return null;
  if (!Number.isFinite(peak.x) || !Number.isFinite(peak.y)) return null;
  if (peak.x < 0 || peak.y < 0) return null;
  const x = Math.min(LAYOUT_N - 1, Math.max(0, Math.floor(peak.x * LAYOUT_N)));
  const y = Math.min(LAYOUT_N - 1, Math.max(0, Math.floor(peak.y * LAYOUT_N)));
  return { x, y };
}

function resolvePeak(rawPeak: unknown, layout: string): PlacePeak {
  let explicit: PlacePeak | null = null;
  if (rawPeak && typeof rawPeak === 'object') {
    const p = rawPeak as { x?: unknown; y?: unknown };
    const x = finiteNumber(p.x);
    const y = finiteNumber(p.y);
    if (x !== null && y !== null) explicit = { x, y };
  }
  // An explicit peak wins; a negative axis means "automatic", in which case the
  // peak painted into the layout (if any) takes over.
  if (explicit && explicit.x >= 0 && explicit.y >= 0) {
    return {
      x: Math.min(1, Math.max(0, explicit.x)),
      y: Math.min(1, Math.max(0, explicit.y)),
    };
  }
  return peakFromLayout(layout) ?? { x: -1, y: -1 };
}

/**
 * Fills in missing keys, clamps every knob into range and repairs the layout
 * and peak. Total: it never throws and never returns NaN.
 */
export function normalizePlaceParams(raw: unknown): PlaceParams {
  try {
    const src =
      raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : ({} as Record<string, unknown>);
    const out: PlaceParams = {
      ...DEFAULT_PLACE_PARAMS,
      peak: { x: -1, y: -1 },
    };
    for (const def of PLACE_PARAM_DEFS) {
      out[def.id] = clampPlaceParam(def, src[def.id]);
    }
    // An empty layout string is the "all AUTO" shorthand and is kept as-is so
    // that the defaults round-trip; anything else becomes canonical.
    const rawLayout = src.layout;
    out.layout = typeof rawLayout === 'string' && rawLayout.length > 0 ? parseLayout(rawLayout) : '';
    out.peak = resolvePeak(src.peak, out.layout);
    return out;
  } catch {
    return { ...DEFAULT_PLACE_PARAMS, peak: { x: -1, y: -1 } };
  }
}

// ---------------------------------------------------------------------------
// Randomness: two channels
// ---------------------------------------------------------------------------

function toInt(value: number): number {
  return Number.isFinite(value) ? Math.trunc(value) | 0 : 0;
}

/** A 32-bit avalanche mixer. Cheap, stable and free of platform float quirks. */
function mix32(value: number): number {
  let h = value | 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return h >>> 0;
}

/**
 * The decoration channel: a position hash, NOT an RNG.
 *
 * `hash01(x, y, z, salt)` is a pure function of the four inputs, so it is
 * order-independent: it does not care how many random numbers were drawn
 * before it, and adding or removing a draw elsewhere never moves the result.
 * That is what keeps seeds and share codes stable across refactors.
 *
 * The salt separates independent decisions made at the same position (a window
 * and a door on one wall, say). Mix a world seed in with `hashSeed` or use
 * `decorHash`.
 */
export function hash01(x: number, y: number, z: number, salt: number): number {
  let h = 0x811c9dc5;
  h = mix32(h ^ mix32(toInt(x)));
  h = mix32(h ^ mix32(toInt(y)));
  h = mix32(h ^ mix32(toInt(z)));
  h = mix32(h ^ mix32(toInt(salt)));
  // 24 bits of entropy scaled into [0, 1).
  return (h >>> 8) / 0x1000000;
}

/** Mixes a world seed into a well-distributed 32-bit salt. */
export function hashSeed(seed: number): number {
  return mix32(toInt(seed));
}

/**
 * The decoration channel with the world seed folded in.
 * `subSalt` separates independent decisions made at the same position.
 */
export function decorHash(seed: number, x: number, y: number, z: number, subSalt = 0): number {
  const salt = (hashSeed(seed) ^ mix32(toInt(subSalt))) >>> 0;
  return hash01(x, y, z, salt);
}

/**
 * The structural channel: an ordered seeded stream.
 *
 * Use it for the decisions that define the world's shape. Because the stream is
 * ordered, the number of draws matters — inserting a draw changes everything
 * downstream. Keep structural decisions in a fixed order and never mix
 * decoration in here.
 */
export function makeStructuralRng(seed: number): SeededRNG {
  return new SeededRNG(Number.isFinite(seed) ? Math.trunc(seed) : 0);
}

// ---------------------------------------------------------------------------
// Share codes
// ---------------------------------------------------------------------------

export const SHARE_CODE_PREFIX = 'CLAY1-';
export const SHARE_CODE_VERSION = 1;

/**
 * The share code is `CLAY1-` plus base64url of a compact JSON payload.
 *
 * The payload is `{ v, s, p, l, k }`: version, seed, the numeric knobs in
 * PLACE_PARAM_DEFS order, the run-length encoded layout, and the peak. The
 * layout is run-length encoded because a painted map is mostly runs of the
 * same character, which keeps the code short enough to paste into chat.
 *
 * The code is canonical: `decodePlaceParams(encodePlaceParams(seed, params))`
 * returns the normalised form of `params`.
 */
export function encodePlaceParams(seed: number, params: PlaceParams): string {
  const p = normalizePlaceParams(params);
  const payload = {
    v: SHARE_CODE_VERSION,
    s: Math.trunc(Number.isFinite(seed) ? seed : 0),
    p: PLACE_PARAM_DEFS.map((def) => p[def.id]),
    l: rleEncode(p.layout),
    k: [p.peak.x, p.peak.y],
  };
  const json = JSON.stringify(payload);
  return SHARE_CODE_PREFIX + base64UrlEncode(utf8Encode(json));
}

/**
 * Decodes a share code. Returns null for anything that is not a code this
 * version can read — it never throws and never logs.
 */
export function decodePlaceParams(code: unknown): { seed: number; params: PlaceParams } | null {
  if (typeof code !== 'string') return null;
  const trimmed = code.trim();
  if (!trimmed.startsWith(SHARE_CODE_PREFIX)) return null;
  try {
    const json = utf8Decode(base64UrlDecode(trimmed.slice(SHARE_CODE_PREFIX.length)));
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    if (obj.v !== SHARE_CODE_VERSION) return null;

    const numbers = Array.isArray(obj.p) ? (obj.p as unknown[]) : [];
    const raw: Record<string, unknown> = {};
    PLACE_PARAM_DEFS.forEach((def, i) => {
      raw[def.id] = numbers[i];
    });
    raw.layout = rleDecode(typeof obj.l === 'string' ? obj.l : '');
    const k = Array.isArray(obj.k) ? (obj.k as unknown[]) : [];
    raw.peak = {
      x: finiteNumber(k[0]) ?? -1,
      y: finiteNumber(k[1]) ?? -1,
    };

    const seed = finiteNumber(obj.s) ?? 0;
    return { seed: Math.trunc(seed), params: normalizePlaceParams(raw) };
  } catch {
    return null;
  }
}

function rleEncode(text: string): string {
  if (!text) return '';
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text.charAt(i);
    let run = 1;
    while (i + run < text.length && text.charAt(i + run) === ch) run++;
    out += `${run}${ch}`;
    i += run;
  }
  return out;
}

function rleDecode(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    let digits = '';
    while (i < text.length && text.charAt(i) >= '0' && text.charAt(i) <= '9') {
      digits += text.charAt(i);
      i++;
    }
    if (digits.length === 0 || i >= text.length) return '';
    const ch = text.charAt(i);
    i++;
    const run = parseInt(digits, 10);
    if (!Number.isFinite(run) || run < 0 || run > 100000) return '';
    out += ch.repeat(run);
  }
  return out;
}

function utf8Encode(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function utf8Decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(text: string): Uint8Array {
  let b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
