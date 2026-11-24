import { clamp, lerp, wrapAngle } from '../core/math.ts';
import type { Vec2, Vec3, VehicleDefinition, VehicleState } from '../core/types.ts';
import type { WorldState } from '../core/world.ts';
import { getSupportYAt, moveAndCollideXZ } from './physics.ts';
import harbourLoopTrack from '../../data/tracks/harbour_loop.json';
import oldTownTrack from '../../data/tracks/old_town.json';

// ---------------------------------------------------------------------------
// Track spline
// ---------------------------------------------------------------------------

/** Distance between resampled spline nodes, in metres. */
export const TRACK_STEP = 1;

const CURVATURE_WINDOW = 9;
const CURVATURE_TANGENT_SPAN = 2;
const BANK_WINDOW = 12;
const BANK_GAIN = 2.2;
const BANK_MAX = 0.1;

/** How far (in samples) either side of the hint we look for the nearest node. */
const NEAREST_HINT_WINDOW = 30;
/** Vertical distances are weighted so a car on a bridge does not snap to the road below. */
const NEAREST_Y_WEIGHT = 2;

/** Raw track description, as authored in `data/tracks/*.json`. */
export interface TrackDefinition {
  id: string;
  name: string;
  blurb: string;
  /** Full road width in metres (the racing line uses half of it). */
  width: number;
  /** Z coordinate of the water line, used for the harbour sector description. */
  sea_z?: number;
  /** Place this track is authored for. */
  place?: string;
  /** Control points as [x, y, z] triples. The loop closes back to the first point. */
  points: number[][];
  /** Jump ramps as [control point index, fraction along that stretch]. */
  kickers?: number[][];
}

export interface TrackKicker {
  /** Index of the resampled node the ramp sits on. */
  index: number;
  /** Arc length of the ramp along the track. */
  s: number;
  position: Vec3;
}

/** Every authored track, keyed by the place it is designed for. */
export const TRACK_DEFINITIONS: TrackDefinition[] = [
  harbourLoopTrack as unknown as TrackDefinition,
  oldTownTrack as unknown as TrackDefinition,
];

/** Finds the authored track for a place, if there is one. */
export function findTrackDefinition(placeId: string): TrackDefinition | undefined {
  return TRACK_DEFINITIONS.find((t) => t.place === placeId);
}

/** Samples a rounded rectangle into evenly spaced control points. */
function roundedRectControls(
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  r: number,
  count: number,
): number[][] {
  const dense: { x: number; z: number }[] = [];
  const push = (x: number, z: number) => dense.push({ x, z });
  for (let x = x0 + r; x <= x1 - r; x += 1) push(x, z1);
  for (let a = 90; a >= 0; a -= 3) {
    const rad = (a * Math.PI) / 180;
    push(x1 - r + Math.cos(rad) * r, z1 - r + Math.sin(rad) * r);
  }
  for (let z = z1 - r; z >= z0 + r; z -= 1) push(x1, z);
  for (let a = 0; a >= -90; a -= 3) {
    const rad = (a * Math.PI) / 180;
    push(x1 - r + Math.cos(rad) * r, z0 + r + Math.sin(rad) * r);
  }
  for (let x = x1 - r; x >= x0 + r; x -= 1) push(x, z0);
  for (let a = -90; a >= -180; a -= 3) {
    const rad = (a * Math.PI) / 180;
    push(x0 + r + Math.cos(rad) * r, z0 + r + Math.sin(rad) * r);
  }
  for (let z = z0 + r; z <= z1 - r; z += 1) push(x0, z);
  for (let a = 180; a >= 90; a -= 3) {
    const rad = (a * Math.PI) / 180;
    push(x0 + r + Math.cos(rad) * r, z1 - r + Math.sin(rad) * r);
  }

  const cum: number[] = [0];
  for (let i = 1; i <= dense.length; i++) {
    const a = dense[i - 1];
    const b = dense[i % dense.length];
    cum.push(cum[i - 1] + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const total = cum[dense.length];
  const out: number[][] = [];
  let cursor = 0;
  for (let k = 0; k < count; k++) {
    const target = (k * total) / count;
    while (cursor < dense.length - 1 && cum[cursor + 1] < target) cursor++;
    const segLen = cum[cursor + 1] - cum[cursor];
    const u = segLen > 1e-8 ? (target - cum[cursor]) / segLen : 0;
    const a = dense[cursor];
    const b = dense[(cursor + 1) % dense.length];
    out.push([a.x + (b.x - a.x) * u, 0, a.z + (b.z - a.z) * u]);
  }
  return out;
}

/**
 * Fallback circuit for places without an authored track: the place's own path
 * when it forms a loop, otherwise a rounded rectangle around the town.
 */
export function fallbackTrackDefinition(
  world: WorldState,
  placeId: string,
  path: Vec2[],
): TrackDefinition {
  const closed =
    path.length >= 4 &&
    Math.hypot(path[0].x - path[path.length - 1].x, path[0].y - path[path.length - 1].y) < 2;
  if (closed) {
    const pts = path
      .slice(0, -1)
      .map((p) => [p.x + 0.5, 0, p.y + 0.5]);
    if (pts.length >= 3) {
      return {
        id: `${placeId}_loop`,
        name: `${placeId.replace(/_/g, ' ')} Loop`,
        blurb: 'Street circuit carved from the local road network.',
        width: 10,
        place: placeId,
        points: pts,
      };
    }
  }

  const cx = world.grid.width * 0.5;
  const cz = world.grid.depth * 0.5;
  // The circuit always runs outside the town footprint so it never has to climb
  // the terraces or squeeze between buildings.
  const w = Math.max(world.grid.width + 44, 100);
  const d = Math.max(world.grid.depth + 44, 100);
  const r = 30;
  return {
    id: `${placeId}_circuit`,
    name: `${placeId.replace(/_/g, ' ')} Circuit`,
    blurb: 'Temporary circuit laid around the old town.',
    width: 10,
    place: placeId,
    points: roundedRectControls(cx - w * 0.5, cx + w * 0.5, cz - d * 0.5, cz + d * 0.5, r, 16),
  };
}

/** A track after the spline has been built, resampled and analysed. */
export interface TrackSpline {
  id: string;
  name: string;
  blurb: string;
  width: number;
  halfWidth: number;
  seaZ: number;
  /** Total lap length in metres. */
  length: number;
  /** Evenly spaced nodes, one every `step` metres. */
  points: Vec3[];
  /** Cumulative arc length of every node (dists[0] === 0). */
  dists: number[];
  /** Unit tangent of every node. */
  fwd: Vec3[];
  /** Unit right vector (world up x tangent) of every node. */
  right: Vec3[];
  /** Signed curvature in rad/m. Positive means a left-hand bend. */
  curvature: number[];
  /** Road bank angle in radians, derived from the curvature. */
  bank: number[];
  /**
   * Half of the free space either side of the centre line at every node.
   * Filled in by `measureRoadWidths` once the world is known, so the AI can
   * keep to the middle of narrow streets.
   */
  roadHalfWidth: number[];
  /** Metres between two neighbouring nodes. */
  step: number;
  kickers: TrackKicker[];
}

function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
}

function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
}

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v.x, v.y, v.z);
  if (l < 1e-8) return { x: 0, y: 0, z: 1 };
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

