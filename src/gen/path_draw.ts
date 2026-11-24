import { dist3, lerp } from '../core/math.ts';
import type { Vec2, Vec3 } from '../core/types.ts';
import type { TrackDefinition } from '../sim/kart.ts';

// ---------------------------------------------------------------------------
// The path drawing engine
//
// A stroke on the ground becomes one polyline, and the pipeline is
// **resample, smooth, resample**:
//
//  1. the raw stroke is resampled onto a uniform grid, so the smoothing has a
//     fixed distance to work over however fast the pointer was moving;
//  2. that grid is smoothed with a moving average;
//  3. the smoothed grid is resampled again, so the points that come out are
//     one resample apart.
//
// The polyline is live: it follows the stroke while it is being drawn.
//
// A stroke may not cross itself (it is cut at the crossing) and it may not
// cross water (it is cut at the bank).
// ---------------------------------------------------------------------------

/** Metres between the points of the polyline, in the clay world. */
export const RESAMPLE_CLAY = 0.5;
/** Metres between the points of the polyline, in a true-scale world. */
export const RESAMPLE_TRUE = 1.0;
/** The shortest step a stroke may take: a jittery pointer must not make a hundred tiny steps. */
export const MIN_SEGMENT = 0.25;
/** The smoothing window, in samples of the resampled grid. */
export const SMOOTH_WINDOW = 5;
/** How near the ends must be to count as a closed loop. */
export const CLOSE_DIST = 3.0;

/** Why a stroke was cut short. */
export type PathCutReason = 'water' | 'self_cross';

/** A point on the ground, as the pointer or a gamepad produces it. */
export interface GroundPoint {
  x: number;
  z: number;
  /** Optional height, so a stroke can climb a hillside. */
  y?: number;
}

export interface PathDrawOptions {
  /** Metres between resampled points. */
  spacing: number;
  /** Samples in the moving average. */
  smoothingSamples: number;
  /** Called to test whether a point is in water; the stroke is cut there. */
  waterTest?: (x: number, z: number) => boolean;
  /** The shortest step a stroke may take, in metres. Defaults to `MIN_SEGMENT`. */
  minSegment?: number;
}

export interface PathDrawResult {
  /** The finished polyline, resampled and smoothed. */
  points: Vec3[];
  /** Where the stroke was cut, if it was. */
  cutAt?: { x: number; z: number };
  /** True if the stroke crossed itself or water and was cut. */
  wasCut: boolean;
  /** Why the stroke was cut, when it was. */
  reason?: PathCutReason;
}

/** The defaults the clay world draws with. */
export const PATH_DRAW_DEFAULTS = {
  spacing: RESAMPLE_CLAY,
  smoothingSamples: SMOOTH_WINDOW,
} as const;

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
}

/**
 * The raw path on a uniform grid: a point every `spacing` metres.
 *
 * The first and the last point of the source are kept, so a stroke still
 * starts and ends where it was drawn. Every gap between two points is exactly
 * `spacing` except the last one, which carries the remainder.
 */
export function resamplePolyline(src: Vec3[], spacing: number): Vec3[] {
  const out: Vec3[] = [];
  if (src.length === 0) return out;
  out.push({ ...src[0] });
  if (src.length === 1) return out;

  const step = spacing > 0 ? spacing : RESAMPLE_CLAY;
  // How far along the path each point is, so a target can be found in one go.
  const cum: number[] = new Array(src.length);
  cum[0] = 0;
  for (let i = 1; i < src.length; i++) cum[i] = cum[i - 1] + dist3(src[i - 1], src[i]);
  const total = cum[src.length - 1];

  let seg = 1;
  let walked = 0;
  for (;;) {
    const target = walked + step;
    if (target >= total) break;
    while (seg < src.length - 1 && cum[seg] < target) seg += 1;
    const span = cum[seg] - cum[seg - 1];
    const t = span < 1e-4 ? 0 : (target - cum[seg - 1]) / span;
    out.push(lerp3(src[seg - 1], src[seg], t));
    walked = target;
  }
  out.push({ ...src[src.length - 1] });
  return out;
}

/**
 * A moving average over the grid.
 *
 * The first and the last point stay put, so the stroke still starts and ends
 * where it was drawn.
 */
export function smoothPolyline(src: Vec3[], smoothingSamples: number): Vec3[] {
  if (src.length < 3) return src.map((p) => ({ ...p }));
  const out: Vec3[] = [{ ...src[0] }];
  const half = Math.floor(Math.max(1, smoothingSamples) / 2);
  for (let i = 1; i < src.length - 1; i++) {
    const lo = Math.max(0, i - half);
    const hi = Math.min(src.length - 1, i + half);
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (let j = lo; j <= hi; j++) {
      sx += src[j].x;
      sy += src[j].y;
      sz += src[j].z;
    }
    const n = hi - lo + 1;
    out.push({ x: sx / n, y: sy / n, z: sz / n });
  }
  out.push({ ...src[src.length - 1] });
  return out;
}

