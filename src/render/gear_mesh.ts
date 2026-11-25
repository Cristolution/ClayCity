import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { GearDefinition, Vec3 } from '../core/types.ts';
import { clayParts, type ClayParts } from './kit_mesh.ts';
import { ClayMaterialLibrary } from './materials.ts';

/**
 * The weapon meshes.
 *
 * Every gun is built from boxes and cylinders, flat shaded, with no textures
 * and no UVs, and every gun has its **origin at the grip** - the point the
 * right hand holds - with the barrel running forward along +Z. The parts are
 * named after the clay material they wear: `Body`, `Accent`, `Dark`, `Trim`
 * and `Barrel`.
 *
 * The silhouettes are the point: a shotgun is fat and short with a ribbed
 * forend, a sniper is long with a fat objective bell and a bipod, an SMG is
 * stubby with a straight magazine and a folding stock, a railgun is a pair of
 * rails with a coil stack down the middle.
 */

function mat(parts: ClayParts, name: 'Body' | 'Accent' | 'Dark' | 'Trim' | 'Barrel'): THREE.Material {
  switch (name) {
    case 'Accent':
      return parts.accent;
    case 'Dark':
      return parts.dark;
    case 'Trim':
      return parts.trim;
    case 'Barrel':
      return parts.barrel;
    default:
      return parts.body;
  }
}

function box(
  parts: ClayParts,
  name: 'Body' | 'Accent' | 'Dark' | 'Trim' | 'Barrel',
  w: number,
  h: number,
  d: number,
  x = 0,
  y = 0,
  z = 0,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(parts, name));
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

function tube(
  parts: ClayParts,
  name: 'Body' | 'Accent' | 'Dark' | 'Trim' | 'Barrel',
  radius: number,
  length: number,
  segments = 8,
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, length, segments),
    mat(parts, name),
  );
  mesh.name = name;
  mesh.rotation.x = Math.PI / 2;
  mesh.castShadow = true;
  return mesh;
}

/** A tube that runs along Z, placed at a point in the gun's own space. */
function tubeAt(
  parts: ClayParts,
  name: 'Body' | 'Accent' | 'Dark' | 'Trim' | 'Barrel',
  radius: number,
  length: number,
  x: number,
  y: number,
  z: number,
  segments = 8,
): THREE.Mesh {
  const mesh = tube(parts, name, radius, length, segments);
  mesh.position.set(x, y, z);
  return mesh;
}

function cone(
  parts: ClayParts,
  name: 'Body' | 'Accent' | 'Dark' | 'Trim' | 'Barrel',
  radius: number,
  length: number,
  segments = 8,
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius * 0.6, length, segments),
    mat(parts, name),
  );
  mesh.name = name;
  mesh.rotation.x = Math.PI / 2;
  mesh.castShadow = true;
  return mesh;
}

/** A raked pistol grip: the piece the hand actually holds. */
function grip(
  parts: ClayParts,
  length = 0.16,
  width = 0.05,
  depth = 0.07,
  rake = 0.22,
  z = 0.02,
): THREE.Mesh {
  const mesh = box(parts, 'Dark', width, length, depth, 0, -length * 0.5 + 0.01, z);
  mesh.rotation.x = rake;
  return mesh;
}

/** The trigger and its guard. */
function trigger(parts: ClayParts, z = 0.09): THREE.Mesh[] {
  const blade = box(parts, 'Dark', 0.012, 0.04, 0.014, 0, -0.03, z);
  const guard = box(parts, 'Trim', 0.014, 0.012, 0.07, 0, -0.062, z - 0.01);
  return [blade, guard];
}

/**
 * The gun the given weapon wears.
 *
 * Every gun shares the same recipe - a receiver, a barrel, a grip, a stock and
 * the extras the weapon calls for - so the silhouettes stay related and the
 * differences stay readable.
 */
