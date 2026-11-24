import { tileKey } from '../core/serialization.ts';
import type { DataRegistry } from '../core/data_registry.ts';
import type { WorldTileGrid, ZoneDef } from '../core/types.ts';

export interface ValidationResult {
  valid: boolean;
  reachableCount: number;
  disconnectedZones: string[];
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
  let highest = 0;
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
      highest = Math.max(highest, y + 0.5);
    } else if (def.collision === 'slab') {
      highest = Math.max(highest, y + 0.35);
    } else if (def.collision === 'low_wall') {
      highest = Math.max(highest, y + 0.9);
    } else if (def.walkableTop) {
      highest = Math.max(highest, y + 1);
    }
  }
  return highest;
}

/**
 * Flood-fills across the generated world from the primary spawn (or center)
 * allowing step changes <= 1.25 m (or ladder/stair columns) to guarantee all zones
 * are mutually reachable.
 */
export function validateWorldConnectivity(
  grid: WorldTileGrid,
  registry: DataRegistry,
  zones: ZoneDef[],
): ValidationResult {
  const { width, depth } = grid;
  const heights = new Float32Array(width * depth);
  const hasLadder = new Uint8Array(width * depth);

  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const idx = z * width + x;
      heights[idx] = getColumnWalkHeight(grid, registry, x, z);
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
    const ch = heights[idx];

    for (const [dx, dz] of dirs) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx < 0 || nx >= width || nz < 0 || nz >= depth) continue;
      const nIdx = nz * width + nx;
      if (visited[nIdx]) continue;

      const nh = heights[nIdx];
      const diff = Math.abs(nh - ch);
      // Reachable if step <= 1.25 m (vault/stairs) or adjacent to a climbable ladder
      if (diff <= 1.25 || hasLadder[idx] === 1 || hasLadder[nIdx] === 1) {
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
