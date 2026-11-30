import { tileKey } from '../core/serialization.ts';
import type { Vec2, Vec3 } from '../core/types.ts';
import type { WorldState } from '../core/world.ts';
import { findSafeGroundY, getPropFootprintRadius } from './physics.ts';

class MinHeap {
  private heap: number[] = [];
  private scores: Float32Array;

  constructor(scores: Float32Array) {
    this.scores = scores;
  }

  get length(): number {
    return this.heap.length;
  }

  /** Empties the heap without giving up its capacity. */
  clear(): void {
    this.heap.length = 0;
  }

  push(node: number): void {
    this.heap.push(node);
    this.bubbleUp(this.heap.length - 1);
  }

  pop(): number {
    const top = this.heap[0];
    const last = this.heap.pop()!;
    if (this.heap.length > 0) {
      this.heap[0] = last;
      this.sinkDown(0);
    }
    return top;
  }

  private bubbleUp(i: number): void {
    const node = this.heap[i];
    const s = this.scores[node];
    while (i > 0) {
      const parentIdx = (i - 1) >> 1;
      const parent = this.heap[parentIdx];
      if (s >= this.scores[parent]) break;
      this.heap[i] = parent;
      i = parentIdx;
    }
    this.heap[i] = node;
  }

  private sinkDown(i: number): void {
    const len = this.heap.length;
    const node = this.heap[i];
    const s = this.scores[node];
    while (true) {
      const left = i * 2 + 1;
      const right = left + 1;
      let best = i;
      let bestScore = s;
      if (left < len && this.scores[this.heap[left]] < bestScore) {
        best = left;
        bestScore = this.scores[this.heap[left]];
      }
      if (right < len && this.scores[this.heap[right]] < bestScore) {
        best = right;
      }
      if (best === i) break;
      this.heap[i] = this.heap[best];
      i = best;
    }
    this.heap[i] = node;
  }
}

/* ------------------------------------------------------------------- A* scratch */

/**
 * The arrays one A* search needs, kept between searches.
 *
 * A path search used to allocate two Float32Arrays, an Int32Array, a
 * Uint8Array, a heap and an array of `{x, y}` objects every time it ran —
 * about 27 KB of churn per call, and the AI repaths every actor every
 * second or so. The arrays are reused instead, and a generation counter
 * stands in for clearing them, so a search allocates only the waypoints it
 * actually returns.
 */
class AStarScratch {
  readonly gScore: Float32Array;
  readonly fScore: Float32Array;
  readonly cameFrom: Int32Array;
  /** The search each node was last touched in. */
  readonly stamp: Int32Array;
  readonly closedStamp: Int32Array;
  /** The path nodes, as parallel arrays rather than one object per node. */
  readonly pathX: Int32Array;
  readonly pathZ: Int32Array;
  readonly heap: MinHeap;
  private generation = 1;

  constructor(total: number) {
    this.gScore = new Float32Array(total);
    this.fScore = new Float32Array(total);
    this.cameFrom = new Int32Array(total);
    this.stamp = new Int32Array(total);
    this.closedStamp = new Int32Array(total);
    this.pathX = new Int32Array(total);
    this.pathZ = new Int32Array(total);
    this.heap = new MinHeap(this.fScore);
  }

  /** Starts a new search; nodes not stamped with this id count as untouched. */
  nextGeneration(): number {
    this.generation += 1;
    if (this.generation === 0x7fffffff) {
      this.stamp.fill(0);
      this.closedStamp.fill(0);
      this.generation = 1;
    }
    return this.generation;
  }
}

/* ------------------------------------------------------------------ direction table */

/**
 * The eight neighbours, flattened so the search does not walk an array of
 * arrays.
 */
const DIR_X = new Int8Array([1, -1, 0, 0, 1, 1, -1, -1]);
const DIR_Z = new Int8Array([0, 0, 1, -1, 1, -1, 1, -1]);
const DIR_COST = new Float64Array([1, 1, 1, 1, 1.414, 1.414, 1.414, 1.414]);

/**
 * The measurements a nav grid is made of.
 *
 * The app builds a grid and then every mode builds another one for the same
 * world, which is pure waste. The measurements are cached against the world
 * they came from, so the second build for an unchanged world reuses them
 * instead of walking every cell again.
 */
