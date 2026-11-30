import { clamp } from '../core/math.ts';
import type { TileDefinition, TilePlacement, Vec3 } from '../core/types.ts';
import { HASH_PROP, type WorldState } from '../core/world.ts';

export interface TileRayHit {
  hit: boolean;
  dist: number;
  point?: Vec3;
  tile?: TilePlacement;
  placePos?: Vec3;
  normal?: Vec3;
}

/**
 * The walkable top of a tile, in world units above the tile's base.
 *
 * A roof slab is 0.35 m thick and the road tarmac is only 0.06 m, but both
 * are declared as `slab` collision. Resolving them to the same height put a
 * 0.35 m lip on the road: anything standing on the tarmac floated 29 cm
 * above it, and the RTS base buildings were placed on the wrong level.
 * The collision height has to match the mesh.
 */
function tileTopY(def: TileDefinition, y: number): number {
  if (def.collision === 'solid') return y + 1;
  if (def.collision === 'slab') return y + (def.meshKind.startsWith('road') ? 0.06 : 0.35);
  if (def.collision === 'low_wall') return y + (def.id === 'railing' ? 0.9 : 0.85);
  if (def.collision === 'arch') return y + 1;
  return -1;
}

/**
 * Computes local stair elevation [0..1] inside a 1x1 cell rotated by rotY * 90 deg.
 * rotY=0 ascends toward -Z; rotY=1 toward -X; rotY=2 toward +Z; rotY=3 toward +X.
 */
export function getStairHeightInCell(fx: number, fz: number, rotY: number): number {
  const r = ((rotY % 4) + 4) % 4;
  let t = 0;
  if (r === 0) t = 1 - fz;
  else if (r === 1) t = 1 - fx;
  else if (r === 2) t = fz;
  else t = fx;
  return clamp(t, 0.05, 1.0);
}

/**
 * Returns the solid top Y of any tile overlapping world (x, z) that is at or below maxCheckY.
 */
export function getSupportYAt(
  world: WorldState,
  x: number,
  z: number,
  maxCheckY: number,
): number {
  const gx = Math.floor(x);
  const gz = Math.floor(z);
  const fx = x - gx;
  const fz = z - gz;
  let bestY = 0; // infinite ground plane at y = 0

  const topLimit = Math.min(world.grid.maxHeight + 5, Math.ceil(maxCheckY) + 1);
  for (let y = 0; y <= topLimit; y++) {
    const t = world.getTileAt(gx, y, gz);
    if (!t) continue;
    const def = world.registry.getTile(t.tileId);
    if (!def) continue;

    let topY = tileTopY(def, y);
    if (def.collision === 'stairs') {
      topY = y + getStairHeightInCell(fx, fz, t.rotY);
    }

    if (topY > bestY && topY <= maxCheckY + 0.62) {
      bestY = topY;
    }
  }
  return bestY;
}

/**
 * Checks if a column (gx, gy, gz) has a climbable ladder at actor feet/torso height.
 */
export function isLadderAt(world: WorldState, x: number, y: number, z: number): boolean {
  const gx = Math.floor(x);
  const gy = Math.floor(y + 0.4);
  const gz = Math.floor(z);
  for (let dy = -1; dy <= 1; dy++) {
    const t = world.getTileAt(gx, gy + dy, gz);
    if (t && world.registry.getTile(t.tileId)?.climbable) return true;
  }
  // Also check immediate adjacent cells within 0.45m
  const checks = [
    [0.45, 0],
    [-0.45, 0],
    [0, 0.45],
    [0, -0.45],
  ];
  for (const [ox, oz] of checks) {
    const t = world.getTileAt(Math.floor(x + ox), gy, Math.floor(z + oz));
    if (t && world.registry.getTile(t.tileId)?.climbable) return true;
  }
  return false;
}

/**
 * True when the cell blocks horizontal movement at any body height.
 */
export function isCellBlocked(
  world: WorldState,
  gx: number,
  gy: number,
  gz: number,
): boolean {
  const t = world.getTileAt(gx, gy, gz);
  if (!t) return false;
  const def = world.registry.getTile(t.tileId);
  if (!def) return false;
  return def.collision !== 'none' && def.collision !== 'ladder';
}