function buildGun(gearId: string, parts: ClayParts): THREE.Group {
  const g = new THREE.Group();

  switch (gearId) {
    case 'pistol': {
      g.add(box(parts, 'Body', 0.05, 0.09, 0.26, 0, 0.05, 0.11));
      g.add(box(parts, 'Body', 0.044, 0.05, 0.24, 0, -0.005, 0.11));
      g.add(box(parts, 'Accent', 0.052, 0.016, 0.2, 0, 0.075, 0.12));
      g.add(box(parts, 'Dark', 0.03, 0.05, 0.02, 0, 0.115, 0.235));
      g.add(box(parts, 'Dark', 0.03, 0.04, 0.02, 0, 0.115, -0.005));
      g.add(grip(parts, 0.15, 0.048, 0.07, 0.2, 0.03));
      g.add(...trigger(parts, 0.05));
      break;
    }

    case 'rifle':
    case 'ak_rifle': {
      g.add(box(parts, 'Body', 0.06, 0.11, 0.36, 0, 0.05, 0.2));
      g.add(box(parts, 'Accent', 0.064, 0.028, 0.14, 0, 0.09, 0.22));
      g.add(tubeAt(parts, 'Barrel', 0.016, 0.5, 0, 0.05, 0.62));
      g.add(tubeAt(parts, 'Dark', 0.026, 0.1, 0, 0.05, 0.4));
      // The handguard: the piece the support hand wraps.
      g.add(box(parts, 'Dark', 0.05, 0.05, 0.26, 0, 0.05, 0.42));
      g.add(box(parts, 'Dark', 0.07, 0.06, 0.2, 0, 0.015, 0.42));
      g.add(box(parts, 'Trim', 0.024, 0.05, 0.03, 0, 0.11, 0.62));
      const mag = box(parts, 'Accent', 0.038, 0.19, 0.075, 0, -0.09, 0.24);
      mag.rotation.x = -0.32;
      g.add(mag);
      g.add(grip(parts, 0.17, 0.05, 0.07, 0.24, 0.04));
      g.add(...trigger(parts, 0.11));
      g.add(box(parts, 'Body', 0.05, 0.09, 0.26, 0, 0.04, -0.06));
      g.add(box(parts, 'Dark', 0.055, 0.13, 0.05, 0, 0.0, -0.17));
      break;
    }

    case 'smg': {
      g.add(box(parts, 'Body', 0.062, 0.12, 0.26, 0, 0.05, 0.14));
      g.add(box(parts, 'Accent', 0.066, 0.03, 0.1, 0, 0.09, 0.16));
      g.add(tubeAt(parts, 'Barrel', 0.014, 0.2, 0, 0.05, 0.36));
      g.add(box(parts, 'Dark', 0.05, 0.05, 0.16, 0, 0.05, 0.28));
      g.add(box(parts, 'Dark', 0.022, 0.06, 0.024, 0, 0.12, 0.25));
      const mag = box(parts, 'Accent', 0.036, 0.26, 0.06, 0, -0.12, 0.15);
      mag.rotation.x = -0.08;
      g.add(mag);
      g.add(grip(parts, 0.15, 0.05, 0.065, 0.2, 0.03));
      g.add(...trigger(parts, 0.06));
      // A folding stock: two thin rails and a pad.
      for (const sx of [-0.026, 0.026]) {
        g.add(box(parts, 'Trim', 0.012, 0.03, 0.24, sx, 0.08, -0.12));
      }
      g.add(box(parts, 'Dark', 0.07, 0.06, 0.03, 0, 0.08, -0.24));
      break;
    }

    case 'burst': {
      g.add(box(parts, 'Body', 0.06, 0.12, 0.32, 0, 0.05, 0.18));
      g.add(box(parts, 'Accent', 0.064, 0.03, 0.12, 0, 0.09, 0.2));
      g.add(tubeAt(parts, 'Barrel', 0.017, 0.42, 0, 0.05, 0.55));
      g.add(box(parts, 'Dark', 0.052, 0.052, 0.22, 0, 0.05, 0.38));
      // The burst housing: a three round drum on the side.
      const drum = tube(parts, 'Accent', 0.075, 0.05, 12);
      drum.rotation.set(Math.PI / 2, 0, 0);
      drum.position.set(0.06, 0.02, 0.14);
      g.add(drum);
      g.add(box(parts, 'Dark', 0.05, 0.05, 0.2, 0, 0.05, 0.34));
      const mag = box(parts, 'Dark', 0.036, 0.17, 0.07, 0, -0.08, 0.22);
      mag.rotation.x = -0.26;
      g.add(mag);
      g.add(grip(parts, 0.17, 0.05, 0.07, 0.24, 0.04));
      g.add(...trigger(parts, 0.1));
      g.add(box(parts, 'Body', 0.05, 0.1, 0.28, 0, 0.04, -0.08));
      g.add(box(parts, 'Trim', 0.024, 0.05, 0.03, 0, 0.12, 0.5));
      break;
    }

    case 'marksman': {
      g.add(box(parts, 'Body', 0.06, 0.11, 0.4, 0, 0.05, 0.22));
      g.add(box(parts, 'Accent', 0.064, 0.026, 0.16, 0, 0.09, 0.24));
      g.add(tubeAt(parts, 'Barrel', 0.015, 0.56, 0, 0.05, 0.68));
      g.add(box(parts, 'Dark', 0.05, 0.05, 0.3, 0, 0.05, 0.48));
      const scope = tube(parts, 'Trim', 0.032, 0.3, 10);
      scope.position.set(0, 0.15, 0.24);
      g.add(scope);
      g.add(tubeAt(parts, 'Dark', 0.042, 0.06, 0, 0.15, 0.38, 10));
      for (const sz of [0.12, 0.36]) {
        g.add(box(parts, 'Dark', 0.03, 0.05, 0.03, 0, 0.11, sz));
      }
      const mag = box(parts, 'Accent', 0.036, 0.15, 0.07, 0, -0.07, 0.24);
      mag.rotation.x = -0.2;
      g.add(mag);
      g.add(grip(parts, 0.17, 0.05, 0.07, 0.24, 0.04));
      g.add(...trigger(parts, 0.12));
      g.add(box(parts, 'Body', 0.05, 0.11, 0.3, 0, 0.05, -0.1));
      g.add(box(parts, 'Body', 0.05, 0.05, 0.14, 0, 0.11, -0.14));
      break;
    }

    case 'shotgun': {
      g.add(box(parts, 'Body', 0.062, 0.1, 0.3, 0, 0.05, 0.16));
      g.add(tubeAt(parts, 'Barrel', 0.024, 0.46, 0, 0.05, 0.52));
      // The tube magazine under the barrel.
      g.add(tubeAt(parts, 'Dark', 0.018, 0.4, 0, 0.01, 0.48));
      // The ribbed forend the support hand wraps.
      const forend = box(parts, 'Dark', 0.07, 0.06, 0.22, 0, 0.005, 0.38);
      g.add(forend);
      for (let i = 0; i < 4; i++) {
        g.add(box(parts, 'Trim', 0.074, 0.008, 0.014, 0, 0.032, 0.31 + i * 0.045));
      }
      g.add(box(parts, 'Accent', 0.066, 0.02, 0.08, 0, 0.095, 0.18));
      g.add(grip(parts, 0.17, 0.05, 0.07, 0.26, 0.04));
      g.add(...trigger(parts, 0.1));
      g.add(box(parts, 'Body', 0.055, 0.1, 0.3, 0, 0.04, -0.1));
      g.add(box(parts, 'Dark', 0.06, 0.14, 0.05, 0, -0.01, -0.23));
      break;
    }

    case 'sniper': {
      g.add(box(parts, 'Body', 0.058, 0.1, 0.44, 0, 0.04, 0.24));
      g.add(box(parts, 'Accent', 0.062, 0.024, 0.18, 0, 0.08, 0.26));
      g.add(tubeAt(parts, 'Barrel', 0.014, 0.78, 0, 0.04, 0.82));
      g.add(box(parts, 'Dark', 0.05, 0.05, 0.4, 0, 0.04, 0.52));
      // The scope: a long tube with a fat objective bell.
      const scope = tube(parts, 'Trim', 0.034, 0.42, 12);
      scope.position.set(0, 0.15, 0.26);
      g.add(scope);
      const bell = cone(parts, 'Dark', 0.052, 0.12, 12);
      bell.position.set(0, 0.15, 0.5);
      g.add(bell);
      for (const sz of [0.1, 0.42]) {
        g.add(box(parts, 'Dark', 0.03, 0.05, 0.03, 0, 0.1, sz));
      }
      // The bolt handle.
      g.add(box(parts, 'Trim', 0.09, 0.016, 0.016, 0.06, 0.07, 0.1));
      const mag = box(parts, 'Accent', 0.034, 0.13, 0.06, 0, -0.07, 0.24);
      mag.rotation.x = -0.16;
      g.add(mag);
      g.add(grip(parts, 0.17, 0.05, 0.07, 0.24, 0.04));
      g.add(...trigger(parts, 0.12));
      g.add(box(parts, 'Body', 0.05, 0.11, 0.32, 0, 0.03, -0.12));
      g.add(box(parts, 'Body', 0.05, 0.06, 0.16, 0, 0.1, -0.18));
      // The bipod.
      for (const sx of [-0.05, 0.05]) {
        const leg = box(parts, 'Trim', 0.014, 0.24, 0.014, sx, -0.11, 0.72);
        leg.rotation.z = sx > 0 ? 0.24 : -0.24;
        g.add(leg);
      }
      break;
    }

    case 'railgun': {
      g.add(box(parts, 'Body', 0.07, 0.12, 0.42, 0, 0.05, 0.22));
      g.add(box(parts, 'Accent', 0.074, 0.03, 0.2, 0, 0.09, 0.24));
      // Two rails with a coil stack between them.
      for (const sx of [-0.026, 0.026]) {
        g.add(box(parts, 'Barrel', 0.016, 0.04, 0.72, sx, 0.06, 0.7));
      }
      for (let i = 0; i < 5; i++) {
        g.add(box(parts, 'Accent', 0.07, 0.06, 0.03, 0, 0.06, 0.44 + i * 0.13));
      }
      g.add(box(parts, 'Dark', 0.05, 0.05, 0.24, 0, 0.05, 0.5));
      // The charge cell.
      const cell = tube(parts, 'Accent', 0.038, 0.16, 10);
      cell.position.set(0, -0.02, 0.3);
      g.add(cell);
      g.add(grip(parts, 0.18, 0.055, 0.075, 0.22, 0.04));
      g.add(...trigger(parts, 0.12));
      g.add(box(parts, 'Body', 0.055, 0.11, 0.3, 0, 0.04, -0.1));
      g.add(box(parts, 'Dark', 0.07, 0.16, 0.06, 0, -0.01, -0.24));
      g.add(box(parts, 'Trim', 0.03, 0.05, 0.03, 0, 0.13, 0.62));
      break;
    }

    case 'launcher': {
      // A wide tube with a stubby barrel and a fat grip.
      const tubeBody = tube(parts, 'Body', 0.075, 0.44, 12);
      tubeBody.position.set(0, 0.06, 0.3);
      g.add(tubeBody);
      const mouth = tube(parts, 'Dark', 0.082, 0.06, 12);
      mouth.position.set(0, 0.06, 0.53);
      g.add(mouth);
      const band = tube(parts, 'Accent', 0.088, 0.05, 12);
      band.position.set(0, 0.06, 0.2);
      g.add(band);
      g.add(tubeAt(parts, 'Barrel', 0.03, 0.14, 0, 0.06, 0.6, 10));
      g.add(box(parts, 'Body', 0.06, 0.09, 0.16, 0, 0.05, 0.06));
      g.add(grip(parts, 0.19, 0.06, 0.08, 0.2, 0.02));
      g.add(...trigger(parts, 0.09));
      g.add(box(parts, 'Trim', 0.02, 0.06, 0.03, 0, 0.15, 0.12));
      g.add(box(parts, 'Dark', 0.05, 0.12, 0.05, 0, -0.02, -0.06));
      break;
    }

    default: {
      g.add(box(parts, 'Body', 0.06, 0.1, 0.34, 0, 0.05, 0.18));
      g.add(tubeAt(parts, 'Barrel', 0.016, 0.4, 0, 0.05, 0.52));
      g.add(box(parts, 'Dark', 0.05, 0.05, 0.24, 0, 0.05, 0.46));
      g.add(grip(parts, 0.16, 0.05, 0.07, 0.24, 0.04));
      g.add(...trigger(parts, 0.1));
      break;
    }
  }

  return mergeGearGroup(g);
}

