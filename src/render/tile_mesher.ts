import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TileDefinition, WorldTileGrid } from '../core/types.ts';
import type { DataRegistry } from '../core/data_registry.ts';
import { ClayMaterialLibrary } from './materials.ts';

interface GeometryPart {
  geo: THREE.BufferGeometry;
  matKey: 'primary' | 'secondary' | 'recess' | 'windowGlow' | 'wire';
}

function makeBox(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}

/**
 * Ensures indexed geometries are converted to non-indexed before mergeGeometries
 * so ExtrudeGeometry / CylinderGeometry / BoxGeometry merge cleanly without attribute mismatch.
 */
function safeMerge(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = geos.map((g) => {
    const out = g.index ? g.toNonIndexed() : g;
    if (!out.getAttribute('uv')) {
      const count = out.getAttribute('position').count;
      out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    return out;
  });
  const merged = mergeGeometries(normalized, false)!;
  for (let i = 0; i < normalized.length; i++) {
    if (normalized[i] !== geos[i]) normalized[i].dispose();
  }
  return merged;
}

function makeCurvedArchGeo(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, 0);
  shape.lineTo(-0.31, 0);
  shape.lineTo(-0.31, 0.44);
  shape.absarc(0, 0.44, 0.31, Math.PI, 0, true);
  shape.lineTo(0.31, 0);
  shape.lineTo(0.5, 0);
  shape.lineTo(0.5, 1.0);
  shape.lineTo(-0.5, 1.0);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 1.0,
    bevelEnabled: false,
    curveSegments: 10,
  });
  geo.translate(0, 0, -0.5);
  return geo;
}

function makeArchInnerLiningGeo(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0.44, 0.315, 0, Math.PI, false);
  shape.lineTo(-0.295, 0.44);
  shape.absarc(0, 0.44, 0.295, Math.PI, 0, true);
  shape.closePath();

  const vault = new THREE.ExtrudeGeometry(shape, {
    depth: 0.96,
    bevelEnabled: false,
    curveSegments: 10,
  });
  vault.translate(0, 0, -0.48);

  const jambL = makeBox(0.025, 0.44, 0.96, -0.305, 0.22, 0);
  const jambR = makeBox(0.025, 0.44, 0.96, 0.305, 0.22, 0);
  const merged = safeMerge([vault, jambL, jambR]);
  vault.dispose();
  jambL.dispose();
  jambR.dispose();
  return merged;
}

function makePiercedFacadeGeo(holes: { x: number; y: number; w: number; h: number }[], depth: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, 0);
  shape.lineTo(0.5, 0);
  shape.lineTo(0.5, 1.0);
  shape.lineTo(-0.5, 1.0);
  shape.closePath();

  for (const hole of holes) {
    const hw = hole.w * 0.5;
    const hh = hole.h * 0.5;
    const p = new THREE.Path();
    p.moveTo(hole.x - hw, hole.y - hh);
    p.lineTo(hole.x + hw, hole.y - hh);
    p.lineTo(hole.x + hw, hole.y + hh);
    p.lineTo(hole.x - hw, hole.y + hh);
    p.closePath();
    shape.holes.push(p);
  }

  const front = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    curveSegments: 4,
  });
  front.translate(0, 0, 0.5 - depth);
  return front;
}

/**
 * Generates composite low-poly geometry parts for every tile type in /data/tiles/tiles.json.
 * Local orientation convention:
 *   rotY = 0 faces/opens/mounts toward +Z front (stairs ascend toward -Z, railings guard -Z edge).
 */