export interface LadderInfo {
  /** Direction from the ladder cell towards the wall it is fixed to. */
  wallX: number;
  wallZ: number;
  /** World position of the wall face the ladder hangs on. */
  faceX: number;
  faceZ: number;
  /** Centre of the wall cell, where the actor steps off at the top. */
  topStandX: number;
  topStandZ: number;
  /** Lowest climbable height in the column. */
  bottomY: number;
  /** Height of the surface at the top of the ladder. */
  topY: number;
}

/**
 * Which face of a cell carries the wall, for each rotation.
 *
 * The ladder tile declares its sockets with `nz: wall`, so at rotation 0 the
 * wall is on the -Z face; each quarter turn moves it round.
 */
const LADDER_WALL_FACE: [number, number][] = [
  [0, -1],
  [-1, 0],
  [0, 1],
  [1, 0],
];

/**
 * Finds the ladder the actor is standing at or next to, together with the
 * wall it is fixed to and the extent of its climbable column.
 */
export function findLadder(
  world: WorldState,
  x: number,
  y: number,
  z: number,
): LadderInfo | null {
  const gy = Math.floor(y + 0.4);
  const columns: [number, number][] = [
    [Math.floor(x), Math.floor(z)],
    [Math.floor(x + 0.45), Math.floor(z)],
    [Math.floor(x - 0.45), Math.floor(z)],
    [Math.floor(x), Math.floor(z + 0.45)],
    [Math.floor(x), Math.floor(z - 0.45)],
  ];

  for (const [cx, cz] of columns) {
    let seed = -1;
    let seedRot = 0;
    for (let dy = -1; dy <= 1; dy++) {
      const t = world.getTileAt(cx, gy + dy, cz);
      if (t && world.registry.getTile(t.tileId)?.climbable) {
        seed = gy + dy;
        seedRot = t.rotY;
        break;
      }
    }
    if (seed < 0) continue;

    // The rotation says which face carries the wall. Trust it when that face
    // is actually solid; otherwise fall back to whichever neighbour is the
    // tallest solid cell, which is the wall the ladder was cut into.
    let wallX = 0;
    let wallZ = 0;
    const preferred = LADDER_WALL_FACE[((seedRot % 4) + 4) % 4];
    if (isCellBlocked(world, cx + preferred[0], seed, cz + preferred[1])) {
      wallX = preferred[0];
      wallZ = preferred[1];
    } else {
      let bestTop = -Infinity;
      for (const [dx, dz] of LADDER_WALL_FACE) {
        if (!isCellBlocked(world, cx + dx, seed, cz + dz)) continue;
        const top = getSupportYAt(world, cx + dx + 0.5, cz + dz + 0.5, seed + 1);
        if (top > bestTop) {
          bestTop = top;
          wallX = dx;
          wallZ = dz;
        }
      }
    }
    if (wallX === 0 && wallZ === 0) {
      // A ladder with no wall beside it still works; put the wall behind it.
      wallX = 0;
      wallZ = -1;
    }

    // The climbable column extends as far as climbable tiles do.
    let top = seed;
    while (true) {
      const t = world.getTileAt(cx, top + 1, cz);
      if (!t || !world.registry.getTile(t.tileId)?.climbable) break;
      top += 1;
    }
    let bottom = seed;
    while (true) {
      const t = world.getTileAt(cx, bottom - 1, cz);
      if (!t || !world.registry.getTile(t.tileId)?.climbable) break;
      bottom -= 1;
    }

    return {
      wallX,
      wallZ,
      faceX: cx + (wallX === 1 ? 1 : wallX === -1 ? 0 : 0.5),
      faceZ: cz + (wallZ === 1 ? 1 : wallZ === -1 ? 0 : 0.5),
      topStandX: cx + wallX + 0.5,
      topStandZ: cz + wallZ + 0.5,
      bottomY: bottom,
      topY: top + 1,
    };
  }
  return null;
}

/**
 * Returns true if the 1x1 cell at (gx, gy, gz) blocks horizontal passage at bodyY.
 */