class NavGridData {
  width = 0;
  depth = 0;
  heights = new Float32Array(0);
  hasLadder = new Uint8Array(0);
  blockedByProp = new Uint8Array(0);
  /** The world version the measurements were taken from. */
  version = -1;
}

const NAV_DATA = new WeakMap<WorldState, NavGridData>();

function navDataFor(world: WorldState): NavGridData {
  let data = NAV_DATA.get(world);
  if (!data) {
    data = new NavGridData();
    NAV_DATA.set(world, data);
  }
  if (data.version !== world.navVersion) buildNavData(world, data);
  return data;
}

/** Measures the world for navigation: walkable heights, ladders and buildings. */
function buildNavData(world: WorldState, data: NavGridData): void {
  data.version = world.navVersion;
  data.width = world.grid.width;
  data.depth = world.grid.depth;
  const cells = data.width * data.depth;
  if (data.heights.length !== cells) {
    data.heights = new Float32Array(cells);
    data.hasLadder = new Uint8Array(cells);
    data.blockedByProp = new Uint8Array(cells);
  } else {
    data.blockedByProp.fill(0);
  }

  for (let z = 0; z < data.depth; z++) {
    for (let x = 0; x < data.width; x++) {
      const idx = z * data.width + x;
      data.heights[idx] = findSafeGroundY(world, x + 0.5, z + 0.5);
      let ladder = 0;
      for (let y = 0; y <= world.grid.maxHeight + 3; y++) {
        const t = world.grid.tiles.get(tileKey(x, y, z));
        if (t && world.registry.getTile(t.tileId)?.climbable) {
          ladder = 1;
          break;
        }
      }
      data.hasLadder[idx] = ladder;
    }
  }

  // Mark solid RTS buildings & towers as non-traversable cells
  for (const prop of world.props) {
    if (!prop.active) continue;
    const rad = getPropFootprintRadius(prop.kind);
    if (rad <= 0) continue;
    const padRad = Math.max(0.45, rad - 0.35);
    const minX = Math.max(0, Math.floor(prop.position.x - padRad));
    const maxX = Math.min(data.width - 1, Math.floor(prop.position.x + padRad));
    const minZ = Math.max(0, Math.floor(prop.position.z - padRad));
    const maxZ = Math.min(data.depth - 1, Math.floor(prop.position.z + padRad));
    for (let gz = minZ; gz <= maxZ; gz++) {
      for (let gx = minX; gx <= maxX; gx++) {
        const cx = gx + 0.5;
        const cz = gz + 0.5;
        if (Math.hypot(cx - prop.position.x, cz - prop.position.z) <= rad + 0.1) {
          data.blockedByProp[gz * data.width + gx] = 1;
        }
      }
    }
  }
}

/**
 * The navigation grid for a world.
 *
 * Every mode built its own, so the measurements were shared but the search
 * buffers were not: nine copies of the score arrays and the heap. One grid
 * per world means one of everything.
 */
const navGrids = new WeakMap<WorldState, NavGrid>();

export function getNavGrid(world: WorldState): NavGrid {
  let grid = navGrids.get(world);
  if (!grid) {
    grid = new NavGrid(world);
    navGrids.set(world, grid);
  }
  return grid;
}

export class NavGrid {
  private readonly data: NavGridData;
  private scratch: AStarScratch | null = null;

  constructor(world: WorldState) {
    this.data = navDataFor(world);
  }

  get width(): number {
    return this.data.width;
  }

  get depth(): number {
    return this.data.depth;
  }

  get heights(): Float32Array {
    return this.data.heights;
  }

  get hasLadder(): Uint8Array {
    return this.data.hasLadder;
  }

  get blockedByProp(): Uint8Array {
    return this.data.blockedByProp;
  }

  /** The reusable search buffers for this grid. */
  astarScratch(): AStarScratch {
    if (!this.scratch) this.scratch = new AStarScratch(this.width * this.depth);
    return this.scratch;
  }

  rebuild(world: WorldState): void {
    buildNavData(world, this.data);
  }

  isCellOpen(gx: number, gz: number): boolean {
    if (gx < 0 || gx >= this.width || gz < 0 || gz >= this.depth) return false;
    return this.blockedByProp[gz * this.width + gx] === 0;
  }