/**
 * Merges the pieces of a gun per clay.
 *
 * Every gun is a handful of boxes and cylinders that never move relative to
 * each other, so they can share one mesh per material. A rifle drops from
 * thirteen meshes to five, and the draw calls stop scaling with the detail.
 */
function mergeGearGroup(group: THREE.Group): THREE.Group {
  const bins = new Map<THREE.Material, THREE.Mesh[]>();
  const originals: THREE.Mesh[] = [];
  for (const child of [...group.children]) {
    if (!(child instanceof THREE.Mesh)) continue;
    if (Array.isArray(child.material)) continue;
    let bin = bins.get(child.material);
    if (!bin) {
      bin = [];
      bins.set(child.material, bin);
    }
    bin.push(child);
    originals.push(child);
  }
  if (originals.length === 0) return group;

  const prepared: THREE.BufferGeometry[][] = [];
  for (const bin of bins.values()) {
    prepared.push(
      bin.map((mesh) => {
        mesh.updateMatrix();
        const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
        geo.applyMatrix4(mesh.matrix);
        return geo;
      }),
    );
  }

  const merged: THREE.BufferGeometry[] = [];
  for (const geos of prepared) {
    const result = mergeGeometries(geos, false);
    if (!result) {
      for (const list of prepared) {
        for (const geo of list) geo.dispose();
      }
      return group;
    }
    merged.push(result);
  }

  for (const child of originals) group.remove(child);
  let index = 0;
  for (const [material, bin] of bins) {
    const mesh = new THREE.Mesh(merged[index], material);
    mesh.castShadow = bin.some((m) => m.castShadow);
    mesh.receiveShadow = bin.some((m) => m.receiveShadow);
    group.add(mesh);
    for (const geo of prepared[index]) geo.dispose();
    for (const child of bin) child.geometry.dispose();
    index++;
  }
  return group;
}