/**
 * Barry-Goldman evaluation of a non-uniform (centripetal) Catmull-Rom span.
 * The knot spacing uses sqrt(distance), which keeps the curve free of cusps and
 * overshoot even when the control points are unevenly spaced.
 */
function catmullRom(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t0: number, t1: number, t2: number, t3: number, t: number): Vec3 {
  const a1 = lerp3(p0, p1, (t - t0) / (t1 - t0));
  const a2 = lerp3(p1, p2, (t - t1) / (t2 - t1));
  const a3 = lerp3(p2, p3, (t - t2) / (t3 - t2));
  const b1 = lerp3(a1, a2, (t - t0) / (t2 - t0));
  const b2 = lerp3(a2, a3, (t - t1) / (t3 - t1));
  return lerp3(b1, b2, (t - t1) / (t2 - t1));
}

/**
 * Builds the dense centripetal Catmull-Rom polyline for a closed set of control points.
 */
function densify(control: Vec3[]): Vec3[] {
  const n = control.length;
  const ext: Vec3[] = [];
  for (let i = 0; i < n + 3; i++) ext.push(control[i % n]);

  const knots: number[] = [0];
  for (let i = 0; i < ext.length - 1; i++) {
    const d = Math.max(dist3(ext[i], ext[i + 1]), 1e-4);
    knots.push(knots[i] + Math.sqrt(d));
  }

  const dense: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const segLen = dist3(control[i], control[(i + 1) % n]);
    const steps = Math.max(8, Math.ceil(segLen * 4));
    const t1 = knots[i + 1];
    const t2 = knots[i + 2];
    for (let s = 0; s < steps; s++) {
      const u = s / steps;
      const t = t1 + (t2 - t1) * u;
      dense.push(
        catmullRom(
          ext[i],
          ext[i + 1],
          ext[i + 2],
          ext[i + 3],
          knots[i],
          knots[i + 1],
          knots[i + 2],
          knots[i + 3],
          t,
        ),
      );
    }
  }
  return dense;
}

/** Resamples a polyline to an even arc-length spacing. */
function resample(dense: Vec3[], step: number): { points: Vec3[]; step: number } {
  const cum: number[] = [0];
  for (let i = 1; i < dense.length; i++) cum.push(cum[i - 1] + dist3(dense[i - 1], dense[i]));
  const total = cum[cum.length - 1];
  const count = Math.max(16, Math.round(total / step));
  const actual = total / count;

  const points: Vec3[] = [];
  let cursor = 0;
  for (let k = 0; k < count; k++) {
    const target = k * actual;
    while (cursor < cum.length - 2 && cum[cursor + 1] < target) cursor++;
    const segLen = cum[cursor + 1] - cum[cursor];
    const u = segLen > 1e-8 ? (target - cum[cursor]) / segLen : 0;
    points.push(lerp3(dense[cursor], dense[cursor + 1], clamp(u, 0, 1)));
  }
  return { points, step: actual };
}

