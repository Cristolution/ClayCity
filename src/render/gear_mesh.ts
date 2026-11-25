import * as THREE from 'three';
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

  return g;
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
    return g;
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
    return g;
  }

  return buildGun(gear.id, parts);
}

interface TracerEffect {
  line: THREE.Line;
  ttl: number;
}

interface PulseEffect {
  mesh: THREE.Mesh;
  ttl: number;
  maxTtl: number;
  maxScale: number;
}

interface FlashEffect {
  mesh: THREE.Mesh;
  ttl: number;
  maxTtl: number;
}

interface SparkEffect {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  ttl: number;
  maxTtl: number;
}

export class CombatVfxManager {
  readonly group = new THREE.Group();
  private tracers: TracerEffect[] = [];
  private pulses: PulseEffect[] = [];
  private flashes: FlashEffect[] = [];
  private sparks: SparkEffect[] = [];
  private materials: ClayMaterialLibrary;
  private pulseGeo = new THREE.RingGeometry(0.25, 0.4, 16);
  private flashGeo = new THREE.IcosahedronGeometry(0.12, 0);
  private sparkGeo = new THREE.BoxGeometry(0.06, 0.06, 0.06);

  constructor(materials: ClayMaterialLibrary) {
    this.materials = materials;
    this.pulseGeo.rotateX(-Math.PI / 2);
  }

  spawnTracer(from: Vec3, to: Vec3): void {
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(from.x, from.y, from.z),
      new THREE.Vector3(to.x, to.y, to.z),
    ]);
    const mat = new THREE.LineBasicMaterial({
      color: this.materials.accent.color,
      transparent: true,
      opacity: 0.92,
    });
    const line = new THREE.Line(geo, mat);
    this.group.add(line);
    this.tracers.push({ line, ttl: 0.085 });
  }

  spawnMuzzleFlash(pos: Vec3): void {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffd584,
      transparent: true,
      opacity: 0.95,
    });
    const mesh = new THREE.Mesh(this.flashGeo, mat);
    mesh.position.set(pos.x, pos.y, pos.z);
    mesh.rotation.set(Math.random() * 3, Math.random() * 3, 0);
    this.group.add(mesh);
    this.flashes.push({ mesh, ttl: 0.055, maxTtl: 0.055 });
  }

  spawnImpact(pos: Vec3, isEntityHit: boolean, isCrit = false): void {
    const count = isEntityHit ? 6 : 4;
    const colorHex = isCrit
      ? 0xffc857
      : isEntityHit
        ? this.materials.accent.color.getHex()
        : 0xd6d1c9;
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.9,
      });
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.position.set(pos.x, pos.y, pos.z);
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.8;
      const spd = isEntityHit ? 2.4 + Math.random() * 2.2 : 1.5 + Math.random() * 1.6;
      this.group.add(mesh);
      this.sparks.push({
        mesh,
        vx: Math.cos(ang) * spd,
        vy: 1.6 + Math.random() * 2.2,
        vz: Math.sin(ang) * spd,
        ttl: 0.24,
        maxTtl: 0.24,
      });
    }
  }

  spawnPulse(pos: Vec3, radius = 1.5): void {
    const mat = new THREE.MeshBasicMaterial({
      color: this.materials.accent.color,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.pulseGeo, mat);
    mesh.position.set(pos.x, pos.y + 0.08, pos.z);
    this.group.add(mesh);
    this.pulses.push({ mesh, ttl: 0.32, maxTtl: 0.32, maxScale: radius * 2.2 });
  }

  update(dt: number): void {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.ttl -= dt;
      if (t.ttl <= 0) {
        this.group.remove(t.line);
        t.line.geometry.dispose();
        (t.line.material as THREE.Material).dispose();
        this.tracers.splice(i, 1);
      } else {
        (t.line.material as THREE.LineBasicMaterial).opacity = t.ttl / 0.085;
      }
    }

    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.ttl -= dt;
      if (f.ttl <= 0) {
        this.group.remove(f.mesh);
        (f.mesh.material as THREE.Material).dispose();
        this.flashes.splice(i, 1);
      } else {
        const s = 0.7 + (f.ttl / f.maxTtl) * 0.8;
        f.mesh.scale.setScalar(s);
        (f.mesh.material as THREE.MeshBasicMaterial).opacity = f.ttl / f.maxTtl;
      }
    }

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.ttl -= dt;
      if (sp.ttl <= 0) {
        this.group.remove(sp.mesh);
        (sp.mesh.material as THREE.Material).dispose();
        this.sparks.splice(i, 1);
      } else {
        sp.vy -= 9.8 * dt;
        sp.mesh.position.x += sp.vx * dt;
        sp.mesh.position.y += sp.vy * dt;
        sp.mesh.position.z += sp.vz * dt;
        sp.mesh.rotation.x += 8 * dt;
        (sp.mesh.material as THREE.MeshBasicMaterial).opacity = sp.ttl / sp.maxTtl;
      }
    }

    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i];
      p.ttl -= dt;
      if (p.ttl <= 0) {
        this.group.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.pulses.splice(i, 1);
      } else {
        const progress = 1 - p.ttl / p.maxTtl;
        const s = 0.5 + progress * p.maxScale;
        p.mesh.scale.set(s, s, s);
        (p.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - progress) * 0.75;
      }
    }
  }

  dispose(): void {
    for (const t of this.tracers) {
      t.line.geometry.dispose();
      (t.line.material as THREE.Material).dispose();
    }
    for (const f of this.flashes) (f.mesh.material as THREE.Material).dispose();
    for (const sp of this.sparks) (sp.mesh.material as THREE.Material).dispose();
    for (const p of this.pulses) (p.mesh.material as THREE.Material).dispose();
    this.pulseGeo.dispose();
    this.flashGeo.dispose();
    this.sparkGeo.dispose();
    this.tracers = [];
    this.flashes = [];
    this.sparks = [];
    this.pulses = [];
  }
}
