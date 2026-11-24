import { tileKey } from '../core/serialization.ts';
import type { DataRegistry } from '../core/data_registry.ts';
import type { WorldTileGrid, ZoneDef } from '../core/types.ts';

export interface ValidationResult {
  valid: boolean;
  reachableCount: number;
  disconnectedZones: string[];
}

/**
 * How tall a step the player can take.
 *
 * The character vaults a one metre step, catches a two metre wall and pulls
 * itself over it, so two metres is the limit of a free climb. Anything
 * higher needs a ladder, which the flood below treats as a door.
 */
export const CLIMB_LIMIT = 2;

/**
 * The walkable surface of a column.
 *
 * `low` is the lowest surface the column offers and `high` the highest one.
 * A plain column of cubes has a single surface, but a stair cell is a ramp:
 * its surface climbs from one end of the cell to the other, so the cell
 * connects to whatever stands at either end of the flight.
 */
export interface ColumnSurface {
  low: number;
  high: number;
}

/**
 * Computes the walkable surface of the column at (x, z).
 */
export function getColumnSurface(
  grid: WorldTileGrid,
  registry: DataRegistry,
  x: number,
  z: number,
): ColumnSurface {
  let solid = 0;
  let rampLow = Number.POSITIVE_INFINITY;
  let rampHigh = Number.NEGATIVE_INFINITY;
  for (let y = 0; y < grid.maxHeight + 4; y++) {
    const t = grid.tiles.get(tileKey(x, y, z));
    if (!t) continue;
    const def = registry.getTile(t.tileId);
    if (!def) continue;
    if (def.collision === 'arch') {
      // Passable under the arch at ground/floor level, walkable on top too
      continue;
    }
    if (def.collision === 'stairs') {
      rampLow = Math.min(rampLow, y + 0.05);
      rampHigh = Math.max(rampHigh, y + 1);
    } else if (def.collision === 'slab') {
      solid = Math.max(solid, y + 0.35);
    } else if (def.collision === 'low_wall') {
      solid = Math.max(solid, y + 0.9);
    } else if (def.walkableTop) {
      solid = Math.max(solid, y + 1);
    }
  }
  if (rampHigh === Number.NEGATIVE_INFINITY) return { low: solid, high: solid };
  return { low: Math.min(solid, rampLow), high: Math.max(solid, rampHigh) };
}

/**
 * Computes highest walkable surface Y at integer column (x, z).
 */
export function getColumnWalkHeight(
  grid: WorldTileGrid,
  registry: DataRegistry,
  x: number,
  z: number,
): number {
  return getColumnSurface(grid, registry, x, z).high;
}

/**
 * Flood-fills across the generated world from the primary spawn (or center),
 * stepping up and down by at most one climb limit, or crossing a ladder.
 */
export function validateWorldConnectivity(
  grid: WorldTileGrid,
  registry: DataRegistry,
  zones: ZoneDef[],
): ValidationResult {
  const { width, depth } = grid;
  const low = new Float32Array(width * depth);
  const high = new Float32Array(width * depth);
  const hasLadder = new Uint8Array(width * depth);

  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const idx = z * width + x;
      const surface = getColumnSurface(grid, registry, x, z);
      low[idx] = surface.low;
      high[idx] = surface.high;
      for (let y = 0; y < grid.maxHeight + 4; y++) {
        const t = grid.tiles.get(tileKey(x, y, z));
        if (t && registry.getTile(t.tileId)?.climbable) {
          hasLadder[idx] = 1;
        }
      }
    }
  }

  const startZone = zones.find((z) => z.kind === 'spawn_a') ?? zones[0];
  const sx = startZone ? Math.max(0, Math.min(width - 1, Math.round(startZone.x))) : Math.floor(width / 2);
  const sz = startZone ? Math.max(0, Math.min(depth - 1, Math.round(startZone.z))) : Math.floor(depth / 2);

  const visited = new Uint8Array(width * depth);
  const queue: number[] = [sz * width + sx];
  visited[sz * width + sx] = 1;
  let reachableCount = 0;

  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  while (queue.length > 0) {
    const idx = queue.pop()!;
    reachableCount++;
    const cx = idx % width;
    const cz = Math.floor(idx / width);

    for (const [dx, dz] of dirs) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx < 0 || nx >= width || nz < 0 || nz >= depth) continue;
      const nIdx = nz * width + nx;
      if (visited[nIdx]) continue;

      // The two columns have to be within a climb of each other, measured
      // from the lowest surface of one to the highest surface of the other.
      const gap = Math.max(0, high[nIdx] - low[idx], high[idx] - low[nIdx]);
      // Reachable if the step is within the climb limit or a ladder stands
      // in either column.
      if (gap <= CLIMB_LIMIT || hasLadder[idx] === 1 || hasLadder[nIdx] === 1) {
        visited[nIdx] = 1;
        queue.push(nIdx);
      }
    }
  }

  const disconnectedZones: string[] = [];
  for (const zone of zones) {
    const zx = Math.max(0, Math.min(width - 1, Math.round(zone.x)));
    const zz = Math.max(0, Math.min(depth - 1, Math.round(zone.z)));
    let zoneOk = visited[zz * width + zx] === 1;
    if (!zoneOk) {
      // Check within zone radius
      for (let dz = -1; dz <= 1 && !zoneOk; dz++) {
        for (let dx = -1; dx <= 1 && !zoneOk; dx++) {
          const tx = Math.max(0, Math.min(width - 1, zx + dx));
          const tz = Math.max(0, Math.min(depth - 1, zz + dz));
          if (visited[tz * width + tx] === 1) zoneOk = true;
        }
      }
    }
    if (!zoneOk) disconnectedZones.push(zone.id);
  }

  return {
    valid: disconnectedZones.length === 0 && reachableCount >= Math.floor(width * depth * 0.25),
    reachableCount,
    disconnectedZones,
  };
}
