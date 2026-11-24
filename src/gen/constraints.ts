import type { HeightProfile, Vec2, ZoneDef } from '../core/types.ts';

// ---------------------------------------------------------------------------
// Directions
//
// The grid uses one direction table everywhere: 0 = +X, 1 = -X, 2 = +Z,
// 3 = -Z. A wall face is keyed by `cell * 4 + direction`, so a stair and a
// ladder that want the same face can see that it is taken.
// ---------------------------------------------------------------------------

export const DIR_EAST = 0;
export const DIR_WEST = 1;
export const DIR_SOUTH = 2;
export const DIR_NORTH = 3;

export const DIRS_X = [1, -1, 0, 0];
export const DIRS_Z = [0, 0, 1, -1];

/**
 * The rotation a stair or a ladder needs so that it faces `dir`.
 *
 * The tile convention is "rotY = 0 mounts on the -Z face; each quarter turn
 * moves it round", so the rotation is the quarter turn that points the tile
 * at the given compass direction.
 */
export const DIR_ROT_Y = [3, 1, 2, 0];

/** The compass direction that is the opposite of `dir`. */
export function oppositeDir(dir: number): number {
  return (dir + 2) % 4;
}

// ---------------------------------------------------------------------------
// The constraint grid
// ---------------------------------------------------------------------------

/**
 * The terrain and the constraints that shape it.
 *
 * `heights` is the one description of the world: a single integer per cell,
 * the number of solid 1 m cubes standing in that column. The tiles, the mesh
 * and the collision are all derived from it, so a column can never describe
 * two different things at once.
 */
export interface ConstraintGrid {
  width: number;
  depth: number;
  /** The number of solid 1 m cubes in each column. The single source of truth. */
  heights: Int16Array;
  /** The terrain height before any building: the baseline a plot stands on. */
  terrain: Int16Array;
  /** The plot that owns each column (0 = bare terrain). */
  owners: Int32Array;
  /** 1 = must stay walkable/open (paths and zones). */
  protectedWalkable: Uint8Array;
  /** 1 = road spline cell. */
  roadMask: Uint8Array;
  /** 1 = alley cell: no building may stand here. */
  alley: Uint8Array;
  /** 1 = the cell is claimed by an access route or a prop. */
  keepClear: Uint8Array;
  /** 1 = the cell carries a stair flight. */
  stairCells: Uint8Array;
  /** Wall faces claimed by a stair or a ladder (cell * 4 + direction). */
  reservedFaces: Uint8Array;
}

/**
 * Builds the constraint grid and the banded terrain of the place.
 *
 * The banded profile is the authored shape of the map (a hillside, a ring, a
 * canal). The hill that the reference builds on top of it is added later by
 * `applyConeHill`.
 */
export function buildConstraints(
  width: number,
  depth: number,
  heightProfile: HeightProfile,
  zones: ZoneDef[],
  paths: Vec2[][],
): ConstraintGrid {
  const total = width * depth;
  const heights = new Int16Array(total);
  const protectedWalkable = new Uint8Array(total);
  const roadMask = new Uint8Array(total);

  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const idx = z * width + x;
      if (heightProfile === 'flat') {
        heights[idx] = 0;
      } else if (heightProfile === 'hillside') {
        // Five terraces rising from south (z = depth-1) to north (z = 0): 0, 1, 3, 4, 5
        const t = 1 - z / Math.max(1, depth - 1);
        if (t < 0.2) heights[idx] = 0;
        else if (t < 0.4) heights[idx] = 1;
        else if (t < 0.6) heights[idx] = 3;
        else if (t < 0.8) heights[idx] = 4;
        else heights[idx] = 5;
      } else if (heightProfile === 'terraced') {
        const cx = width * 0.5;
        const cz = depth * 0.5;
        const d = Math.hypot(x - cx, z - cz) / Math.max(width, depth);
        if (d < 0.18) heights[idx] = 2;
        else if (d < 0.34) heights[idx] = 1;
        else heights[idx] = 0;
      } else if (heightProfile === 'canal') {
        const distCenter = Math.abs(x - width * 0.5);
        heights[idx] = distCenter < 3 ? 0 : 1;
      } else if (heightProfile === 'ring') {
        const cx = width * 0.5;
        const cz = depth * 0.5;
        const d = Math.hypot(x - cx, z - cz);
        heights[idx] = d > width * 0.36 ? 1 : 0;
      }
    }
  }

  // 2. Rasterize paths (Bresenham-like thick line)
  for (const path of paths) {
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i];
      const b = path[i + 1];
      const steps = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y), 1) * 2;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const px = Math.round(a.x + (b.x - a.x) * t);
        const pz = Math.round(a.y + (b.y - a.y) * t);
        for (let oz = -1; oz <= 1; oz++) {
          for (let ox = -1; ox <= 1; ox++) {
            const nx = px + ox;
            const nz = pz + oz;
            if (nx >= 0 && nx < width && nz >= 0 && nz < depth) {
              const idx = nz * width + nx;
              protectedWalkable[idx] = 1;
              if (ox === 0 && oz === 0) {
                roadMask[idx] = 1;
              }
            }
          }
        }
      }
    }
  }

  // 3. Protect zone footprints
  for (const zone of zones) {
    const r = Math.max(1, Math.ceil(zone.radius));
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dz * dz > r * r + 1) continue;
        const nx = Math.round(zone.x) + dx;
        const nz = Math.round(zone.z) + dz;
        if (nx >= 0 && nx < width && nz >= 0 && nz < depth) {
          protectedWalkable[nz * width + nx] = 1;
        }
      }
    }
  }

  return {
    width,
    depth,
    heights,
    terrain: heights.slice(),
    owners: new Int32Array(total),
    protectedWalkable,
    roadMask,
    alley: new Uint8Array(total),
    keepClear: new Uint8Array(total),
    stairCells: new Uint8Array(total),
    reservedFaces: new Uint8Array(total * 4),
  };
}

