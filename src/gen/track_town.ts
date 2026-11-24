import type { TilePlacement, Vec2, Vec3 } from '../core/types.ts';
import type { TrackDefinition } from '../sim/kart.ts';
import { decorHash } from './place_params.ts';

// ---------------------------------------------------------------------------
// The town around a drawn road
//
// The town is not grown from a seed: it is grown *around the road*. The road's
// samples are stamped into a grid, the grid is flooded so the far cells
// inherit the level of the nearest stretch of road, and the cells beside the
// road become a verge and then a belt of houses.
//
// Every decision the town makes comes from a position hash, never from an
// ordered random stream, so the same road and the same seed always give the
// same town - and drawing the road a little differently moves only the
// houses next to it.
// ---------------------------------------------------------------------------

/** The belt of houses around the road, in metres beyond the verge. */
export const TOWN_BELT = 12;
/** The flat verge between the road and the houses, in metres. */
export const TOWN_VERGE = 3.5;
/** The extra margin added around the road's bounding box, in metres. */
export const TOWN_MARGIN = 10;
/** A house block is this many cells across. */
export const TOWN_BLOCK = 3;
/** The chance that a block is left as a garden instead of being built on. */
export const TOWN_GARDEN_CHANCE = 0.16;
/** How far past the road's edge the ground is cut away, in metres. */
export const TOWN_ROAD_CUT = 0.8;

// Salts, one per decision. They separate independent calls made at the same
// position, exactly as the reference does.
const SALT_GARDEN = 3;
const SALT_TINT = 5;
const SALT_PARITY = 6;
const SALT_RISE = 7;
const SALT_BASE = 11;
const SALT_WINDOW = 12;
const SALT_DOOR = 13;
const SALT_ARCH = 14;
const SALT_RAILING = 15;
const SALT_PLANT = 16;

// The facade directions: "rotY = 0 faces +Z".
const FACE_SOUTH = 0;
const FACE_EAST = 1;
const FACE_NORTH = 2;
const FACE_WEST = 3;

const FACE_DX = [0, 1, 0, -1];
const FACE_DZ = [1, 0, -1, 0];

export interface TrackTownOptions {
  /** Half the road width in metres. */
  halfWidth: number;
  /** The seed for the town's position hashes. */
  seed: number;
  /** How many road samples to skip between two stamped samples. */
  sampleStride?: number;
  /** The belt of houses around the road, in metres. */
  belt?: number;
  /** The flat verge between the road and the houses, in metres. */
  verge?: number;
  /** The extra margin around the road's bounding box, in metres. */
  margin?: number;
  /** The chance that a block is left as a garden. */
  gardenChance?: number;
  /** Z below which every cell that is not road or verge is harbour water. */
  seaZ?: number;
  /** The chance that a facade cell carries a window. */
  windowChance?: number;
  /** The chance that a base-level facade cell carries a door. */
  doorChance?: number;
  /** The chance that a base-level facade cell carries an arch. */
  archChance?: number;
  /** The chance that a plain cell carries a shrub. */
  plantChance?: number;
}

/** One 3x3 block of houses. */
export interface TrackTownBlock {
  /** The block's grid coordinates. */
  bx: number;
  bz: number;
  /** The ground level the block stands on. */
  baseY: number;
  /** The number of storeys above the block's base. */
  floors: number;
  /** 0 = the light clay body, 1 = the darker one. */
  tint: number;
  /** The tint offset from the reference's tint table. */
  tintOffset: number;
  /** Which floors carry windows. */
  parity: number;
}

/** The road the town was built around. */
export interface TrackTownRoad {
  /** The road's centre line. */
  points: Vec3[];
  /** The full road width in metres. */
  width: number;
  /** Half the road width in metres. */
  halfWidth: number;
  /** The length of the centre line in metres. */
  length: number;
  /** The cumulative arc length of every sample. */
  dists: number[];
  /** The unit tangent of every sample. */
  fwd: Vec3[];
  /** The unit right vector of every sample (world up x forward). */
  right: Vec3[];
}