function isTileBlockingAtHeight(
  world: WorldState,
  gx: number,
  gy: number,
  gz: number,
  footY: number,
  actorHeight: number,
  localX: number,
  localZ: number,
): { blocks: boolean; topY: number } {
  const t = world.getTileAt(gx, gy, gz);
  if (!t) return { blocks: false, topY: 0 };
  const def = world.registry.getTile(t.tileId);
  if (!def || def.collision === 'none' || def.collision === 'ladder') {
    return { blocks: false, topY: 0 };
  }

  let topY = gy + 1;
  let bottomY = gy;

  if (def.collision === 'arch') {
    // Arch is passable underneath up to gy + 0.82
    bottomY = gy + 0.82;
    topY = gy + 1.0;
  } else if (def.collision === 'slab' || def.collision === 'low_wall') {
    topY = tileTopY(def, gy);
  } else if (def.collision === 'stairs') {
    topY = gy + getStairHeightInCell(localX, localZ, t.rotY);
  }

  // Does actor vertical span [footY, footY + actorHeight] overlap [bottomY, topY]?
  if (footY + actorHeight <= bottomY + 0.02 || footY >= topY - 0.02) {
    return { blocks: false, topY };
  }
  return { blocks: true, topY };
}

export interface MoveCollisionResult {
  hitWall: boolean;
  normalX: number;
  normalZ: number;
}

/**
 * Resolves horizontal capsule-vs-tile AABB collision with smooth stair/curb auto-stepping.
 */
export function moveAndCollideXZ(
  world: WorldState,
  pos: Vec3,
  dx: number,
  dz: number,
  radius: number,
  height: number,
  stepUpLimit = 0.55,
): MoveCollisionResult {
  let hitWall = false;
  let normalX = 0;
  let normalZ = 0;

  const tryStepAxis = (stepX: number, stepZ: number) => {
    const nextX = pos.x + stepX;
    const nextZ = pos.z + stepZ;

    const minGx = Math.floor(nextX - radius);
    const maxGx = Math.floor(nextX + radius);
    const minGz = Math.floor(nextZ - radius);
    const maxGz = Math.floor(nextZ + radius);
    const minGy = Math.max(0, Math.floor(pos.y));
    const maxGy = Math.floor(pos.y + height);

    let blocked = false;
    let highestStepCandidate = pos.y;

    for (let gy = minGy; gy <= maxGy; gy++) {
      for (let gz = minGz; gz <= maxGz; gz++) {
        for (let gx = minGx; gx <= maxGx; gx++) {
          const lx = clamp(nextX - gx, 0.01, 0.99);
          const lz = clamp(nextZ - gz, 0.01, 0.99);
          const info = isTileBlockingAtHeight(world, gx, gy, gz, pos.y, height, lx, lz);
          if (!info.blocks) continue;

          // Circle vs unit square [gx, gx+1] x [gz, gz+1]
          const closestX = clamp(nextX, gx, gx + 1);
          const closestZ = clamp(nextZ, gz, gz + 1);
          const distSq = (nextX - closestX) ** 2 + (nextZ - closestZ) ** 2;
          if (distSq < radius * radius) {
            if (info.topY - pos.y <= stepUpLimit && info.topY > highestStepCandidate) {
              highestStepCandidate = info.topY;
            } else {
              blocked = true;
            }
          }
        }
      }
    }

    if (!blocked) {
      pos.x = nextX;
      pos.z = nextZ;
      if (highestStepCandidate > pos.y) {
        pos.y = highestStepCandidate;
      }
      return;
    }

    // Push out along colliding cells
    pos.x = nextX;
    pos.z = nextZ;
    for (let iter = 0; iter < 2; iter++) {
      for (let gy = minGy; gy <= maxGy; gy++) {
        for (let gz = minGz; gz <= maxGz; gz++) {
          for (let gx = minGx; gx <= maxGx; gx++) {
            const lx = clamp(pos.x - gx, 0.01, 0.99);
            const lz = clamp(pos.z - gz, 0.01, 0.99);
            const info = isTileBlockingAtHeight(world, gx, gy, gz, pos.y, height, lx, lz);
            if (!info.blocks) continue;
            if (info.topY - pos.y <= stepUpLimit) continue;

            const closestX = clamp(pos.x, gx, gx + 1);
            const closestZ = clamp(pos.z, gz, gz + 1);
            const vx = pos.x - closestX;
            const vz = pos.z - closestZ;
            const dSq = vx * vx + vz * vz;
            if (dSq < radius * radius) {
              hitWall = true;
              const d = Math.sqrt(dSq);
              if (d > 1e-5) {
                const push = radius - d;
                const nx = vx / d;
                const nz = vz / d;
                normalX += nx;
                normalZ += nz;
                pos.x += nx * push;
                pos.z += nz * push;
              } else {
                // Inside cell center fallback
                pos.x -= stepX;
                pos.z -= stepZ;
              }
            }
          }
        }
      }
    }
  };

  tryStepAxis(dx, 0);
  tryStepAxis(0, dz);

  const nLen = Math.hypot(normalX, normalZ);
  if (nLen > 1e-4) {
    normalX /= nLen;
    normalZ /= nLen;
  }
  return { hitWall, normalX, normalZ };
}

