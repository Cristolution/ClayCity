import { tileKey } from '../../core/serialization.ts';
import type { TilePlacement, Vec3 } from '../../core/types.ts';
import type { WorldState } from '../../core/world.ts';
import { placementIdFromMarker } from './catalog.ts';

export interface PlacementRay {
  hit: boolean;
  dist?: number;
  point?: Vec3;
  /** The solid tile the ray landed on. */
  tile?: TilePlacement;
  /** Where a new piece goes: the free cell against the face that was hit. */
  placePos?: Vec3;
  /** The placed piece the ray passed through, if any. */
  marker?: TilePlacement;
}

/**
 * The creative mode's own raycast.
 *
 * It walks the tile grid like the ordinary raycast does, but a cell holding a
 * placed piece - a vehicle, a gun display, a prop - is not a wall: the ray
 * passes through it and remembers it, so the cursor can still pick the piece
 * up while the piece itself never blocks the shot at the ground behind it.
 */
export function raycastPlacement(
  world: WorldState,
  origin: Vec3,
  dir: Vec3,
  maxDist = 120,
): PlacementRay {
  const step = 0.08;
  let prevGx = Math.floor(origin.x);
  let prevGy = Math.floor(origin.y);
  let prevGz = Math.floor(origin.z);
  let marker: TilePlacement | undefined;

  for (let d = 0.1; d <= maxDist; d += step) {
    const px = origin.x + dir.x * d;
    const py = origin.y + dir.y * d;
    const pz = origin.z + dir.z * d;

    if (py <= 0) {
      const gx = Math.floor(px);
      const gz = Math.floor(pz);
      return {
        hit: true,
        dist: d,
        point: { x: px, y: 0, z: pz },
        placePos: { x: gx, y: 0, z: gz },
        marker,
      };
    }

    const gx = Math.floor(px);
    const gy = Math.floor(py);
    const gz = Math.floor(pz);
    const t = world.grid.tiles.get(tileKey(gx, gy, gz));
    if (t) {
      if (placementIdFromMarker(t.tileId)) {
        if (!marker) marker = t;
      } else {
        const nx = prevGx - gx;
        const ny = prevGy - gy;
        const nz = prevGz - gz;
        const normal: Vec3 =
          Math.abs(nx) + Math.abs(ny) + Math.abs(nz) === 1
            ? { x: nx, y: ny, z: nz }
            : { x: 0, y: 1, z: 0 };
        return {
          hit: true,
          dist: d,
          point: { x: px, y: py, z: pz },
          tile: t,
          placePos: {
            x: gx + normal.x,
            y: Math.max(0, gy + normal.y),
            z: gz + normal.z,
          },
          marker,
        };
      }
    }

    prevGx = gx;
    prevGy = gy;
    prevGz = gz;
  }

  return { hit: false, dist: maxDist, marker };
}

/** The cell key a placed piece is filed under. */
export function cellKey(x: number, z: number): string {
  return `${Math.round(x)},${Math.round(z)}`;
}