export function buildGearMesh(gear: GearDefinition, materials: ClayMaterialLibrary): THREE.Group {
  const parts = clayParts(materials, true);

  if (gear.id === 'sword') {
    const g = new THREE.Group();
    const hilt = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.2, 0.06), parts.dark);
    hilt.name = 'Dark';
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 0.08), parts.trim);
    guard.name = 'Trim';
    guard.position.y = 0.1;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.85, 0.03), parts.body);
    blade.name = 'Body';
    blade.position.y = 0.55;
    blade.castShadow = true;
    const ricasso = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.12, 0.05), parts.accent);
    ricasso.name = 'Accent';
    ricasso.position.y = 0.16;
    g.add(hilt, guard, ricasso, blade);
    g.rotation.x = Math.PI / 2;
    return mergeGearGroup(g);
  }

  if (gear.id === 'grenade') {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.IcosahedronGeometry(0.11, 0), parts.dark);
    body.name = 'Dark';
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.015, 6, 10), parts.trim);
    ring.name = 'Trim';
    ring.position.y = 0.13;
    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.09, 0.02), parts.accent);
    lever.name = 'Accent';
    lever.position.set(0.05, 0.09, 0);
    g.add(body, ring, lever);
    return mergeGearGroup(g);
  }

  return buildGun(gear.id, parts);
}