export function getPropFootprintRadius(kind: string): number {
  if (kind === 'hq' || kind === 'war_factory') return 1.85;
  if (kind === 'supply_center' || kind === 'barracks') return 1.45;
  if (kind === 'turret' || kind === 'tower') return 0.9;
  return 0;
}

/** The widest building footprint, so a search can cover them all at once. */
const MAX_PROP_FOOTPRINT_RADIUS = 1.85;

/**
 * Pushes actors & vehicles cleanly out of solid RTS buildings and defense towers
 * so units never walk inside building geometry and become trapped.
 */
export function resolvePropCollisionsXZ(
  world: WorldState,
  pos: Vec3,
  actorRadius: number,
): boolean {
  let pushed = false;
  // The buildings nearby, found through the spatial hash instead of by
  // walking every prop in the world.
  const hash = world.hash;
  hash.refresh(world);
  const n = hash.query(pos.x, pos.z, MAX_PROP_FOOTPRINT_RADIUS + actorRadius);
  // The pushes add up, so the props have to be visited in the world's order.
  hash.sortResults();
  for (let i = 0; i < n; i++) {
    if (hash.resultKind[i] !== HASH_PROP) continue;
    const prop = world.props[hash.resultIndex[i]];
    if (!prop.active) continue;
    const propRadius = getPropFootprintRadius(prop.kind);
    if (propRadius <= 0) continue;
    if (Math.abs(pos.y - prop.position.y) > 2.2) continue;

    const minDist = propRadius + actorRadius;
    const dx = pos.x - prop.position.x;
    const dz = pos.z - prop.position.z;
    const dSq = dx * dx + dz * dz;
    if (dSq < minDist * minDist) {
      const d = Math.sqrt(dSq);
      if (d > 1e-4) {
        const push = minDist - d;
        pos.x += (dx / d) * push;
        pos.z += (dz / d) * push;
      } else {
        pos.x += minDist;
      }
      pushed = true;
    }
  }
  return pushed;
}

/**
 * Finds highest safe ground Y at (x, z) searching downward from sky.
 */
export function findSafeGroundY(world: WorldState, x: number, z: number): number {
  const gx = Math.floor(x);
  const gz = Math.floor(z);
  const fx = x - gx;
  const fz = z - gz;
  let highest = 0;
  for (let y = 0; y <= world.grid.maxHeight + 5; y++) {
    const t = world.getTileAt(gx, y, gz);
    if (!t) continue;
    const def = world.registry.getTile(t.tileId);
    if (!def) continue;
    if (def.collision === 'stairs') highest = Math.max(highest, y + getStairHeightInCell(fx, fz, t.rotY));
    else {
      const top = tileTopY(def, y);
      if (top > 0) highest = Math.max(highest, top);
      else if (def.walkableTop) highest = Math.max(highest, y + 1);
    }
  }
  return highest;
}

/**
 * Raycasts against placed tiles and the y=0 ground plane for Creative/Editor & hitscan weapons.
 *
 * The ray is walked cell by cell with an Amanatides & Woo voxel traversal
 * rather than sampled at a fixed 8 cm: a 65 m ray crosses about 65 cells
 * instead of 812 samples, and every cell is visited exactly once.
 *
 * The march this replaces reported the *sample* it stopped on, so the sample
 * grid is kept: a cell is only a hit if one of the old samples would have
 * landed inside it, and the distance reported is that sample. A cell the ray
 * only clips through a corner is still skipped, exactly as before.
 */