export function buildTileParts(meshKind: TileDefinition['meshKind']): GeometryPart[] {
  const parts: GeometryPart[] = [];

  if (meshKind === 'block') {
    parts.push({ geo: makeBox(1, 1, 1, 0, 0.5, 0), matKey: 'primary' });
  } else if (meshKind === 'ground') {
    parts.push({ geo: makeBox(1, 1, 1, 0, 0.5, 0), matKey: 'secondary' });
  } else if (meshKind === 'window_block') {
    // Solid body behind a recessed architectural front wall with two crisp vertical window slits
    const body = makeBox(1, 1, 0.91, 0, 0.5, -0.045);
    const front = makePiercedFacadeGeo(
      [
        { x: -0.2, y: 0.56, w: 0.13, h: 0.28 },
        { x: 0.2, y: 0.56, w: 0.13, h: 0.28 },
      ],
      0.09,
    );
    parts.push({ geo: safeMerge([body, front]), matKey: 'primary' });
    body.dispose();
    front.dispose();

    // Recessed interior window glass (warm cozy glow in Dark Mode)
    parts.push({ geo: makeBox(0.72, 0.42, 0.04, 0, 0.56, 0.415), matKey: 'windowGlow' });
  } else if (meshKind === 'door_block') {
    const body = makeBox(1, 1, 0.88, 0, 0.5, -0.06);
    const front = makePiercedFacadeGeo([{ x: 0, y: 0.36, w: 0.4, h: 0.72 }], 0.12);
    parts.push({ geo: safeMerge([body, front]), matKey: 'primary' });
    body.dispose();
    front.dispose();

    parts.push({ geo: makeBox(0.42, 0.73, 0.05, 0, 0.365, 0.38), matKey: 'windowGlow' });
    parts.push({ geo: makeBox(0.5, 0.07, 0.06, 0, 0.75, 0.49), matKey: 'secondary' });
  } else if (meshKind === 'arch') {
    parts.push({ geo: makeCurvedArchGeo(), matKey: 'primary' });
    parts.push({ geo: makeArchInnerLiningGeo(), matKey: 'recess' });
  } else if (meshKind === 'stairs') {
    // 5 crisp Mediterranean steps ascending from +Z (low) toward -Z (high)
    const steps: THREE.BufferGeometry[] = [];
    const count = 5;
    for (let s = 0; s < count; s++) {
      const h = ((s + 1) / count) * 1.0;
      const d = 1 / count;
      const z = 0.5 - d * 0.5 - s * d;
      steps.push(makeBox(1, h, d + 0.004, 0, h * 0.5, z));
    }
    parts.push({ geo: safeMerge(steps), matKey: 'secondary' });
    steps.forEach((g) => g.dispose());
  } else if (meshKind === 'ladder') {
    const railL = new THREE.CylinderGeometry(0.028, 0.028, 1.0, 6);
    railL.translate(-0.22, 0.5, -0.44);
    const railR = new THREE.CylinderGeometry(0.028, 0.028, 1.0, 6);
    railR.translate(0.22, 0.5, -0.44);
    const rungs = [0.16, 0.39, 0.62, 0.85].map((y) => {
      const r = new THREE.CylinderGeometry(0.02, 0.02, 0.44, 6);
      r.rotateZ(Math.PI / 2);
      r.translate(0, y, -0.44);
      return r;
    });
    parts.push({ geo: safeMerge([railL, railR, ...rungs]), matKey: 'wire' });
    [railL, railR, ...rungs].forEach((g) => g.dispose());
  } else if (meshKind === 'railing') {
    // Single-edge rooftop perimeter railing along -Z edge (z = -0.46)
    const p1 = new THREE.CylinderGeometry(0.022, 0.024, 0.72, 6);
    p1.translate(-0.46, 0.36, -0.46);
    const p2 = new THREE.CylinderGeometry(0.022, 0.024, 0.72, 6);
    p2.translate(0.46, 0.36, -0.46);
    const pMid = new THREE.CylinderGeometry(0.018, 0.018, 0.72, 6);
    pMid.translate(0, 0.36, -0.46);
    const barTop = makeBox(1.0, 0.036, 0.036, 0, 0.71, -0.46);
    const barMid = makeBox(1.0, 0.026, 0.026, 0, 0.38, -0.46);
    parts.push({ geo: safeMerge([p1, p2, pMid, barTop, barMid]), matKey: 'wire' });
    [p1, p2, pMid, barTop, barMid].forEach((g) => g.dispose());
  } else if (meshKind === 'roof_slab') {
    parts.push({ geo: makeBox(1, 0.35, 1, 0, 0.175, 0), matKey: 'secondary' });
  } else if (meshKind === 'road_straight') {
    parts.push({ geo: makeBox(1, 0.06, 1, 0, 0.03, 0), matKey: 'recess' });
    const curbL = makeBox(0.12, 0.14, 1, -0.44, 0.07, 0);
    const curbR = makeBox(0.12, 0.14, 1, 0.44, 0.07, 0);
    parts.push({ geo: safeMerge([curbL, curbR]), matKey: 'secondary' });
    curbL.dispose();
    curbR.dispose();
  } else if (meshKind === 'road_corner') {
    parts.push({ geo: makeBox(1, 0.06, 1, 0, 0.03, 0), matKey: 'recess' });
    const c1 = makeBox(0.12, 0.14, 1, -0.44, 0.07, 0);
    const c2 = makeBox(1, 0.14, 0.12, 0, 0.07, -0.44);
    parts.push({ geo: safeMerge([c1, c2]), matKey: 'secondary' });
    c1.dispose();
    c2.dispose();
  } else if (meshKind === 'road_t') {
    parts.push({ geo: makeBox(1, 0.06, 1, 0, 0.03, 0), matKey: 'recess' });
    parts.push({ geo: makeBox(1, 0.14, 0.12, 0, 0.07, -0.44), matKey: 'secondary' });
  } else if (meshKind === 'road_cross') {
    parts.push({ geo: makeBox(1, 0.06, 1, 0, 0.03, 0), matKey: 'recess' });
  } else if (meshKind === 'wall') {
    const base = makeBox(1, 0.78, 0.42, 0, 0.39, 0);
    const m1 = makeBox(0.32, 0.22, 0.44, -0.32, 0.88, 0);
    const m2 = makeBox(0.32, 0.22, 0.44, 0.32, 0.88, 0);
    parts.push({ geo: safeMerge([base, m1, m2]), matKey: 'primary' });
    base.dispose();
    m1.dispose();
    m2.dispose();
  } else if (meshKind === 'tower_pad') {
    const base = new THREE.CylinderGeometry(0.46, 0.5, 0.24, 8);
    base.translate(0, 0.12, 0);
    const rim = new THREE.CylinderGeometry(0.38, 0.42, 0.12, 8);
    rim.translate(0, 0.3, 0);
    parts.push({ geo: safeMerge([base, rim]), matKey: 'secondary' });
    base.dispose();
    rim.dispose();
    const plate = new THREE.CylinderGeometry(0.28, 0.28, 0.04, 8);
    plate.translate(0, 0.37, 0);
    parts.push({ geo: plate, matKey: 'recess' });
  } else if (meshKind === 'obstacle') {
    const base = makeBox(0.92, 0.62, 0.52, 0, 0.31, 0);
    const cap = makeBox(0.84, 0.18, 0.44, 0, 0.71, 0);
    parts.push({ geo: safeMerge([base, cap]), matKey: 'secondary' });
    base.dispose();
    cap.dispose();
  }

  return parts;
}