/**
 * The pool sizes.
 *
 * Seven AI actors on the fastest gun fire about a hundred shots a second, and
 * a shot leaves a tracer alive for 85 ms, a flash for 55 ms and up to six
 * sparks for 240 ms, so the pools are sized for that worst case with room for
 * a burst on top.
 */
const TRACER_POOL_SIZE = 160;
const FLASH_POOL_SIZE = 96;
const SPARK_POOL_SIZE = 384;
const PULSE_POOL_SIZE = 48;

const TRACER_TTL = 0.085;
const FLASH_TTL = 0.055;
const SPARK_TTL = 0.24;
const PULSE_TTL = 0.32;

const TRACER_OPACITY = 0.92;
const FLASH_OPACITY = 0.95;
const SPARK_OPACITY = 0.9;
const PULSE_OPACITY = 0.75;

interface EffectBase {
  /** The pooled object that lives in the scene. */
  obj: THREE.Object3D;
  /** The geometry the object draws; the pool owns it. */
  geo: THREE.BufferGeometry;
  /** The per-object colour. Its alpha carries the fade. */
  color: THREE.BufferAttribute;
  /** The pool slot this effect came from. */
  slot: number;
  ttl: number;
  maxTtl: number;
}

interface TracerEffect extends EffectBase {
  obj: THREE.Line;
}