export interface TrackTownResult {
  /** The world position of the grid's first cell. */
  originX: number;
  originZ: number;
  /** The grid size in cells. */
  width: number;
  depth: number;
  /** The road the town was built around. */
  road: TrackTownRoad;
  /** Every tile of the town, ready to be handed to the world generator. */
  placements: TilePlacement[];
  /** The blocks of houses. */
  blocks: TrackTownBlock[];
  /** The column top of every cell (the grid's heightmap). */
  heights: Int32Array;
  /** The terrain height of every cell, before the houses stand on it. */
  terrain: Int32Array;
  /** 1 for every cell the road and its verge own: nothing may be built there. */
  keepClear: Uint8Array;
  /** The block id of every cell, or -1. */
  owners: Int32Array;
}

interface BlockInfo {
  bx: number;
  bz: number;
  baseY: number;
  floors: number;
  tint: number;
  tintOffset: number;
  parity: number;
}

/**
 * Grows a town around a road.
 *
 * The result is a pure function of (road, seed): the same road always gives
 * the same town.
 */
export function generateTrackTown(
  road: Vec3[],
  options: TrackTownOptions,
): TrackTownResult {
  if (road.length < 2) {
    throw new Error('a town needs a road with at least two samples');
  }

  const belt = options.belt ?? TOWN_BELT;
  const verge = options.verge ?? TOWN_VERGE;
  const margin = (options.margin ?? TOWN_MARGIN) + belt;
  const halfWidth = options.halfWidth;
  const seed = options.seed;

  // --- the extent -----------------------------------------------------------
  let loX = Number.POSITIVE_INFINITY;
  let loZ = Number.POSITIVE_INFINITY;
  let hiX = Number.NEGATIVE_INFINITY;
  let hiZ = Number.NEGATIVE_INFINITY;
  for (const p of road) {
    if (p.x < loX) loX = p.x;
    if (p.x > hiX) hiX = p.x;
    if (p.z < loZ) loZ = p.z;
    if (p.z > hiZ) hiZ = p.z;
  }
  const width = Math.max(1, Math.ceil(hiX - loX + margin * 2));
  const depth = Math.max(1, Math.ceil(hiZ - loZ + margin * 2));
  const originX = Math.floor(loX - margin);
  const originZ = Math.floor(loZ - margin);
  const cells = width * depth;

  // --- stamp the road into the grid ----------------------------------------
  const nearD = new Float32Array(cells).fill(Number.POSITIVE_INFINITY);
  const nearI = new Int32Array(cells).fill(-1);
  const reach = halfWidth + belt;
  const r = Math.ceil(reach);
  const stride = Math.max(1, options.sampleStride ?? 1);
  for (let k = 0; k < road.length; k += stride) {
    const p = road[k];
    const cx = Math.floor(p.x - originX);
    const cz = Math.floor(p.z - originZ);
    for (let z = Math.max(cz - r, 0); z < Math.min(cz + r + 1, depth); z++) {
      for (let x = Math.max(cx - r, 0); x < Math.min(cx + r + 1, width); x++) {
        const d = Math.hypot(originX + x + 0.5 - p.x, originZ + z + 0.5 - p.z);
        const i = z * width + x;
        if (d < nearD[i]) {
          nearD[i] = d;
          nearI[i] = k;
        }
      }
    }
  }

  // --- flood the level outwards from the road ------------------------------
  // Far cells take the level of the nearest stamped cell, so the terraces step
  // with the road instead of floating free of it.
  const base = new Int32Array(cells).fill(-1);
  const queue: number[] = [];
  for (let i = 0; i < cells; i++) {
    const k = nearI[i];
    if (k < 0) continue;
    base[i] = Math.max(Math.floor(road[k].y - 0.3), 0);
    queue.push(i);
  }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    const cx = i % width;
    const cz = (i - cx) / width;
    for (let d = 0; d < 4; d++) {
      const nx = cx + FACE_DX[d];
      const nz = cz + FACE_DZ[d];
      if (nx < 0 || nx >= width || nz < 0 || nz >= depth) continue;
      const j = nz * width + nx;
      if (base[j] >= 0) continue;
      base[j] = base[i];
      queue.push(j);
    }
  }

  // --- the ground -----------------------------------------------------------
  const heights = new Int32Array(cells);
  const terrain = new Int32Array(cells);
  const keepClear = new Uint8Array(cells);
  const owners = new Int32Array(cells).fill(-1);
  for (let i = 0; i < cells; i++) {
    const h = Math.max(base[i], 0);
    heights[i] = h;
    terrain[i] = h;
  }

  // Under the road the ground is dropped, so the road sits on top of it.
  for (let i = 0; i < cells; i++) {
    const k = nearI[i];
    if (k < 0) continue;
    if (nearD[i] < halfWidth + TOWN_ROAD_CUT) {
      heights[i] = Math.max(Math.floor(road[k].y - 0.3), 0);
      terrain[i] = heights[i];
      keepClear[i] = 1;
    }
  }

  // --- the house belt -------------------------------------------------------
  // The belt is measured from the road's edge: the verge is flat at road
  // level, and the belt beyond it holds 3x3 blocks of houses.
  const gardenChance = options.gardenChance ?? TOWN_GARDEN_CHANCE;
  const blockTops = new Map<string, number>();
  const gardenBlocks = new Set<string>();
  for (let i = 0; i < cells; i++) {
    const k = nearI[i];
    if (k < 0) continue;
    const d = nearD[i];
    if (d < halfWidth + verge || d >= halfWidth + belt) continue;
    const cx = i % width;
    const cz = (i - cx) / width;
    const bx = Math.floor(cx / TOWN_BLOCK);
    const bz = Math.floor(cz / TOWN_BLOCK);
    const key = blockKey(bx, bz);
    if (decorHash(seed, bx, bz, 0, SALT_GARDEN) < gardenChance) {
      gardenBlocks.add(key);
      continue;
    }
    blockTops.set(key, Math.max(blockTops.get(key) ?? 0, base[i]));
  }
  for (const key of gardenBlocks) blockTops.delete(key);

  // --- the blocks -----------------------------------------------------------
  const blocks: BlockInfo[] = [];
  const blockIdByKey = new Map<string, number>();

  for (let i = 0; i < cells; i++) {
    const k = nearI[i];
    if (k < 0) continue;
    const d = nearD[i];
    if (d < halfWidth + verge || d >= halfWidth + belt) continue;
    const cx = i % width;
    const cz = (i - cx) / width;
    const bx = Math.floor(cx / TOWN_BLOCK);
    const bz = Math.floor(cz / TOWN_BLOCK);
    const key = blockKey(bx, bz);
    const top = blockTops.get(key);
    if (top === undefined) continue;

    let id = blockIdByKey.get(key);
    if (id === undefined) {
      const tintHash = decorHash(seed, bx, bz, 0, SALT_TINT);
      const tintOffset = -0.03 + 0.045 * tintHash;
      id = blocks.length;
      blocks.push({
        bx,
        bz,
        baseY: top,
        floors: 1 + Math.floor(decorHash(seed, bx, bz, 0, SALT_RISE) * 3.99),
        tint: tintOffset < 0 ? 0 : 1,
        tintOffset,
        parity: Math.floor(decorHash(seed, bx, bz, 0, SALT_PARITY) * 2),
      });
      blockIdByKey.set(key, id);
    }
    owners[i] = id;
    heights[i] = blocks[id].baseY + blocks[id].floors;
    terrain[i] = blocks[id].baseY;
  }

  // --- the harbour ----------------------------------------------------------
  // Everything south of the water line that is not road or verge is water.
  if (options.seaZ !== undefined && Number.isFinite(options.seaZ)) {
    for (let i = 0; i < cells; i++) {
      const k = nearI[i];
      const byRoad = k >= 0 && nearD[i] < halfWidth + verge;
      if (byRoad) continue;
      const cx = i % width;
      const cz = (i - cx) / width;
      if (originZ + cz + 0.5 >= options.seaZ) continue;
      heights[i] = 0;
      terrain[i] = 0;
      owners[i] = -1;
    }
  }

  // --- the tiles ------------------------------------------------------------
  const placements = emitTiles({
    width,
    depth,
    originX,
    originZ,
    heights,
    terrain,
    owners,
    blocks,
    seed,
    windowChance: options.windowChance ?? 0.45,
    doorChance: options.doorChance ?? 0.12,
    archChance: options.archChance ?? 0.14,
    plantChance: options.plantChance ?? 0.035,
  });

  return {
    originX,
    originZ,
    width,
    depth,
    road: buildRoad(road, halfWidth),
    placements,
    blocks: blocks.map((b) => ({
      bx: b.bx,
      bz: b.bz,
      baseY: b.baseY,
      floors: b.floors,
      tint: b.tint,
      tintOffset: b.tintOffset,
      parity: b.parity,
    })),
    heights,
    terrain,
    keepClear,
    owners,
  };
}