export class InstancedTileMesher {
  readonly group = new THREE.Group();
  private cachedGeos = new Map<string, GeometryPart[]>();
  private meshes: THREE.InstancedMesh[] = [];
  private materials: ClayMaterialLibrary;
  private registry: DataRegistry;
  private dummy = new THREE.Object3D();

  constructor(registry: DataRegistry, materials: ClayMaterialLibrary) {
    this.registry = registry;
    this.materials = materials;
  }

  private getParts(kind: TileDefinition['meshKind']): GeometryPart[] {
    let parts = this.cachedGeos.get(kind);
    if (!parts) {
      parts = buildTileParts(kind);
      this.cachedGeos.set(kind, parts);
    }
    return parts;
  }

  private getMaterial(key: GeometryPart['matKey']): THREE.MeshStandardMaterial {
    if (key === 'primary') return this.materials.clayPrimary;
    if (key === 'secondary') return this.materials.claySecondary;
    if (key === 'recess') return this.materials.recessDark;
    if (key === 'windowGlow') return this.materials.windowGlow;
    return this.materials.metalWire;
  }

  rebuild(grid: WorldTileGrid): void {
    for (const m of this.meshes) {
      this.group.remove(m);
      m.dispose();
    }
    this.meshes = [];

    const buckets = new Map<TileDefinition['meshKind'], { x: number; y: number; z: number; rotY: number }[]>();
    for (const placement of grid.tiles.values()) {
      const def = this.registry.getTile(placement.tileId);
      if (!def) continue;
      let list = buckets.get(def.meshKind);
      if (!list) {
        list = [];
        buckets.set(def.meshKind, list);
      }
      list.push(placement);
    }

    for (const [kind, placements] of buckets.entries()) {
      if (placements.length === 0) continue;
      const parts = this.getParts(kind);
      for (const part of parts) {
        const inst = new THREE.InstancedMesh(part.geo, this.getMaterial(part.matKey), placements.length);
        inst.castShadow = part.matKey !== 'recess';
        inst.receiveShadow = true;

        for (let i = 0; i < placements.length; i++) {
          const p = placements[i];
          this.dummy.position.set(p.x + 0.5, p.y, p.z + 0.5);
          this.dummy.rotation.set(0, p.rotY * (Math.PI / 2), 0);
          this.dummy.scale.set(1, 1, 1);
          this.dummy.updateMatrix();
          inst.setMatrixAt(i, this.dummy.matrix);
        }

        inst.instanceMatrix.needsUpdate = true;
        inst.computeBoundingSphere();
        this.group.add(inst);
        this.meshes.push(inst);
      }
    }
  }

  dispose(): void {
    for (const m of this.meshes) {
      this.group.remove(m);
      m.dispose();
    }
    this.meshes = [];
    for (const parts of this.cachedGeos.values()) {
      for (const p of parts) p.geo.dispose();
    }
    this.cachedGeos.clear();
  }
}

export function createTilePreviewGroup(
  meshKind: TileDefinition['meshKind'],
  materials: ClayMaterialLibrary,
  useGhostMaterial = false,
): THREE.Group {
  const g = new THREE.Group();
  const parts = buildTileParts(meshKind);
  for (const p of parts) {
    const mat = useGhostMaterial
      ? materials.ghostPreview
      : p.matKey === 'primary'
        ? materials.clayPrimary
        : p.matKey === 'secondary'
          ? materials.claySecondary
          : p.matKey === 'recess'
            ? materials.recessDark
            : p.matKey === 'windowGlow'
              ? materials.windowGlow
              : materials.metalWire;
    const mesh = new THREE.Mesh(p.geo, mat);
    mesh.castShadow = !useGhostMaterial;
    mesh.receiveShadow = !useGhostMaterial;
    g.add(mesh);
  }
  return g;
}