  hasWideClearance(gx: number, gz: number): boolean {
    if (!this.isCellOpen(gx, gz)) return false;
    const baseH = this.heights[gz * this.width + gx];
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dz === 0) continue;
        const nx = gx + dx;
        const nz = gz + dz;
        if (nx < 0 || nx >= this.width || nz < 0 || nz >= this.depth) return false;
        const ni = nz * this.width + nx;
        if (this.blockedByProp[ni] === 1) return false;
        if (Math.abs(this.heights[ni] - baseH) > 0.75) return false;
      }
    }
    return true;
  }

  canTraverse(ax: number, az: number, bx: number, bz: number, allowClimb = true): boolean {
    if (bx < 0 || bx >= this.width || bz < 0 || bz >= this.depth) return false;
    const ia = az * this.width + ax;
    const ib = bz * this.width + bx;
    if (this.blockedByProp[ib] === 1) return false;
    const diff = Math.abs(this.heights[ib] - this.heights[ia]);
    if (allowClimb) {
      return diff <= 1.25 || this.hasLadder[ia] === 1 || this.hasLadder[ib] === 1;
    }
    return diff <= 0.65;
  }

  findNearestOpenCell(x: number, z: number, refH?: number): { gx: number; gz: number } {
    const cx = Math.max(0, Math.min(this.width - 1, Math.floor(x)));
    const cz = Math.max(0, Math.min(this.depth - 1, Math.floor(z)));
    if (this.isCellOpen(cx, cz)) return { gx: cx, gz: cz };

    let bestX = cx;
    let bestZ = cz;
    let bestScore = Infinity;
    for (let r = 1; r <= 6; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          const nx = cx + dx;
          const nz = cz + dz;
          if (!this.isCellOpen(nx, nz)) continue;
          const hPen = refH !== undefined ? Math.abs(this.heights[nz * this.width + nx] - refH) * 2 : 0;
          const d = Math.hypot(dx, dz) + hPen;
          if (d < bestScore) {
            bestScore = d;
            bestX = nx;
            bestZ = nz;
          }
        }
      }
      if (bestScore < Infinity) return { gx: bestX, gz: bestZ };
    }
    return { gx: cx, gz: cz };
  }
}

function hasGridLineOfSight(
  nav: NavGrid,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  allowClimb: boolean,
  wideVehicle: boolean,
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) * 2));
  let prevX = Math.floor(ax);
  let prevZ = Math.floor(az);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const cx = Math.floor(ax + dx * t);
    const cz = Math.floor(az + dz * t);
    if (cx < 0 || cx >= nav.width || cz < 0 || cz >= nav.depth) return false;
    if (wideVehicle && !nav.hasWideClearance(cx, cz)) return false;
    if (cx !== prevX || cz !== prevZ) {
      if (!nav.canTraverse(prevX, prevZ, cx, cz, allowClimb)) return false;
      prevX = cx;
      prevZ = cz;
    }
  }
  return true;
}