/** The index of the first segment that closes a crossing, or -1. */
export function firstSelfCrossing(pts: Vec3[]): number {
  for (let i = 0; i < pts.length - 1; i++) {
    for (let j = i + 2; j < pts.length - 1; j++) {
      if (segmentsCross(pts[i], pts[i + 1], pts[j], pts[j + 1])) return j;
    }
  }
  return -1;
}

/**
 * True when two segments cross.
 *
 * A crossing counts even when it lands exactly on a vertex of one of them,
 * which is what happens when a stroke crosses a straight line at a whole
 * number of metres.
 */
export function segmentsCross(a1: Vec3, a2: Vec3, b1: Vec3, b2: Vec3): boolean {
  const d1 = side(b1, b2, a1);
  const d2 = side(b1, b2, a2);
  const d3 = side(a1, a2, b1);
  const d4 = side(a1, a2, b2);
  if (
    ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
    ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
  ) {
    return true;
  }
  // A vertex that sits exactly on the other segment: the strokes touch, and
  // a road that touches itself is a road that cannot be built.
  if (d1 === 0 && onSegment(b1, b2, a1)) return true;
  if (d2 === 0 && onSegment(b1, b2, a2)) return true;
  if (d3 === 0 && onSegment(a1, a2, b1)) return true;
  if (d4 === 0 && onSegment(a1, a2, b2)) return true;
  return false;
}

/** True when the point is within the span of the segment, on the ground (XZ). */
function onSegment(o: Vec3, a: Vec3, b: Vec3): boolean {
  const e = 1e-4;
  return (
    b.x >= Math.min(o.x, a.x) - e &&
    b.x <= Math.max(o.x, a.x) + e &&
    b.z >= Math.min(o.z, a.z) - e &&
    b.z <= Math.max(o.z, a.z) + e
  );
}