export function raycastTiles(
  world: WorldState,
  origin: Vec3,
  dir: Vec3,
  maxDist = 120,
): TileRayHit {
  const dx = dir.x;
  const dy = dir.y;
  const dz = dir.z;

  let gx = Math.floor(origin.x);
  let gy = Math.floor(origin.y);
  let gz = Math.floor(origin.z);

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

  const deltaX = stepX !== 0 ? 1 / Math.abs(dx) : Infinity;
  const deltaY = stepY !== 0 ? 1 / Math.abs(dy) : Infinity;
  const deltaZ = stepZ !== 0 ? 1 / Math.abs(dz) : Infinity;

  // Distance along the ray at which the ray leaves the current cell in each axis.
  let nextX = stepX !== 0 ? (stepX > 0 ? gx + 1 - origin.x : origin.x - gx) * deltaX : Infinity;
  let nextY = stepY !== 0 ? (stepY > 0 ? gy + 1 - origin.y : origin.y - gy) * deltaY : Infinity;
  let nextZ = stepZ !== 0 ? (stepZ > 0 ? gz + 1 - origin.z : origin.z - gz) * deltaZ : Infinity;

  // The sample grid the march used: 10 cm out, then every 8 cm.
  const SAMPLE_FIRST = 0.1;
  const SAMPLE_STEP = 0.08;
  const SAMPLE_INV = 12.5;

  // The first sample at or after the ray reaches the ground plane.
  const groundT = origin.y <= 0 ? 0 : dy < 0 ? -origin.y / dy : Infinity;
  const groundN =
    groundT === Infinity
      ? Infinity
      : Math.max(0, Math.ceil((groundT - SAMPLE_FIRST) * SAMPLE_INV));

  // The cell the previous sample landed in, which gives the face normal.
  let prevX = gx;
  let prevY = gy;
  let prevZ = gz;

  let t = 0;

  for (;;) {
    const tExit = Math.min(nextX, nextY, nextZ);

    // The first sample that falls inside this cell.
    let n = Math.ceil((t - SAMPLE_FIRST) * SAMPLE_INV);
    if (n < 0) n = 0;
    let dSample = SAMPLE_FIRST + SAMPLE_STEP * n;
    if (dSample < t) {
      n += 1;
      dSample = SAMPLE_FIRST + SAMPLE_STEP * n;
    }

    if (dSample < tExit && dSample <= maxDist) {
      // The march would have sampled in here, so this is a cell it saw.
      if (n >= groundN) {
        const dg = SAMPLE_FIRST + SAMPLE_STEP * groundN;
        const px = origin.x + dx * dg;
        const pz = origin.z + dz * dg;
        return {
          hit: true,
          dist: dg,
          point: { x: px, y: 0, z: pz },
          placePos: { x: Math.floor(px), y: 0, z: Math.floor(pz) },
          normal: { x: 0, y: 1, z: 0 },
        };
      }

      const tile = world.getTileAt(gx, gy, gz);
      if (tile) {
        const nx = prevX - gx;
        const ny = prevY - gy;
        const nz = prevZ - gz;
        const normal: Vec3 =
          Math.abs(nx) + Math.abs(ny) + Math.abs(nz) === 1
            ? { x: nx, y: ny, z: nz }
            : { x: 0, y: 1, z: 0 };
        return {
          hit: true,
          dist: dSample,
          point: {
            x: origin.x + dx * dSample,
            y: origin.y + dy * dSample,
            z: origin.z + dz * dSample,
          },
          tile,
          placePos: { x: gx + normal.x, y: Math.max(0, gy + normal.y), z: gz + normal.z },
          normal,
        };
      }

      prevX = gx;
      prevY = gy;
      prevZ = gz;
    }

    if (tExit > maxDist) break;

    if (nextX <= nextY && nextX <= nextZ) {
      gx += stepX;
      nextX += deltaX;
    } else if (nextY <= nextZ) {
      gy += stepY;
      nextY += deltaY;
    } else {
      gz += stepZ;
      nextZ += deltaZ;
    }
    t = tExit;
  }

  return { hit: false, dist: maxDist };
}
