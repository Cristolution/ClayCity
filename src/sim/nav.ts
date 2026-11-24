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

export class NavGrid {
  readonly width: number;
  readonly depth: number;
  readonly heights: Float32Array;
  readonly hasLadder: Uint8Array;
  readonly blockedByProp: Uint8Array;

  constructor(world: WorldState) {
    this.width = world.grid.width;
    this.depth = world.grid.depth;
    this.heights = new Float32Array(this.width * this.depth);
    this.hasLadder = new Uint8Array(this.width * this.depth);
    this.blockedByProp = new Uint8Array(this.width * this.depth);
    this.rebuild(world);
  }

  rebuild(world: WorldState): void {
    this.blockedByProp.fill(0);
    for (let z = 0; z < this.depth; z++) {
      for (let x = 0; x < this.width; x++) {
        const idx = z * this.width + x;
        this.heights[idx] = findSafeGroundY(world, x + 0.5, z + 0.5);
        let ladder = 0;
        for (let y = 0; y <= world.grid.maxHeight + 3; y++) {
          const t = world.grid.tiles.get(tileKey(x, y, z));
          if (t && world.registry.getTile(t.tileId)?.climbable) {
            ladder = 1;
            break;
          }
        }
        this.hasLadder[idx] = ladder;
      }
    }

    // Mark solid RTS buildings & towers as non-traversable cells
    for (const prop of world.props) {
      if (!prop.active) continue;
      const rad = getPropFootprintRadius(prop.kind);
      if (rad <= 0) continue;
      const padRad = Math.max(0.45, rad - 0.35);
      const minX = Math.max(0, Math.floor(prop.position.x - padRad));
      const maxX = Math.min(this.width - 1, Math.floor(prop.position.x + padRad));
      const minZ = Math.max(0, Math.floor(prop.position.z - padRad));
      const maxZ = Math.min(this.depth - 1, Math.floor(prop.position.z + padRad));
      for (let gz = minZ; gz <= maxZ; gz++) {
        for (let gx = minX; gx <= maxX; gx++) {
          const cx = gx + 0.5;
          const cz = gz + 0.5;
          if (Math.hypot(cx - prop.position.x, cz - prop.position.z) <= rad + 0.1) {
            this.blockedByProp[gz * this.width + gx] = 1;
          }
        }
      }
    }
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

  const total = nav.width * nav.depth;
  const gScore = new Float32Array(total).fill(Infinity);
  const fScore = new Float32Array(total).fill(Infinity);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const openHeap = new MinHeap(fScore);

  const startIdx = sz * nav.width + sx;
  const goalIdx = gz * nav.width + gx;
  gScore[startIdx] = 0;
  fScore[startIdx] = Math.hypot(gx - sx, gz - sz);
  openHeap.push(startIdx);

  const dirs = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, 1.414],
    [1, -1, 1.414],
    [-1, 1, 1.414],
    [-1, -1, 1.414],
  ];

  let bestClosestNode = startIdx;
  let bestClosestDist = Math.hypot(gx - sx, gz - sz);
  let iterations = 0;
  const maxIter = Math.max(2500, total * 2);

  while (openHeap.length > 0 && iterations++ < maxIter) {
    const curr = openHeap.pop();
    if (closed[curr]) continue;
    closed[curr] = 1;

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

    for (const [dx, dz, stepCost] of dirs) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx < 0 || nx >= nav.width || nz < 0 || nz >= nav.depth) continue;
      const nIdx = nz * nav.width + nx;
      if (closed[nIdx]) continue;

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
      const tentative = gScore[curr] + stepCost + clearancePenalty;
      if (tentative < gScore[nIdx]) {
        cameFrom[nIdx] = curr;
        gScore[nIdx] = tentative;
        fScore[nIdx] = tentative + Math.hypot(gx - nx, gz - nz);
        openHeap.push(nIdx);
      }
    }
  }

  if (bestClosestNode === startIdx) {
    return [{ x: gx + 0.5, y: gz + 0.5 }];
  }

  const rawPath: Vec2[] = [];
  let p = bestClosestNode;
  while (p !== -1 && p !== startIdx) {
    const px = p % nav.width;
    const pz = Math.floor(p / nav.width);
    rawPath.push({ x: px + 0.5, y: pz + 0.5 });
    p = cameFrom[p];
  }
  rawPath.reverse();
  if (rawPath.length <= 2) return rawPath;

  // String-pull smoothing so troops walk clean diagonals without jagged stairs
  const smoothed: Vec2[] = [];
  let anchorX = sx + 0.5;
  let anchorZ = sz + 0.5;
  let idx = 0;
  while (idx < rawPath.length) {
    let farthest = idx;
    const maxLook = Math.min(rawPath.length - 1, idx + 8);
    for (let j = maxLook; j > idx; j--) {
      if (
        hasGridLineOfSight(
          nav,
          anchorX,
          anchorZ,
          rawPath[j].x,
          rawPath[j].y,
          allowClimb,
          wideVehicle,
        )
      ) {
        farthest = j;
        break;
      }
    }
    smoothed.push(rawPath[farthest]);
    anchorX = rawPath[farthest].x;
    anchorZ = rawPath[farthest].y;
    idx = farthest + 1;
  }

  return smoothed;
}
