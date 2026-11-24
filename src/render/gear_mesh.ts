import * as THREE from 'three';
import type { GearDefinition, Vec3 } from '../core/types.ts';
import { ClayMaterialLibrary } from './materials.ts';

export function buildGearMesh(gear: GearDefinition, materials: ClayMaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = materials.enemyDark;
  const trimMat = materials.metalWire;

  if (gear.id === 'sword') {
    const hilt = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.2, 0.06), bodyMat);
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 0.08), trimMat);
    guard.position.y = 0.1;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.85, 0.03), materials.clayPrimary);
    blade.position.y = 0.55;
    blade.castShadow = true;
    g.add(hilt, guard, blade);
    g.rotation.x = Math.PI / 2;
    return g;
  }

  if (gear.id === 'grenade') {
    const body = new THREE.Mesh(new THREE.IcosahedronGeometry(0.11, 0), bodyMat);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.015, 6, 10), trimMat);
    ring.position.y = 0.13;
    g.add(body, ring);
    return g;
  }

  // Firearm (AK, Sniper, Shotgun, Pistol)
  const len =
    gear.id === 'sniper' ? 0.95 : gear.id === 'ak_rifle' ? 0.72 : gear.id === 'shotgun' ? 0.68 : 0.3;
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.11, len * 0.55), bodyMat);
  receiver.position.set(0, 0.05, len * 0.15);
  receiver.castShadow = true;
  g.add(receiver);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, len * 0.65, 6), trimMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.07, len * 0.55);
  g.add(barrel);

  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.12, 0.06), bodyMat);
  grip.position.set(0, -0.04, 0.02);
  grip.rotation.x = 0.25;
  g.add(grip);

  if (gear.id === 'ak_rifle') {
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.16, 0.06), bodyMat);
    mag.position.set(0, -0.07, 0.18);
    mag.rotation.x = -0.3;
    g.add(mag);
  } else if (gear.id === 'sniper') {
    const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.28, 8), trimMat);
    scope.rotation.x = Math.PI / 2;
    scope.position.set(0, 0.14, 0.18);
    g.add(scope);
  }

  return g;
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