interface PulseEffect extends EffectBase {
  obj: THREE.Mesh;
  maxScale: number;
}

interface FlashEffect extends EffectBase {
  obj: THREE.Mesh;
}

interface SparkEffect extends EffectBase {
  obj: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
}

/**
 * A fixed set of objects that are handed out on demand and taken back when
 * their effect ends.
 *
 * Everything a shot needs is built once, when the pool is made: the geometry
 * is mutated in place and the colour rides in the vertex buffer, so a shot
 * never allocates a geometry, a material or a shader program.
 */
class EffectPool<E extends EffectBase> {
  /** The effects that are alive right now. */
  readonly live: E[] = [];
  private readonly entries: E[] = [];
  private readonly free: number[] = [];

  constructor(size: number, create: (slot: number) => E) {
    for (let slot = 0; slot < size; slot++) {
      const e = create(slot);
      e.slot = slot;
      e.obj.visible = false;
      // The pooled geometry is mutated in place, so its bounds go stale.
      e.obj.frustumCulled = false;
      this.entries.push(e);
      this.free.push(slot);
    }
  }

  /**
   * Takes a free effect. If the pool is empty the effect closest to its end
   * is recycled, so a burst never drops a shot and never grows the pool.
   */
  acquire(): E {
    const slot = this.free.pop();
    let e: E;
    if (slot !== undefined) {
      e = this.entries[slot];
    } else {
      e = this.live.reduce((a, b) => (a.ttl <= b.ttl ? a : b));
      this.live.splice(this.live.indexOf(e), 1);
    }
    e.obj.visible = true;
    this.live.push(e);
    return e;
  }

  /** Puts an effect back in the pool. */
  release(e: E): void {
    e.obj.visible = false;
    this.free.push(e.slot);
  }

  dispose(): void {
    for (const e of this.entries) e.geo.dispose();
    this.live.length = 0;
    this.free.length = 0;
  }
}

/**
 * Writes a colour and an alpha into every vertex of a pooled colour.
 *
 * The colour attribute carries the fade, because the material is shared by
 * every effect of a kind and a shared material has one opacity for all.
 */
function setVertexColor(color: THREE.BufferAttribute, tint: THREE.Color, alpha: number): void {
  const data = color.array as Float32Array;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = tint.r;
    data[i + 1] = tint.g;
    data[i + 2] = tint.b;
    data[i + 3] = alpha;
  }
  color.needsUpdate = true;
}

/** Writes a new alpha into every vertex of a pooled colour. */
function setVertexAlpha(color: THREE.BufferAttribute, alpha: number): void {
  const data = color.array as Float32Array;
  for (let i = 3; i < data.length; i += 4) data[i] = alpha;
  color.needsUpdate = true;
}

/** Gives a pooled geometry the four component colour the fade rides in. */
function withVertexColor(geo: THREE.BufferGeometry): THREE.BufferAttribute {
  const count = geo.getAttribute('position').count;
  const color = new THREE.BufferAttribute(new Float32Array(count * 4), 4);
  color.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('color', color);
  return color;
}