// ---------------------------------------------------------------------------
// The hill
// ---------------------------------------------------------------------------

/**
 * Raises the hill.
 *
 * The reference builds a cone: the further a cell is from the peak, the lower
 * it sits, and the farthest corner of the map reaches street level. `slope`
 * scales how fast the ground falls away.
 */
export function applyConeHill(
  c: ConstraintGrid,
  peakX: number,
  peakZ: number,
  slope: number,
): void {
  const { width, depth, heights } = c;
  let reach = 0;
  const corners: [number, number][] = [
    [0, 0],
    [width - 1, 0],
    [0, depth - 1],
    [width - 1, depth - 1],
  ];
  for (const [cx, cz] of corners) {
    reach = Math.max(reach, Math.hypot(peakX - cx, peakZ - cz));
  }
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const d = Math.hypot(x - peakX, z - peakZ);
      const rise = Math.max(0, reach - d) * slope;
      if (rise <= 0) continue;
      heights[z * width + x] += Math.floor(rise);
    }
  }
}

// ---------------------------------------------------------------------------
// The painted zones
// ---------------------------------------------------------------------------

export const ZONE_AUTO = 0;
export const ZONE_PLAZA = 1;
export const ZONE_STREET = 2;
export const ZONE_LOW = 3;
export const ZONE_TALL = 4;
export const ZONE_GARDEN = 5;
export const ZONE_EMPTY = 6;

/**
 * Applies the painted layout to the terrain.
 *
 * A plaza flattens to the lowest point of its own patch, a street becomes an
 * alley and an empty patch drops to the ground. The ring around a plaza is
 * pulled down to a single step, so a plaza is never a pit.
 */
export function applyZoneTerrain(
  c: ConstraintGrid,
  layout: Uint8Array,
  layoutTiles: { x0: number; x1: number; z0: number; z1: number }[],
): void {
  const { width, depth, heights } = c;

  for (const rect of layoutTiles) {
    let min = Number.POSITIVE_INFINITY;
    let allPlaza = true;
    for (let z = rect.z0; z < rect.z1; z++) {
      for (let x = rect.x0; x < rect.x1; x++) {
        const i = z * width + x;
        if (layout[i] !== ZONE_PLAZA) {
          allPlaza = false;
          continue;
        }
        min = Math.min(min, heights[i]);
      }
    }
    if (!allPlaza || !Number.isFinite(min)) continue;
    for (let z = rect.z0; z < rect.z1; z++) {
      for (let x = rect.x0; x < rect.x1; x++) {
        heights[z * width + x] = min;
      }
    }
    smoothPlazaRim(c, layout, rect, min);
  }

  for (let i = 0; i < layout.length; i++) {
    if (layout[i] === ZONE_EMPTY) heights[i] = 0;
    else if (layout[i] === ZONE_STREET) c.alley[i] = 1;
  }
}

/** Pulls the ring around a plaza down so the plaza is never a pit. */
function smoothPlazaRim(
  c: ConstraintGrid,
  layout: Uint8Array,
  rect: { x0: number; x1: number; z0: number; z1: number },
  plazaHeight: number,
): void {
  const { width, depth, heights } = c;
  for (let z = rect.z0 - 1; z <= rect.z1; z++) {
    for (let x = rect.x0 - 1; x <= rect.x1; x++) {
      if (x < 0 || x >= width || z < 0 || z >= depth) continue;
      const inside = x >= rect.x0 && x < rect.x1 && z >= rect.z0 && z < rect.z1;
      if (inside) continue;
      const i = z * width + x;
      if (layout[i] === ZONE_EMPTY) continue;
      const h = heights[i];
      if (h - plazaHeight > 1) heights[i] = plazaHeight + 1;
      else if (plazaHeight - h > 1) heights[i] = plazaHeight - 1;
    }
  }
}