export function findPathAStar(
  nav: NavGrid,
  start: Vec3,
  goal: Vec3,
  opts: { allowClimb?: boolean; wideVehicle?: boolean } = {},
): Vec2[] {
  const allowClimb = opts.allowClimb ?? true;
  const wideVehicle = opts.wideVehicle ?? false;

  const startCell = nav.findNearestOpenCell(start.x, start.z);
  const sx = startCell.gx;
  const sz = startCell.gz;
  const startH = nav.heights[sz * nav.width + sx];
  const goalCell = nav.findNearestOpenCell(goal.x, goal.z, startH);
  const gx = goalCell.gx;
  const gz = goalCell.gz;

  if (sx === gx && sz === gz) return [{ x: gx + 0.5, y: gz + 0.5 }];

  const scratch = nav.astarScratch();
  const gScore = scratch.gScore;
  const fScore = scratch.fScore;
  const cameFrom = scratch.cameFrom;
  const stamp = scratch.stamp;
  const closedStamp = scratch.closedStamp;
  const openHeap = scratch.heap;
  const gen = scratch.nextGeneration();
  openHeap.clear();

  const startIdx = sz * nav.width + sx;
  const goalIdx = gz * nav.width + gx;
  stamp[startIdx] = gen;
  gScore[startIdx] = 0;
  fScore[startIdx] = Math.hypot(gx - sx, gz - sz);
  openHeap.push(startIdx);

  let bestClosestNode = startIdx;
  let bestClosestDist = Math.hypot(gx - sx, gz - sz);
  let iterations = 0;
  const maxIter = Math.max(2500, nav.width * nav.depth * 2);

  while (openHeap.length > 0 && iterations++ < maxIter) {
    const curr = openHeap.pop();
    if (closedStamp[curr] === gen) continue;
    closedStamp[curr] = gen;

    if (curr === goalIdx) {
      bestClosestNode = curr;
      break;
    }

    const cx = curr % nav.width;
    const cz = Math.floor(curr / nav.width);
    const dGoal = Math.hypot(gx - cx, gz - cz);
    if (dGoal < bestClosestDist) {
      bestClosestDist = dGoal;
      bestClosestNode = curr;
    }

    for (let d = 0; d < 8; d++) {
      const dx = DIR_X[d];
      const dz = DIR_Z[d];
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx < 0 || nx >= nav.width || nz < 0 || nz >= nav.depth) continue;
      const nIdx = nz * nav.width + nx;
      if (closedStamp[nIdx] === gen) continue;

      if (!nav.canTraverse(cx, cz, nx, nz, allowClimb)) continue;
      // Prevent diagonal corner clipping through buildings/walls
      if (dx !== 0 && dz !== 0) {
        if (
          !nav.canTraverse(cx, cz, cx + dx, cz, allowClimb) ||
          !nav.canTraverse(cx, cz, cx, cz + dz, allowClimb)
        ) {
          continue;
        }
      }

      // Gentle penalty if tight against wall/building for wide vehicles
      const clearancePenalty = wideVehicle && !nav.hasWideClearance(nx, nz) ? 2.5 : 0;
      const tentative = gScore[curr] + DIR_COST[d] + clearancePenalty;
      if (stamp[nIdx] !== gen || tentative < gScore[nIdx]) {
        cameFrom[nIdx] = curr;
        stamp[nIdx] = gen;
        gScore[nIdx] = tentative;
        fScore[nIdx] = tentative + Math.hypot(gx - nx, gz - nz);
        openHeap.push(nIdx);
      }
    }
  }

  if (bestClosestNode === startIdx) {
    return [{ x: gx + 0.5, y: gz + 0.5 }];
  }

  // Walk the path back from the goal, then read it forwards.
  let count = 0;
  let p = bestClosestNode;
  while (p !== -1 && p !== startIdx) {
    scratch.pathX[count] = p % nav.width;
    scratch.pathZ[count] = Math.floor(p / nav.width);
    count++;
    p = cameFrom[p];
  }

  const pathX = scratch.pathX;
  const pathZ = scratch.pathZ;
  // `count` runs from the goal back to the start, so the forward index of a
  // node is `count - 1 - i`.
  const forward = (i: number): number => count - 1 - i;

  if (count <= 2) {
    const out: Vec2[] = [];
    for (let i = count - 1; i >= 0; i--) {
      out.push({ x: pathX[i] + 0.5, y: pathZ[i] + 0.5 });
    }
    return out;
  }

  // String-pull smoothing so troops walk clean diagonals without jagged stairs
  const smoothed: Vec2[] = [];
  let anchorX = sx + 0.5;
  let anchorZ = sz + 0.5;
  let idx = 0;
  while (idx < count) {
    let farthest = idx;
    const maxLook = Math.min(count - 1, idx + 8);
    for (let j = maxLook; j > idx; j--) {
      const node = forward(j);
      if (
        hasGridLineOfSight(
          nav,
          anchorX,
          anchorZ,
          pathX[node] + 0.5,
          pathZ[node] + 0.5,
          allowClimb,
          wideVehicle,
        )
      ) {
        farthest = j;
        break;
      }
    }
    const node = forward(farthest);
    const wx = pathX[node] + 0.5;
    const wz = pathZ[node] + 0.5;
    smoothed.push({ x: wx, y: wz });
    anchorX = wx;
    anchorZ = wz;
    idx = farthest + 1;
  }

  return smoothed;
}