// ---------------------------------------------------------------------------
// The road
// ---------------------------------------------------------------------------

function buildRoad(road: Vec3[], halfWidth: number): TrackTownRoad {
  const n = road.length;
  const dists: number[] = new Array(n);
  const fwd: Vec3[] = new Array(n);
  const right: Vec3[] = new Array(n);
  for (let k = 0; k < n; k++) {
    const a = road[Math.max(0, k - 1)];
    const b = road[Math.min(n - 1, k + 1)];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    fwd[k] = { x: dx / len, y: dy / len, z: dz / len };
    // right = world up x forward, the same convention the kart spline uses.
    right[k] = { x: fwd[k].z, y: 0, z: -fwd[k].x };
  }
  dists[0] = 0;
  for (let k = 1; k < n; k++) {
    dists[k] =
      dists[k - 1] + Math.hypot(road[k].x - road[k - 1].x, road[k].z - road[k - 1].z);
  }
  return {
    points: road.map((p) => ({ ...p })),
    width: halfWidth * 2,
    halfWidth,
    length: dists[n - 1],
    dists,
    fwd,
    right,
  };
}

// ---------------------------------------------------------------------------
// The tiles
// ---------------------------------------------------------------------------

interface EmitInput {
  width: number;
  depth: number;
  originX: number;
  originZ: number;
  heights: Int32Array;
  terrain: Int32Array;
  owners: Int32Array;
  blocks: BlockInfo[];
  seed: number;
  windowChance: number;
  doorChance: number;
  archChance: number;
  plantChance: number;
}

