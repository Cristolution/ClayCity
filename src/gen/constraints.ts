import type { HeightProfile, Vec2, ZoneDef } from '../core/types.ts';

export interface ConstraintGrid {
  width: number;
  depth: number;
  protectedWalkable: Uint8Array; // 1 = must stay walkable/open (paths & zones)
  roadMask: Uint8Array; // 1 = road spline cell
  baseHeight: Int16Array; // terrain terrace height in integer meters
}

export function buildConstraints(
  width: number,
  depth: number,
  heightProfile: HeightProfile,
  zones: ZoneDef[],
  paths: Vec2[][],
): ConstraintGrid {
  const total = width * depth;
  const protectedWalkable = new Uint8Array(total);
  const roadMask = new Uint8Array(total);
  const baseHeight = new Int16Array(total);

  // 1. Height profile
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const idx = z * width + x;
      if (heightProfile === 'flat') {
        baseHeight[idx] = 0;
      } else if (heightProfile === 'hillside') {
        // Five terraces rising from south (z = depth-1) to north (z = 0): 0, 1, 3, 4, 5
        const t = 1 - z / Math.max(1, depth - 1);
        if (t < 0.2) baseHeight[idx] = 0;
        else if (t < 0.4) baseHeight[idx] = 1;
        else if (t < 0.6) baseHeight[idx] = 3;
        else if (t < 0.8) baseHeight[idx] = 4;
        else baseHeight[idx] = 5;
      } else if (heightProfile === 'terraced') {
        const cx = width * 0.5;
        const cz = depth * 0.5;
        const d = Math.hypot(x - cx, z - cz) / Math.max(width, depth);
        if (d < 0.18) baseHeight[idx] = 2;
        else if (d < 0.34) baseHeight[idx] = 1;
        else baseHeight[idx] = 0;
      } else if (heightProfile === 'canal') {
        const distCenter = Math.abs(x - width * 0.5);
        baseHeight[idx] = distCenter < 3 ? 0 : 1;
      } else if (heightProfile === 'ring') {
        const cx = width * 0.5;
        const cz = depth * 0.5;
        const d = Math.hypot(x - cx, z - cz);
        baseHeight[idx] = d > width * 0.36 ? 1 : 0;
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
              if (Math.abs(ox) <= 0 && Math.abs(oz) <= 0) {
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

  return { width, depth, protectedWalkable, roadMask, baseHeight };
}