export class CombatVfxManager {
  readonly group = new THREE.Group();
  private readonly materials: ClayMaterialLibrary;
  private readonly tracerMaterial: THREE.LineBasicMaterial;
  private readonly solidMaterial: THREE.MeshBasicMaterial;
  private readonly pulseMaterial: THREE.MeshBasicMaterial;
  private readonly tracerPool: EffectPool<TracerEffect>;
  private readonly flashPool: EffectPool<FlashEffect>;
  private readonly sparkPool: EffectPool<SparkEffect>;
  private readonly pulsePool: EffectPool<PulseEffect>;
  private readonly flashTemplate: THREE.BufferGeometry;
  private readonly sparkTemplate: THREE.BufferGeometry;
  private readonly pulseTemplate: THREE.BufferGeometry;
  private readonly flashColor = new THREE.Color(0xffd584);
  private readonly critColor = new THREE.Color(0xffc857);
  private readonly missColor = new THREE.Color(0xd6d1c9);

  constructor(materials: ClayMaterialLibrary) {
    this.materials = materials;

    // One material per kind of effect, made once and never disposed, so the
    // GL program behind it is compiled once instead of once per shot.
    this.tracerMaterial = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
    });
    this.solidMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
    });
    this.pulseMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.flashTemplate = new THREE.IcosahedronGeometry(0.12, 0);
    this.sparkTemplate = new THREE.BoxGeometry(0.06, 0.06, 0.06);
    this.pulseTemplate = new THREE.RingGeometry(0.25, 0.4, 16);
    this.pulseTemplate.rotateX(-Math.PI / 2);

    this.tracerPool = new EffectPool<TracerEffect>(TRACER_POOL_SIZE, () => this.makeTracer());
    this.flashPool = new EffectPool<FlashEffect>(FLASH_POOL_SIZE, () => this.makeFlash());
    this.sparkPool = new EffectPool<SparkEffect>(SPARK_POOL_SIZE, () => this.makeSpark());
    this.pulsePool = new EffectPool<PulseEffect>(PULSE_POOL_SIZE, () => this.makePulse());
  }

  private makeTracer(): TracerEffect {
    const geo = new THREE.BufferGeometry();
    const position = new THREE.BufferAttribute(new Float32Array(6), 3);
    position.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', position);
    const color = withVertexColor(geo);
    const line = new THREE.Line(geo, this.tracerMaterial);
    this.group.add(line);
    return { obj: line, geo, color, slot: 0, ttl: 0, maxTtl: TRACER_TTL };
  }

  private makeFlash(): FlashEffect {
    const geo = this.flashTemplate.clone();
    const color = withVertexColor(geo);
    const mesh = new THREE.Mesh(geo, this.solidMaterial);
    this.group.add(mesh);
    return { obj: mesh, geo, color, slot: 0, ttl: 0, maxTtl: FLASH_TTL };
  }

  private makeSpark(): SparkEffect {
    const geo = this.sparkTemplate.clone();
    const color = withVertexColor(geo);
    const mesh = new THREE.Mesh(geo, this.solidMaterial);
    this.group.add(mesh);
    return {
      obj: mesh,
      geo,
      color,
      slot: 0,
      ttl: 0,
      maxTtl: SPARK_TTL,
      vx: 0,
      vy: 0,
      vz: 0,
    };
  }

  private makePulse(): PulseEffect {
    const geo = this.pulseTemplate.clone();
    const color = withVertexColor(geo);
    const mesh = new THREE.Mesh(geo, this.pulseMaterial);
    this.group.add(mesh);
    return {
      obj: mesh,
      geo,
      color,
      slot: 0,
      ttl: 0,
      maxTtl: PULSE_TTL,
      maxScale: 1,
    };
  }

  spawnTracer(from: Vec3, to: Vec3): void {
    const e = this.tracerPool.acquire();
    const position = e.geo.getAttribute('position') as THREE.BufferAttribute;
    const data = position.array as Float32Array;
    data[0] = from.x;
    data[1] = from.y;
    data[2] = from.z;
    data[3] = to.x;
    data[4] = to.y;
    data[5] = to.z;
    position.needsUpdate = true;
    setVertexColor(e.color, this.materials.accent.color, TRACER_OPACITY);
    e.ttl = TRACER_TTL;
  }

  spawnMuzzleFlash(pos: Vec3): void {
    const e = this.flashPool.acquire();
    e.obj.position.set(pos.x, pos.y, pos.z);
    e.obj.rotation.set(Math.random() * 3, Math.random() * 3, 0);
    e.obj.scale.setScalar(1);
    setVertexColor(e.color, this.flashColor, FLASH_OPACITY);
    e.ttl = FLASH_TTL;
  }

  spawnImpact(pos: Vec3, isEntityHit: boolean, isCrit = false): void {
    const count = isEntityHit ? 6 : 4;
    const tint = isCrit
      ? this.critColor
      : isEntityHit
        ? this.materials.accent.color
        : this.missColor;
    for (let i = 0; i < count; i++) {
      const e = this.sparkPool.acquire();
      e.obj.position.set(pos.x, pos.y, pos.z);
      e.obj.rotation.set(0, 0, 0);
      e.obj.scale.setScalar(1);
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.8;
      const spd = isEntityHit ? 2.4 + Math.random() * 2.2 : 1.5 + Math.random() * 1.6;
      e.vx = Math.cos(ang) * spd;
      e.vy = 1.6 + Math.random() * 2.2;
      e.vz = Math.sin(ang) * spd;
      setVertexColor(e.color, tint, SPARK_OPACITY);
      e.ttl = SPARK_TTL;
    }
  }

  spawnPulse(pos: Vec3, radius = 1.5): void {
    const e = this.pulsePool.acquire();
    e.obj.position.set(pos.x, pos.y + 0.08, pos.z);
    e.obj.scale.set(0.5, 0.5, 0.5);
    setVertexColor(e.color, this.materials.accent.color, PULSE_OPACITY);
    e.ttl = PULSE_TTL;
    e.maxScale = radius * 2.2;
  }

  update(dt: number): void {
    const tracers = this.tracerPool.live;
    for (let i = tracers.length - 1; i >= 0; i--) {
      const t = tracers[i];
      t.ttl -= dt;
      if (t.ttl <= 0) {
        this.tracerPool.release(t);
        tracers.splice(i, 1);
      } else {
        setVertexAlpha(t.color, (t.ttl / TRACER_TTL) * TRACER_OPACITY);
      }
    }

    const flashes = this.flashPool.live;
    for (let i = flashes.length - 1; i >= 0; i--) {
      const f = flashes[i];
      f.ttl -= dt;
      if (f.ttl <= 0) {
        this.flashPool.release(f);
        flashes.splice(i, 1);
      } else {
        const s = 0.7 + (f.ttl / f.maxTtl) * 0.8;
        f.obj.scale.setScalar(s);
        setVertexAlpha(f.color, (f.ttl / f.maxTtl) * FLASH_OPACITY);
      }
    }

    const sparks = this.sparkPool.live;
    for (let i = sparks.length - 1; i >= 0; i--) {
      const sp = sparks[i];
      sp.ttl -= dt;
      if (sp.ttl <= 0) {
        this.sparkPool.release(sp);
        sparks.splice(i, 1);
      } else {
        sp.vy -= 9.8 * dt;
        sp.obj.position.x += sp.vx * dt;
        sp.obj.position.y += sp.vy * dt;
        sp.obj.position.z += sp.vz * dt;
        sp.obj.rotation.x += 8 * dt;
        setVertexAlpha(sp.color, (sp.ttl / sp.maxTtl) * SPARK_OPACITY);
      }
    }

    const pulses = this.pulsePool.live;
    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      p.ttl -= dt;
      if (p.ttl <= 0) {
        this.pulsePool.release(p);
        pulses.splice(i, 1);
      } else {
        const progress = 1 - p.ttl / p.maxTtl;
        const s = 0.5 + progress * p.maxScale;
        p.obj.scale.set(s, s, s);
        setVertexAlpha(p.color, (1 - progress) * PULSE_OPACITY);
      }
    }
  }

  dispose(): void {
    this.tracerPool.dispose();
    this.flashPool.dispose();
    this.sparkPool.dispose();
    this.pulsePool.dispose();
    this.tracerMaterial.dispose();
    this.solidMaterial.dispose();
    this.pulseMaterial.dispose();
    this.flashTemplate.dispose();
    this.sparkTemplate.dispose();
    this.pulseTemplate.dispose();
  }
}