function emitTiles(input: EmitInput): TilePlacement[] {
  const out: TilePlacement[] = [];
  const { width, depth, originX, originZ, heights, terrain, owners, seed } = input;

  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const i = z * width + x;
      const wx = originX + x;
      const wz = originZ + z;
      const owner = owners[i];

      if (owner < 0) {
        // Plain ground: the terrace column, then the top slab.
        const h = heights[i];
        for (let y = 0; y < h; y++) {
          out.push({ x: wx, y, z: wz, tileId: y === h - 1 ? 'ground' : 'block', rotY: 0 });
        }
        // A shrub on the open ground, where the reference scatters its trees.
        if (input.plantChance > 0 && decorHash(seed, wx, 0, wz, SALT_PLANT) < input.plantChance) {
          out.push({ x: wx, y: h, z: wz, tileId: 'obstacle', rotY: 0 });
        }
        continue;
      }

      const block = input.blocks[owner];
      const baseY = terrain[i];

      // The terrace the block stands on.
      for (let y = 0; y < baseY; y++) {
        out.push({ x: wx, y, z: wz, tileId: y === baseY - 1 ? 'ground' : 'block', rotY: 0 });
      }

      // The house itself.
      const bodyTile = block.tint === 1 ? 'ground' : 'block';
      for (let s = 0; s < block.floors; s++) {
        const y = baseY + s;
        let tileId = s === 0 && isPerimeter(input, x, z, owner, block) ? 'ground' : bodyTile;
        let rotY = 0;
        const faces = exposedFaces(input, x, z, y, owner);
        if (faces.length > 0) {
          if (s === 0) {
            const h = decorHash(seed, wx, y, wz, SALT_BASE);
            if (h < input.archChance) {
              tileId = 'arch';
              rotY = pickFace(seed, wx, y, wz, faces, SALT_ARCH);
            } else if (h < input.archChance + input.doorChance) {
              tileId = 'door_block';
              rotY = pickFace(seed, wx, y, wz, faces, SALT_DOOR);
            }
          } else if ((y + block.parity) % 2 === 1) {
            if (decorHash(seed, wx, y, wz, SALT_WINDOW) < input.windowChance) {
              tileId = 'window_block';
              rotY = pickFace(seed, wx, y, wz, faces, SALT_WINDOW);
            }
          }
        }
        out.push({ x: wx, y, z: wz, tileId, rotY });
      }

      // The roof: a cornice slab, or a railing where the block drops away.
      const topY = baseY + block.floors;
      const drop = maxDropBeyond(input, x, z, owner, topY);
      const railing = drop >= 2 && decorHash(seed, wx, topY, wz, SALT_RAILING) < 0.45;
      out.push({ x: wx, y: topY, z: wz, tileId: railing ? 'railing' : 'roof_slab', rotY: 0 });
    }
  }

  return out;
}