function crossY(a: Vec3, b: Vec3): number {
  return a.z * b.x - a.x * b.z;
}

/**
 * Builds the full track spline: dense spline, even arc-length resampling,
 * frames, signed curvature and banking.
 *
 * `groundY` optionally lifts the control points onto the terrain so the
 * racing line and the objective marker sit on the road instead of in the air.
 */
export function buildTrackSpline(
  def: TrackDefinition,
  groundY?: (x: number, z: number) => number,
): TrackSpline {
  const control: Vec3[] = def.points.map((p) => ({
    x: Number(p[0]) || 0,
    y: Number(p[1]) || 0,
    z: Number(p[2]) || 0,
  }));
  if (groundY) {
    for (const c of control) c.y = groundY(c.x, c.z);
  }
  if (control.length < 3) {
    throw new Error(`track "${def.id}" needs at least three control points`);
  }

  const dense = densify(control);
  const { points, step } = resample(dense, TRACK_STEP);
  const n = points.length;

  const dists: number[] = new Array(n);
  for (let k = 0; k < n; k++) dists[k] = k * step;
  const length = n * step;

  const fwd: Vec3[] = new Array(n);
  const right: Vec3[] = new Array(n);
  for (let k = 0; k < n; k++) {
    const a = points[(k - 1 + n) % n];
    const b = points[(k + 1) % n];
    const f = normalize({ x: b.x - a.x, y: b.y - a.y, z: b.z - a.z });
    fwd[k] = f;
    // right = worldUp x forward keeps the frame consistent with the engine yaw convention.
    right[k] = normalize({ x: f.z, y: 0, z: -f.x });
  }

  const curvature: number[] = new Array(n);
  const half = Math.floor(CURVATURE_WINDOW / 2);
  for (let k = 0; k < n; k++) {
    let turn = 0;
    for (let i = -half; i <= half; i++) {
      const a = fwd[(k + i + n * 2) % n];
      const b = fwd[(k + i + CURVATURE_TANGENT_SPAN + n * 2) % n];
      turn += -crossY(a, b) / (2 * step);
    }
    curvature[k] = turn / CURVATURE_WINDOW;
  }

  const bank: number[] = new Array(n);
  for (let k = 0; k < n; k++) {
    let sum = 0;
    for (let i = -BANK_WINDOW; i <= BANK_WINDOW; i++) {
      sum += clamp(curvature[(k + i + n * 2) % n] * BANK_GAIN, -BANK_MAX, BANK_MAX);
    }
    bank[k] = sum / (BANK_WINDOW * 2 + 1);
  }

  const track: TrackSpline = {
    id: def.id,
    name: def.name,
    blurb: def.blurb,
    width: def.width,
    halfWidth: def.width * 0.5,
    seaZ: def.sea_z ?? Number.NEGATIVE_INFINITY,
    length,
    points,
    dists,
    fwd,
    right,
    curvature,
    bank,
    roadHalfWidth: new Array(n).fill(def.width * 0.5),
    step,
    kickers: [],
  };

  for (const kicker of def.kickers ?? []) {
    const idx = Math.floor(kicker[0]);
    const t = clamp(Number(kicker[1]) || 0, 0, 1);
    if (idx < 0 || idx >= control.length) continue;
    const rough = lerp3(control[idx], control[(idx + 1) % control.length], t);
    let best = 0;
    let bestD = Infinity;
    for (let k = 0; k < n; k++) {
      const d = dist3(points[k], rough);
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    track.kickers.push({ index: best, s: dists[best], position: { ...points[best] } });
  }

  return track;
}

/** Wraps an arc length into [0, length). */
export function wrapS(track: TrackSpline, s: number): number {
  let v = s % track.length;
  if (v < 0) v += track.length;
  return v;
}

/** Interpolated node at an arbitrary arc length. */
export function trackPointAt(track: TrackSpline, s: number): Vec3 {
  const f = wrapS(track, s) / track.step;
  const i = Math.floor(f) % track.points.length;
  const j = (i + 1) % track.points.length;
  return lerp3(track.points[i], track.points[j], f - Math.floor(f));
}

/** Interpolated frame at an arbitrary arc length. */
export function trackFrameAt(track: TrackSpline, s: number): {
  position: Vec3;
  fwd: Vec3;
  right: Vec3;
  curvature: number;
  bank: number;
} {
  const f = wrapS(track, s) / track.step;
  const i = Math.floor(f) % track.points.length;
  const j = (i + 1) % track.points.length;
  const u = f - Math.floor(f);
  const curvature = lerp(track.curvature[i], track.curvature[j], u);
  const bank = lerp(track.bank[i], track.bank[j], u);
  return {
    position: lerp3(track.points[i], track.points[j], u),
    fwd: normalize(lerp3(track.fwd[i], track.fwd[j], u)),
    right: normalize(lerp3(track.right[i], track.right[j], u)),
    curvature,
    bank,
  };
}

/** Signed curvature (rad/m) at an arc length. Positive means a left-hand bend. */
export function curvatureAt(track: TrackSpline, s: number): number {
  const f = wrapS(track, s) / track.step;
  const i = Math.floor(f) % track.curvature.length;
  const j = (i + 1) % track.curvature.length;
  return lerp(track.curvature[i], track.curvature[j], f - Math.floor(f));
}

/** Bank angle (rad) at an arc length. */
export function bankAt(track: TrackSpline, s: number): number {
  const f = wrapS(track, s) / track.step;
  const i = Math.floor(f) % track.bank.length;
  const j = (i + 1) % track.bank.length;
  return lerp(track.bank[i], track.bank[j], f - Math.floor(f));
}

/**
 * Finds the spline node closest to a world position.
 * The search is windowed around `hint` so a car that drives over a crossing
 * street cannot snap to a far away part of the loop.
 */
export function nearestTrackSample(
  track: TrackSpline,
  pos: Vec3,
  hint: number,
): { index: number; s: number; distance: number } {
  const n = track.points.length;
  let best = 0;
  let bestD = Infinity;
  const scan = (from: number, to: number) => {
    for (let k = from; k <= to; k++) {
      const i = ((k % n) + n) % n;
      const p = track.points[i];
      const dx = pos.x - p.x;
      const dz = pos.z - p.z;
      const dy = (pos.y - p.y) * NEAREST_Y_WEIGHT;
      const d2 = dx * dx + dz * dz + dy * dy;
      if (d2 < bestD) {
        bestD = d2;
        best = i;
      }
    }
  };

  scan(hint - NEAREST_HINT_WINDOW, hint + NEAREST_HINT_WINDOW);
  // A stale hint (respawn, teleport) would silently corrupt the lap count, so
  // fall back to a full scan whenever the windowed match is implausible.
  if (bestD > 64) {
    bestD = Infinity;
    scan(0, n - 1);
  }
  return { index: best, s: track.dists[best], distance: Math.sqrt(bestD) };
}

/** True when a solid tile blocks the column at this world position. */
function columnBlocked(world: WorldState, x: number, z: number): boolean {
  const gx = Math.floor(x);
  const gz = Math.floor(z);
  for (let y = 0; y <= 3; y++) {
    const t = world.grid.tiles.get(`${gx},${y},${gz}`);
    if (!t) continue;
    const def = world.registry.getTile(t.tileId);
    if (!def) continue;
    if (def.collision === 'solid' || def.collision === 'low_wall' || def.collision === 'arch') {
      return true;
    }
  }
  return false;
}

/**
 * Measures how much room the road actually has either side of the centre line.
 * Narrow stretches (the old town streets) then keep the AI near the middle.
 */
export function measureRoadWidths(world: WorldState, track: TrackSpline): void {
  const n = track.points.length;
  const limit = track.halfWidth + 2;
  for (let k = 0; k < n; k++) {
    const p = track.points[k];
    const r = track.right[k];
    let left = track.halfWidth;
    let right = track.halfWidth;
    for (let d = 1; d <= limit; d += 1) {
      if (right >= track.halfWidth && columnBlocked(world, p.x + r.x * d, p.z + r.z * d)) {
        right = d - 1;
      }
      if (left >= track.halfWidth && columnBlocked(world, p.x - r.x * d, p.z - r.z * d)) {
        left = d - 1;
      }
      if (right < track.halfWidth && left < track.halfWidth) break;
    }
    track.roadHalfWidth[k] = Math.max(1.5, Math.min(left, right));
  }
}

// ---------------------------------------------------------------------------
// Kart handling model
// ---------------------------------------------------------------------------

const GRIP_NORMAL = 0.85;
/** How fast (1/s) normal grip cancels sideways velocity. */
const GRIP_RATE = 9;
/** A drifting car keeps its slide alive far longer before grip washes it off. */
const DRIFT_GRIP_RATE = 2.2;
const DRIFT_SPEED = 7;
/** Drifting gives the car extra rotation authority, which is how it turns tightly. */
const DRIFT_YAW_GAIN = 1.3;
const DRIFT_TIER_1 = 1.0;
const DRIFT_TIER_2 = 2.2;
const DRIFT_BOOST_1 = 0.75;
const DRIFT_BOOST_2 = 1.3;

const STEER_RATE = 5;
const STEER_RATE_FLIP = 9;
const STEER_RESPONSE = 11;
const HIGH_SPEED_STEER = 0.5;
const STEER_RAMP_SPEED = 3.5;

const COAST = 3;
const BOOST_ACCEL = 14;
const OFFROAD_FACTOR = 0.55;
const REVERSE_MAX = 7;
const REVERSE_ACCEL = 9;
const BRAKE_DECEL = 20;
const DOWNFORCE = 0.012;
const DOWNFORCE_DIVISOR = 20;
const GRAVITY = 20;
const KICKER_LAUNCH = 9;
const FLIP_UP_THRESHOLD = 0.45;
const FLIP_RECOVER_TIME = 0.35;
const BOOST_FUEL_BURN = 28;
const BOOST_FUEL_REGEN = 12;

/** Normalised driving input for the kart model. */
export interface KartInput {
  /** 0..1 forward throttle. */
  throttle: number;
  /** 0..1 brake / reverse request. */
  brake: number;
  /** -1..1 steering. Negative steers the way the engine's yaw increases. */
  steer: number;
  /** Manual boost request (costs fuel). */
  boost: boolean;
  /** Drift key held. */
  drift: boolean;
}

/** Per-car state the vehicle record has no room for. */
export interface KartState {
  /** Rate limited steering value, -1..1. */
  steer: number;
  /** Current yaw rate in rad/s. */
  yawRate: number;
  /** Seconds the current drift has been held. */
  driftTime: number;
  /** Which drift boost tier has already been granted this drift. */
  driftTier: number;
  /** Seconds of free boost left from the drift escalation. */
  boostTimer: number;
  /** True while the car is sliding. */
  drifting: boolean;
  /** True while the car has no ground under it. */
  airborne: boolean;
  /** Nose-up angle in radians (visual attitude). */
  pitch: number;
  /** Roll angle in radians, positive means the right side dips. */
  roll: number;
  /** Vertical velocity, used by ramps and landings. */
  vy: number;
  /** Seconds spent upside down. */
  flipTimer: number;
  /** Signed distance travelled along the spline, in metres. */
  travel: number;
  /** Index of the last known nearest spline node. */
  hint: number;
  /** Arc length of the last known nearest spline node. */
  lastS: number;
  /** Current arc length along the spline. */
  s: number;
  /** Distance from the car to the spline, in metres. */
  roadDistance: number;
  /** Signed forward speed (m/s). */
  vf: number;
  /** Laps completed (0 while on the first lap). */
  lapsCompleted: number;
  /** Duration of every completed lap. */
  lapTimes: number[];
  /** Best lap of this race so far. */
  bestLap: number | null;
  /** Time of the last completed lap. */
  lastLapTime: number | null;
  /** Difference to the best lap for the last completed lap. */
  lastLapDelta: number | null;
  /** Set once the racer crosses the final line. */
  finished: boolean;
  /** Race time when the racer finished. */
  finishTime: number | null;
}

export function createKartState(startS = 0, startHint = 0): KartState {
  return {
    steer: 0,
    yawRate: 0,
    driftTime: 0,
    driftTier: 0,
    boostTimer: 0,
    drifting: false,
    airborne: false,
    pitch: 0,
    roll: 0,
    vy: 0,
    flipTimer: 0,
    travel: 0,
    hint: startHint,
    lastS: startS,
    s: startS,
    roadDistance: 0,
    vf: 0,
    lapsCompleted: 0,
    lapTimes: [],
    bestLap: null,
    lastLapTime: null,
    lastLapDelta: null,
    finished: false,
    finishTime: null,
  };
}

function moveToward(current: number, target: number, maxDelta: number): number {
  const d = target - current;
  if (Math.abs(d) <= maxDelta) return target;
  return current + Math.sign(d) * maxDelta;
}

/**
 * Advances the kart's progress along the spline.
 * Progress is a *signed* arc length: driving backwards reduces it, so a lap can
 * only be completed by driving the whole loop.
 */
export function updateKartProgress(
  state: KartState,
  track: TrackSpline,
  position: Vec3,
): { lapCompleted: boolean; lapIndex: number } {
  const near = nearestTrackSample(track, position, state.hint);
  let ds = near.s - state.lastS;
  // The loop closes, so the arc length jumps back to zero at the seam.
  if (ds > track.length * 0.5) ds -= track.length;
  else if (ds < -track.length * 0.5) ds += track.length;

  state.travel += ds;
  state.lastS = near.s;
  state.s = near.s;
  state.hint = near.index;
  state.roadDistance = near.distance;

  const lapsDone = Math.max(0, Math.floor(state.travel / track.length));
  const completed = lapsDone > state.lapsCompleted;
  if (completed) {
    state.lapsCompleted = lapsDone;
    return { lapCompleted: true, lapIndex: lapsDone };
  }
  return { lapCompleted: false, lapIndex: state.lapsCompleted };
}

/**
 * Steps the kart handling model for one simulation tick.
 */
export function stepKart(
  world: WorldState,
  vehicle: VehicleState,
  state: KartState,
  input: KartInput,
  track: TrackSpline,
  dt: number,
): void {
  const def: VehicleDefinition | undefined = world.registry.getVehicle(vehicle.vehicleDefId);
  if (!def || vehicle.health <= 0) return;

  const throttle = clamp(input.throttle, 0, 1);
  const brake = clamp(input.brake, 0, 1);

  // --- Steering: a rate limited filter, not a spring -----------------------
  const steerTarget = clamp(input.steer, -1, 1);
  const rate = Math.sign(steerTarget) !== Math.sign(state.steer) ? STEER_RATE_FLIP : STEER_RATE;
  state.steer = moveToward(state.steer, steerTarget, dt * rate);

  // --- Drift state ---------------------------------------------------------
  const preSpeed = state.vf;
  const wantsDrift = input.drift && Math.abs(state.steer) > 0.25 && Math.abs(preSpeed) > DRIFT_SPEED;
  state.drifting = wantsDrift;
  if (wantsDrift) {
    state.driftTime += dt;
    if (state.driftTier === 0 && state.driftTime >= DRIFT_TIER_1) {
      state.driftTier = 1;
      state.boostTimer = Math.max(state.boostTimer, DRIFT_BOOST_1);
    } else if (state.driftTier === 1 && state.driftTime >= DRIFT_TIER_2) {
      state.driftTier = 2;
      state.boostTimer = Math.max(state.boostTimer, DRIFT_BOOST_2);
    }
  } else {
    state.driftTime = 0;
    state.driftTier = 0;
  }
  if (state.boostTimer > 0) state.boostTimer = Math.max(0, state.boostTimer - dt);

  // --- Boost ---------------------------------------------------------------
  const manualBoost = input.boost && vehicle.boostFuel > 1 && throttle > 0.1 && state.boostTimer <= 0;
  const boosting = manualBoost || state.boostTimer > 0;
  vehicle.boosting = boosting;
  if (manualBoost) {
    vehicle.boostFuel = Math.max(0, vehicle.boostFuel - BOOST_FUEL_BURN * dt);
  } else if (!boosting) {
    vehicle.boostFuel = Math.min(100, vehicle.boostFuel + BOOST_FUEL_REGEN * dt);
  }

  // --- Yaw -----------------------------------------------------------------
  const maxSpeed = def.maxSpeed;
  const hi = clamp(Math.abs(preSpeed) / maxSpeed, 0, 1);
  const authority = lerp(1, HIGH_SPEED_STEER, hi);
  const ramp = clamp(Math.abs(preSpeed) / STEER_RAMP_SPEED, 0, 1);
  let yawTarget = -state.steer * def.turnSpeed * authority * ramp * Math.sign(preSpeed);
  if (state.drifting) yawTarget *= DRIFT_YAW_GAIN;
  if (state.airborne) yawTarget *= 0.6;
  state.yawRate = lerp(state.yawRate, yawTarget, 1 - Math.exp(-STEER_RESPONSE * dt));
  vehicle.yaw = wrapAngle(vehicle.yaw + state.yawRate * dt);
  vehicle.steering = state.steer;

  const fwdX = Math.sin(vehicle.yaw);
  const fwdZ = Math.cos(vehicle.yaw);
  const rightX = Math.cos(vehicle.yaw);
  const rightZ = -Math.sin(vehicle.yaw);

  // --- Longitudinal --------------------------------------------------------
  let vf = vehicle.velocity.x * fwdX + vehicle.velocity.z * fwdZ;
  const onRoad = state.roadDistance <= track.halfWidth + 0.8;
  const top = maxSpeed * (boosting ? def.boostMultiplier : 1) * (onRoad ? 1 : OFFROAD_FACTOR);

  let a = 0;
  if (throttle > 0.05) {
    a = def.acceleration * throttle * clamp((top - vf) / (top * 0.35), 0, 1);
  } else if (brake > 0.05) {
    if (vf > 0.05) a = -brake * BRAKE_DECEL * clamp(vf / 1.5, 0, 1);
    else a = -brake * REVERSE_ACCEL;
  } else {
    a = -Math.sign(vf) * Math.min(COAST, Math.abs(vf) / dt);
  }
  if (boosting) a += BOOST_ACCEL * clamp((top - vf) / 3, 0, 1);
  if (vf > top) a -= (vf - top) * 1.8;

  vf += a * dt;
  if (vf < -REVERSE_MAX) vf = -REVERSE_MAX;
  if (vf > top * 1.35) vf = top * 1.35;

  // --- Grip / drift --------------------------------------------------------
  const lateral = vehicle.velocity.x * rightX + vehicle.velocity.z * rightZ;
  const downforce = DOWNFORCE * vf * vf;
  const gripValue = state.drifting ? def.driftGrip : GRIP_NORMAL;
  const gripRate =
    (state.drifting ? DRIFT_GRIP_RATE : GRIP_RATE) *
    (gripValue / GRIP_NORMAL) *
    (1 + downforce / DOWNFORCE_DIVISOR);
  const newLateral = lateral * Math.exp(-gripRate * dt);

  vehicle.velocity.x = fwdX * vf + rightX * newLateral;
  vehicle.velocity.z = fwdZ * vf + rightZ * newLateral;
  state.vf = vf;
  vehicle.speed = vf;

  // --- Position ------------------------------------------------------------
  const radius = Math.max(def.dimensions.x, def.dimensions.z) * 0.36;
  const move = moveAndCollideXZ(
    world,
    vehicle.position,
    vehicle.velocity.x * dt,
    vehicle.velocity.z * dt,
    radius,
    def.dimensions.y,
    0.45,
  );
  if (move.hitWall) {
    // Hitting a wall scrubs speed and tips the car onto its side.
    vehicle.velocity.x *= 0.4;
    vehicle.velocity.z *= 0.4;
    state.vf *= 0.4;
    state.roll += (move.normalX * rightX + move.normalZ * rightZ) * 0.35;
  }

  // --- Ground / air --------------------------------------------------------
  const support = getSupportYAt(world, vehicle.position.x, vehicle.position.z, vehicle.position.y + 0.6);
  if (!state.airborne) {
    if (support < vehicle.position.y - 0.15) {
      state.airborne = true;
      state.vy = 0;
    } else {
      vehicle.position.y = support;
      state.vy = 0;
    }
  }
  if (state.airborne) {
    state.vy -= GRAVITY * dt;
    vehicle.position.y += state.vy * dt;
    if (vehicle.position.y <= support) {
      const impact = Math.abs(state.vy);
      vehicle.position.y = support;
      state.vy = 0;
      state.airborne = false;
      if (impact > 6) state.roll += (world.rng.next() - 0.5) * 0.25;
    }
  }

  // --- Attitude ------------------------------------------------------------
  const frame = trackFrameAt(track, state.s);
  const slope = Math.atan2(
    frame.fwd.y,
    Math.hypot(frame.fwd.x, frame.fwd.z),
  );
  const targetPitch = state.airborne ? 0 : slope;
  const targetRoll = state.airborne ? 0 : -frame.bank;
  if (state.airborne) {
    // In the air the car levels itself and the spin decays.
    state.pitch = lerp(state.pitch, 0, 1 - Math.exp(-1.5 * dt));
    state.roll = lerp(state.roll, 0, 1 - Math.exp(-1.5 * dt));
  } else {
    state.pitch = lerp(state.pitch, targetPitch, 1 - Math.exp(-8 * dt));
    state.roll = lerp(state.roll, targetRoll, 1 - Math.exp(-8 * dt));
  }

  const upY = Math.cos(state.pitch) * Math.cos(state.roll);
  if (upY < FLIP_UP_THRESHOLD) {
    state.flipTimer += dt;
    if (state.flipTimer > FLIP_RECOVER_TIME) {
      // Self righting: roll the car back over and give it a small hop.
      state.roll = 0;
      state.pitch = 0;
      state.vy = Math.max(state.vy, 2.2);
      state.airborne = true;
      state.flipTimer = 0;
    }
  } else {
    state.flipTimer = 0;
  }

  // --- Ramps ---------------------------------------------------------------
  for (const kicker of track.kickers) {
    const ds = wrapS(track, kicker.s - state.s);
    if (ds < 2.5 && state.roadDistance < track.halfWidth + 1.5 && !state.airborne) {
      state.airborne = true;
      state.vy = KICKER_LAUNCH;
    }
  }

  // Keep the driver actor glued to the car.
  if (vehicle.driverActorId) {
    const driver = world.actors.find((a) => a.id === vehicle.driverActorId);
    if (driver) {
      driver.position = { ...vehicle.position };
      driver.yaw = vehicle.yaw;
    }
  }
}

// ---------------------------------------------------------------------------
// AI opponents
// ---------------------------------------------------------------------------

/** Speed caps per difficulty level. */
const SPEED_CAP = [0.84, 0.93, 1.0];
/** Lateral wobble amplitude per difficulty level (metres). */
const WOBBLE = [1.3, 0.7, 0.15];
const AI_STEER_GAIN = 1.5;
const AI_REVERSE_TIME = 0.9;
const AI_RECOVER_TIME = 1.2;
const AI_STUCK_TIME = 0.7;
const AI_BEND_WINDOW = 34;
const AI_BEND_SAMPLE = 3;
/** Drift is only safe on roads at least this wide (half width). */
const AI_MIN_DRIFT_HALF_WIDTH = 5;

export interface KartAiState {
  /** 0 = slow, 2 = fast. */
  level: number;
  /** Phase offset of the wobble so the AI cars do not move in lockstep. */
  phase: number;
  /** Seconds the AI has been stuck against something. */
  stuckTimer: number;
  /** Remaining reverse time of the unstick manoeuvre. */
  reverseTimer: number;
  /** Remaining time spent recovering towards the middle of the road. */
  recoverTimer: number;
  /** Whether the AI currently wants to drift. */
  driftHold: boolean;
}

export function createKartAiState(level: number, phase: number): KartAiState {
  return {
    level: clamp(level, 0, SPEED_CAP.length - 1),
    phase,
    stuckTimer: 0,
    reverseTimer: 0,
    recoverTimer: 0,
    driftHold: false,
  };
}

/** Largest absolute curvature over the next stretch of the track. */
function bendAhead(track: TrackSpline, s: number, window: number): number {
  let bend = 0;
  for (let d = 0; d <= window; d += AI_BEND_SAMPLE) {
    const c = Math.abs(curvatureAt(track, s + d));
    if (c > bend) bend = c;
  }
  return bend;
}

/**
 * Produces the driving input for an AI racer.
 * The racing line leans towards the inside of the coming bend, damps on
 * S-bends and moves aside for slower traffic.
 */
export function stepKartAi(
  world: WorldState,
  vehicle: VehicleState,
  state: KartState,
  ai: KartAiState,
  track: TrackSpline,
  dt: number,
  time: number,
): KartInput {
  const def = world.registry.getVehicle(vehicle.vehicleDefId);
  if (!def) return { throttle: 0, brake: 0, steer: 0, boost: false, drift: false };

  const speed = Math.abs(state.vf);
  const s = state.s;
  const localWidth = track.roadHalfWidth[state.hint] ?? track.halfWidth;
  const bend = bendAhead(track, s, AI_BEND_WINDOW);
  const tight = bend > 1 / 26;
  const look = tight ? 3.5 + speed * 0.25 : 5 + speed * 0.45;

  // --- Racing line ---------------------------------------------------------
  const c1 = curvatureAt(track, s + look + 6);
  // Curvature is positive for a left bend, so the offset towards the inside of
  // the bend (to the left) flips the sign.
  let offset = -clamp(c1 * 28, -1, 1) * track.halfWidth * 0.45;

  // S-bend: if the corner further ahead turns the other way, stay near the middle.
  const c2 = curvatureAt(track, s + look + 6 + 20);
  if (Math.abs(c2) > 0.02 && Math.sign(c2) !== Math.sign(c1) && Math.abs(c1) > 0.01) {
    offset *= 0.2;
  }

  offset += Math.sin(time * 0.35 + ai.phase) * WOBBLE[ai.level];

  // --- Avoidance -----------------------------------------------------------
  const here = trackFrameAt(track, s);
  const limit = Math.max(0.5, Math.min(track.halfWidth - 1.2, localWidth - 1.6));
  let avoid = 0;
  for (const other of world.vehicles) {
    if (other.id === vehicle.id || other.health <= 0) continue;
    const dx = other.position.x - vehicle.position.x;
    const dz = other.position.z - vehicle.position.z;
    const ahead = dx * here.fwd.x + dz * here.fwd.z;
    if (ahead < 0.5 || ahead > 10) continue;
    const side = dx * here.right.x + dz * here.right.z;
    if (Math.abs(side - offset) > 1.7) continue;
    // Step aside, towards whichever side of the road still has room.
    avoid += side > 0 ? -2.3 : 2.3;
  }

  let lateral = clamp(offset + avoid, -limit, limit);

  if (ai.recoverTimer > 0) {
    ai.recoverTimer -= dt;
    lateral = 0;
  }

  // --- Target point --------------------------------------------------------
  const target = trackFrameAt(track, s + look);
  const tx = target.position.x + target.right.x * lateral;
  const tz = target.position.z + target.right.z * lateral;
  const desiredYaw = Math.atan2(tx - vehicle.position.x, tz - vehicle.position.z);
  const yawError = wrapAngle(desiredYaw - vehicle.yaw);
  let steer = clamp(-yawError * AI_STEER_GAIN, -1, 1);

  // --- Speed cap -----------------------------------------------------------
  const hi = clamp(speed / def.maxSpeed, 0, 1);
  let rate = def.turnSpeed * lerp(1, HIGH_SPEED_STEER, hi) * (state.drifting ? 0.8 : 1);
  let vmax = def.maxSpeed * SPEED_CAP[ai.level];
  let guard = 0;
  while (vmax * bend > rate * 0.78 && vmax > 6 && guard++ < 64) {
    vmax -= 0.5;
  }

  let throttle = speed < vmax ? 1 : 0;
  let brake = speed > vmax + 2 ? 1 : 0;

  // --- Drift decision ------------------------------------------------------
  const radius = bend > 1e-4 ? 1 / bend : Infinity;
  const tightEnough = radius >= 13 && radius <= 26;
  // A slide in a narrow street ends against a wall, so only wide roads drift.
  const wideEnough = localWidth >= AI_MIN_DRIFT_HALF_WIDTH;
  const fastEnough = speed > DRIFT_SPEED + 3;
  ai.driftHold =
    tightEnough &&
    wideEnough &&
    (ai.driftHold || fastEnough) &&
    Math.abs(steer) > 0.15;
  // The kart model decides whether the slide actually engages (it also needs
  // enough speed and lock), the AI only states the intent.
  const drift = ai.driftHold;

  // --- Boost ---------------------------------------------------------------
  const boost = bend < 0.02 && speed > vmax * 0.85 && vehicle.boostFuel > 25 && !drift;

  // --- Unstick -------------------------------------------------------------
  if (ai.reverseTimer > 0) {
    ai.reverseTimer -= dt;
    steer = -steer;
    throttle = 0;
    brake = 1;
  } else {
    if (throttle > 0 && speed < 1) {
      ai.stuckTimer += dt;
      if (ai.stuckTimer > AI_STUCK_TIME) {
        ai.reverseTimer = AI_REVERSE_TIME;
        ai.recoverTimer = AI_RECOVER_TIME;
        ai.stuckTimer = 0;
      }
    } else {
      ai.stuckTimer = 0;
    }
  }

  return { throttle, brake, steer, boost, drift };
}