/** Which side of the line o-a the point b is on, on the ground (XZ). */
function side(o: Vec3, a: Vec3, b: Vec3): number {
  return (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
}

// ---------------------------------------------------------------------------
// The one-shot draw
// ---------------------------------------------------------------------------

/**
 * Turns a raw stroke into the finished polyline.
 *
 * The stroke is cut where it first touches water, and it is cut where it
 * crosses itself.
 */
export function drawPath(
  raw: { x: number; z: number }[],
  options: PathDrawOptions,
): PathDrawResult {
  const step = options.spacing > 0 ? options.spacing : PATH_DRAW_DEFAULTS.spacing;
  const minSegment = options.minSegment ?? MIN_SEGMENT;

  const kept: Vec3[] = [];
  let cutAt: { x: number; z: number } | undefined;
  let reason: PathCutReason | undefined;

  for (const p of raw) {
    const last = kept[kept.length - 1];
    if (last && Math.hypot(p.x - last.x, p.z - last.z) < minSegment) continue;
    if (options.waterTest?.(p.x, p.z)) {
      reason = 'water';
      break;
    }
    kept.push({ x: p.x, y: 0, z: p.z });
  }
  if (reason === 'water') {
    const tail = kept[kept.length - 1];
    cutAt = tail ? { x: tail.x, z: tail.z } : undefined;
  }

  let points = runPipeline(kept, step, options.smoothingSamples);
  // A stroke that was cut by the water never reaches the crossing test: the
  // water came first.
  if (reason === undefined) {
    const cross = firstSelfCrossing(points);
    if (cross >= 0) {
      points = points.slice(0, cross + 1);
      reason = 'self_cross';
      const at = points[points.length - 1];
      cutAt = at ? { x: at.x, z: at.z } : undefined;
    }
  }

  return {
    points,
    cutAt,
    wasCut: reason !== undefined,
    reason,
  };
}

/** Resample, smooth, resample. */
function runPipeline(src: Vec3[], spacing: number, smoothingSamples: number): Vec3[] {
  if (src.length === 0) return [];
  return resamplePolyline(
    smoothPolyline(resamplePolyline(src, spacing), smoothingSamples),
    spacing,
  );
}

// ---------------------------------------------------------------------------
// The live drawer
// ---------------------------------------------------------------------------

/**
 * The incremental drawer: the stroke is fed to it point by point and the
 * polyline follows it while it is being drawn.
 */
export class PathDrawer {
  private readonly options: PathDrawOptions;
  private raw: Vec3[] = [];
  private live: Vec3[] = [];
  private cut: PathCutReason | null = null;
  private cutPoint: { x: number; z: number } | undefined;
  private active = false;

  constructor(options: PathDrawOptions) {
    this.options = options;
  }

  /** True while a stroke is running. */
  get drawing(): boolean {
    return this.active;
  }

  /** Why the last stroke was cut, if it was. */
  get cutReason(): PathCutReason | null {
    return this.cut;
  }

  /** Where the last stroke was cut, if it was. */
  get cutAt(): { x: number; z: number } | undefined {
    return this.cutPoint;
  }

  /** The live polyline: it follows the stroke as it is drawn. */
  get points(): Vec3[] {
    return this.live;
  }

  /** The stroke as it was drawn. */
  get rawPoints(): Vec3[] {
    return this.raw.map((p) => ({ ...p }));
  }

  /** Starts a stroke at a point on the ground. */
  beginStroke(at: GroundPoint): void {
    this.raw = [{ x: at.x, y: at.y ?? 0, z: at.z }];
    this.live = [];
    this.cut = null;
    this.cutPoint = undefined;
    this.active = true;
    this.refresh();
  }

  /**
   * Adds a point to the stroke.
   *
   * Returns false when the stroke was cut (over water), true otherwise.
   */
  addPoint(p: GroundPoint): boolean {
    if (!this.active) return false;
    const last = this.raw[this.raw.length - 1];
    if (last && Math.hypot(p.x - last.x, p.z - last.z) < (this.options.minSegment ?? MIN_SEGMENT)) {
      return true;
    }
    if (this.options.waterTest?.(p.x, p.z)) {
      // The stroke stops at the bank: the points it has are still good.
      this.refresh();
      this.cut = 'water';
      const tail = this.raw[this.raw.length - 1];
      this.cutPoint = tail ? { x: tail.x, z: tail.z } : undefined;
      this.active = false;
      return false;
    }
    this.raw.push({ x: p.x, y: p.y ?? 0, z: p.z });
    this.refresh();
    return true;
  }

  /** Ends the stroke and cuts it where it crosses itself. */
  endStroke(): PathDrawResult {
    this.active = false;
    this.refresh();
    const cross = this.cut === null ? firstSelfCrossing(this.live) : -1;
    if (cross >= 0) {
      this.live = this.live.slice(0, cross + 1);
      this.cut = 'self_cross';
      const at = this.live[this.live.length - 1];
      this.cutPoint = at ? { x: at.x, z: at.z } : undefined;
    }
    return this.result();
  }

  /** Forgets the stroke. */
  clear(): void {
    this.raw = [];
    this.live = [];
    this.cut = null;
    this.cutPoint = undefined;
    this.active = false;
  }

  /** The finished polyline. */
  polyline(): Vec3[] {
    return this.live.map((p) => ({ ...p }));
  }

  /** How long the polyline is, in metres. */
  length(): number {
    let total = 0;
    for (let i = 0; i < this.live.length - 1; i++) total += dist3(this.live[i], this.live[i + 1]);
    return total;
  }

  /** True when the polyline crosses itself. */
  selfCrosses(): boolean {
    return firstSelfCrossing(this.live) >= 0;
  }

  /** True when the ends of the polyline are close enough to make a closed loop. */
  closed(): boolean {
    if (this.live.length < 2) return false;
    const a = this.live[0];
    const b = this.live[this.live.length - 1];
    return Math.hypot(a.x - b.x, a.z - b.z) <= CLOSE_DIST;
  }

  /** True when there is nothing to build from. */
  isEmpty(): boolean {
    return this.live.length < 2;
  }

  private refresh(): void {
    const step = this.options.spacing > 0 ? this.options.spacing : PATH_DRAW_DEFAULTS.spacing;
    this.live = runPipeline(this.raw, step, this.options.smoothingSamples);
  }

  private result(): PathDrawResult {
    return {
      points: this.polyline(),
      cutAt: this.cutPoint,
      wasCut: this.cut !== null,
      reason: this.cut ?? undefined,
    };
  }
}

// ---------------------------------------------------------------------------
// Handing the path to the modes
// ---------------------------------------------------------------------------

export interface TrackConversionOptions {
  /** The id the track is filed under. */
  id: string;
  /** The name the player sees. */
  name: string;
  /** The one-line description. */
  blurb?: string;
  /** The full road width in metres. */
  width: number;
  /** Samples the terrain height at a ground position. */
  groundY?: (x: number, z: number) => number;
}

/**
 * Converts a drawn path into the `TrackDefinition` the racing mode reads.
 *
 * The kart spline closes the loop back to the first point, so a drawn path
 * that is not a loop is a circuit that runs back on itself.
 */
export function toTrackDefinition(
  points: Vec3[],
  options: TrackConversionOptions,
): TrackDefinition {
  const ctrl: number[][] = points.map((p) => [
    p.x,
    options.groundY ? options.groundY(p.x, p.z) : p.y,
    p.z,
  ]);
  return {
    id: options.id,
    name: options.name,
    blurb: options.blurb ?? 'A circuit drawn by hand.',
    width: options.width,
    points: ctrl,
  };
}

/**
 * Converts a drawn path into the creep lane the tower-defence mode walks.
 *
 * The lane is a list of `Vec2` where the `y` component carries the z.
 */
export function toCreepLane(points: Vec3[]): Vec2[] {
  return points.map((p) => ({ x: p.x, y: p.z }));
}

/** How long a polyline is, in metres. */
export function polylineLength(points: Vec3[]): number {
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) total += dist3(points[i], points[i + 1]);
  return total;
}