/** True when the cell sits on the edge of its block. */
function isPerimeter(
  input: EmitInput,
  cx: number,
  cz: number,
  owner: number,
  block: BlockInfo,
): boolean {
  const bx = block.bx * TOWN_BLOCK;
  const bz = block.bz * TOWN_BLOCK;
  const dx = cx - bx;
  const dz = cz - bz;
  if (dx <= 0 || dz <= 0 || dx >= TOWN_BLOCK - 1 || dz >= TOWN_BLOCK - 1) return true;
  // A cell next to an empty slot in the block is on the edge too.
  for (let f = 0; f < 4; f++) {
    const nx = cx + FACE_DX[f];
    const nz = cz + FACE_DZ[f];
    if (nx < bx || nx >= bx + TOWN_BLOCK || nz < bz || nz >= bz + TOWN_BLOCK) continue;
    const j = nz * input.width + nx;
    if (input.owners[j] !== owner) return true;
  }
  return false;
}

/** The faces of a cell that are not covered by a taller neighbour. */
function exposedFaces(
  input: EmitInput,
  cx: number,
  cz: number,
  y: number,
  owner: number,
): number[] {
  const { width, depth, heights, owners } = input;
  const out: number[] = [];
  for (let f = 0; f < 4; f++) {
    const nx = cx + FACE_DX[f];
    const nz = cz + FACE_DZ[f];
    if (nx < 0 || nx >= width || nz < 0 || nz >= depth) {
      out.push(f);
      continue;
    }
    const j = nz * width + nx;
    if (owners[j] === owner) continue;
    if (heights[j] <= y) out.push(f);
  }
  return out;
}

/** How far the ground falls away from a cell in one direction. */
function maxDropBeyond(
  input: EmitInput,
  cx: number,
  cz: number,
  owner: number,
  topY: number,
): number {
  const { width, depth, heights, owners } = input;
  let best = 0;
  for (let f = 0; f < 4; f++) {
    const nx = cx + FACE_DX[f];
    const nz = cz + FACE_DZ[f];
    if (nx < 0 || nx >= width || nz < 0 || nz >= depth) {
      best = Math.max(best, 99);
      continue;
    }
    const j = nz * width + nx;
    if (owners[j] === owner) continue;
    best = Math.max(best, topY - heights[j]);
  }
  return best;
}

function pickFace(
  seed: number,
  x: number,
  y: number,
  z: number,
  faces: number[],
  salt: number,
): number {
  const h = decorHash(seed, x, y, z, salt);
  return faces[Math.min(faces.length - 1, Math.floor(h * faces.length))];
}

function blockKey(bx: number, bz: number): string {
  return `${bx}:${bz}`;
}

// ---------------------------------------------------------------------------
// Handing the town to the modes
// ---------------------------------------------------------------------------

/**
 * The town's road as the `TrackDefinition` the racing mode reads.
 *
 * The kart spline closes the loop back to the first point, so a road that is
 * not a loop is a circuit that runs back on itself.
 */
export function townToTrackDefinition(
  town: TrackTownResult,
  options: {
    id: string;
    name: string;
    blurb?: string;
    width?: number;
    groundY?: (x: number, z: number) => number;
  },
): TrackDefinition {
  const width = options.width ?? town.road.width;
  return {
    id: options.id,
    name: options.name,
    blurb: options.blurb ?? 'A street circuit drawn by hand.',
    width,
    points: town.road.points.map((p) => [
      p.x,
      options.groundY ? options.groundY(p.x, p.z) : p.y,
      p.z,
    ]),
  };
}

/**
 * The town's road as the creep lane the tower-defence mode walks.
 *
 * The lane is a list of `Vec2` where the `y` component carries the z.
 */
export function townToCreepLane(town: TrackTownResult): Vec2[] {
  return town.road.points.map((p) => ({ x: p.x, y: p.z }));
}

/**
 * The buildable pockets beside the road: the cells that are neither road,
 * verge nor house.
 */
export function townBuildPockets(town: TrackTownResult): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  for (let z = 0; z < town.depth; z++) {
    for (let x = 0; x < town.width; x++) {
      const i = z * town.width + x;
      if (town.owners[i] >= 0) continue;
      if (town.keepClear[i] === 1) continue;
      out.push({ x: town.originX + x, z: town.originZ + z });
    }
  }
  return out;
}
