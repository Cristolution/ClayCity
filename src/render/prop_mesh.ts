import * as THREE from 'three';
import gearJson from '../../data/gear/gear.json';
import type { GearDefinition, PropState } from '../core/types.ts';
import { buildGearMesh } from './gear_mesh.ts';
import {
  buildArmyCarrier,
  buildArmyGunTurret,
  buildArmyMissileTruck,
  buildArmyRadarVan,
  buildArmyTank,
  buildDefenceTower,
  buildRangeRing,
  clayBox,
  clayCylinder,
  clayParts,
  claySphere,
  type ClayParts,
} from './kit_mesh.ts';
import { ClayMaterialLibrary } from './materials.ts';
import { CLAY_SCALE, propSpec } from './prop_catalog.ts';

/**
 * A prop as the world holds it.
 *
 * `propId` names the piece inside the prop catalogue. The world only knows
 * the broad kinds (a crate, a tower, a building), so the catalogue id is what
 * says which of the catalogue's pieces the prop actually is. A prop without a
 * catalogue id is one of the mode's own props and keeps its old look.
 */
export interface PropInstance extends PropState {
  propId?: string;
}

/** The catalogue piece a prop wears, if any. */
export function propInstanceId(prop: PropState): string | undefined {
  return (prop as PropInstance).propId;
}

function addHealthBar(g: THREE.Group, y: number, width: number, mat: THREE.Material): void {
  const bg = new THREE.Mesh(
    new THREE.BoxGeometry(width, 0.14, 0.12),
    new THREE.MeshBasicMaterial({ color: 0x222526 }),
  );
  bg.position.y = y;
  g.add(bg);

  const fill = new THREE.Mesh(new THREE.BoxGeometry(width - 0.08, 0.1, 0.15), mat);
  fill.position.y = y;
  fill.name = 'hpFill';
  g.add(fill);
}

function teamParts(prop: PropState, materials: ClayMaterialLibrary): ClayParts {
  const isBlue = prop.team === 'blue';
  const parts = clayParts(materials, prop.team !== 'red');
  if (!isBlue && prop.team === 'red') {
    parts.accent = materials.enemyDark;
  }
  return parts;
}

// --- The catalogue pieces ---------------------------------------------------------

/**
 * The gun display: a clay plinth with the weapon standing on it, ready to be
 * picked up.
 */
function buildGunDisplay(gearId: string, materials: ClayMaterialLibrary): THREE.Group | null {
  const gear = (gearJson as GearDefinition[]).find((g) => g.id === gearId);
  if (!gear) return null;

  const group = new THREE.Group();
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.7, 0.5), materials.claySecondary);
  plinth.position.y = 0.35;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  group.add(plinth);

  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.05, 0.6), materials.clayTrim);
  cap.position.y = 0.72;
  group.add(cap);

  const gun = buildGearMesh(gear, materials);
  gun.scale.setScalar(1.5);
  gun.rotation.x = -Math.PI / 2;
  gun.position.y = 0.76;
  group.add(gun);

  return group;
}

function buildCatalogueProp(
  id: string,
  prop: PropState,
  materials: ClayMaterialLibrary,
): THREE.Group | null {
  if (id.startsWith('gear:')) return buildGunDisplay(id.slice(5), materials);
  const spec = propSpec(id);
  if (!spec) return null;
  const parts = teamParts(prop, materials);
  const group = new THREE.Group();
  switch (id) {
    case 'crate':
      group.add(clayBox(parts, 'Body', 1.2, 1.2, 1.2, 0, 0.6, 0));
      group.add(clayBox(parts, 'Dark', 1.24, 0.1, 1.24, 0, 0.28, 0));
      group.add(clayBox(parts, 'Dark', 1.24, 0.1, 1.24, 0, 0.92, 0));
      break;
    case 'crate_small':
      group.add(clayBox(parts, 'Body', 0.7, 0.7, 0.7, 0, 0.35, 0));
      group.add(clayBox(parts, 'Dark', 0.73, 0.07, 0.73, 0, 0.5, 0));
      break;
    case 'barrel': {
      const drum = clayCylinder(parts, 'Body', 0.3, 0.3, 0.9, 12);
      drum.position.y = 0.45;
      group.add(drum);
      for (const y of [0.26, 0.64]) {
        const band = clayCylinder(parts, 'Dark', 0.31, 0.31, 0.08, 12);
        band.position.y = y;
        group.add(band);
      }
      const cap = clayCylinder(parts, 'Trim', 0.16, 0.16, 0.04, 10);
      cap.position.set(0.12, 0.91, 0);
      group.add(cap);
      break;
    }
    case 'pallet': {
      for (let i = 0; i < 3; i++) {
        group.add(clayBox(parts, 'Body', 1.2, 0.05, 0.28, 0, 0.13, -0.34 + i * 0.34));
      }
      for (const z of [-0.42, 0, 0.42]) {
        group.add(clayBox(parts, 'Trim', 1.2, 0.06, 0.1, 0, 0.04, z));
      }
      break;
    }
    case 'pipe_stack': {
      for (let i = 0; i < 3; i++) {
        const pipe = clayCylinder(parts, 'Trim', 0.13, 0.13, 2.4, 10);
        pipe.rotation.z = Math.PI / 2;
        pipe.position.set(0, 0.2 + (i === 1 ? 0.22 : 0), -0.16 + i * 0.16);
        group.add(pipe);
      }
      group.add(clayBox(parts, 'Dark', 0.12, 0.2, 0.7, -0.9, 0.1, 0));
      group.add(clayBox(parts, 'Dark', 0.12, 0.2, 0.7, 0.9, 0.1, 0));
      break;
    }
    case 'sandbags': {
      for (let row = 0; row < 3; row++) {
        const count = 3 - (row % 2);
        for (let i = 0; i < count; i++) {
          const bag = clayBox(
            parts,
            'Body',
            0.5,
            0.22,
            0.36,
            -0.5 + i * 0.5 + (row % 2) * 0.25,
            0.12 + row * 0.22,
            0,
          );
          bag.rotation.y = (i % 2 === 0 ? 1 : -1) * 0.05;
          group.add(bag);
        }
      }
      break;
    }
    case 'toolbox': {
      group.add(clayBox(parts, 'Body', 1.2, 0.6, 0.6, 0, 0.3, 0));
      group.add(clayBox(parts, 'Accent', 1.22, 0.12, 0.62, 0, 0.66, 0));
      group.add(clayBox(parts, 'Trim', 0.3, 0.06, 0.06, 0, 0.74, 0));
      for (const sx of [-0.5, 0.5]) {
        group.add(clayBox(parts, 'Dark', 0.08, 0.36, 0.08, sx, 0.18, 0.24));
      }
      break;
    }
    case 'cone': {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.75, 10), parts.body);
      cone.name = 'Body';
      cone.position.y = 0.375;
      cone.castShadow = true;
      group.add(cone);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.19, 0.14, 10), parts.accent);
      band.name = 'Accent';
      band.position.y = 0.42;
      group.add(band);
      group.add(clayBox(parts, 'Dark', 0.46, 0.05, 0.46, 0, 0.025, 0));
      break;
    }
    case 'bollard': {
      const post = clayCylinder(parts, 'Body', 0.14, 0.14, 0.9, 10);
      post.position.y = 0.45;
      group.add(post);
      const cap = claySphere(parts, 'Accent', 0.15);
      cap.position.y = 0.9;
      group.add(cap);
      break;
    }
    case 'signpost': {
      const pole = clayCylinder(parts, 'Body', 0.09, 0.11, 2.6, 8);
      pole.position.y = 1.3;
      group.add(pole);
      const board = clayBox(parts, 'Accent', 0.06, 0.5, 0.9, 0, 2.35, 0.2);
      group.add(board);
      group.add(clayBox(parts, 'Dark', 0.1, 0.1, 0.1, 0, 2.1, 0.2));
      break;
    }
    case 'lamp': {
      const pole = clayCylinder(parts, 'Body', 0.1, 0.14, 4.6, 8);
      pole.position.y = 2.3;
      group.add(pole);
      const arm = clayBox(parts, 'Body', 0.12, 0.12, 0.9, 0, 4.6, 0.42);
      arm.rotation.x = -0.2;
      group.add(arm);
      const head = clayBox(parts, 'Dark', 0.34, 0.18, 0.6, 0, 4.44, 0.86);
      group.add(head);
      const lampGlass = clayBox(parts, 'Accent', 0.3, 0.08, 0.5, 0, 4.34, 0.86);
      group.add(lampGlass);
      group.add(clayBox(parts, 'Dark', 0.4, 0.12, 0.4, 0, 0.06, 0));
      break;
    }
    case 'fence': {
      for (const sx of [-0.95, 0.95]) {
        group.add(clayBox(parts, 'Body', 0.12, 1.4, 0.12, sx, 0.7, 0));
      }
      group.add(clayBox(parts, 'Body', 2.0, 0.12, 0.1, 0, 1.34, 0));
      group.add(clayBox(parts, 'Body', 2.0, 0.12, 0.1, 0, 0.2, 0));
      for (let i = 0; i < 5; i++) {
        group.add(clayBox(parts, 'Body', 0.12, 1.2, 0.08, -0.8 + i * 0.4, 0.7, 0));
      }
      break;
    }
    case 'barrier': {
      group.add(clayBox(parts, 'Body', 2.4, 0.78, 0.5, 0, 0.39, 0));
      group.add(clayBox(parts, 'Body', 2.4, 0.12, 0.62, 0, 0.84, 0));
      group.add(clayBox(parts, 'Accent', 0.5, 0.5, 0.06, -0.5, 0.5, 0.27));
      group.add(clayBox(parts, 'Accent', 0.5, 0.5, 0.06, 0.5, 0.5, 0.27));
      break;
    }
    case 'road_plate': {
      group.add(clayBox(parts, 'Dark', 2.0, 0.08, 1.5, 0, 0.05, 0));
      for (let i = 0; i < 5; i++) {
        group.add(clayBox(parts, 'Trim', 1.9, 0.02, 0.1, 0, 0.09, -0.6 + i * 0.3));
      }
      break;
    }
    case 'kerb': {
      group.add(clayBox(parts, 'Body', 1.0, 0.3, 0.4, 0, 0.15, 0));
      group.add(clayBox(parts, 'Trim', 1.0, 0.05, 0.14, 0, 0.31, 0));
      break;
    }
    case 'bench': {
      group.add(clayBox(parts, 'Body', 1.8, 0.1, 0.6, 0, 0.45, 0));
      group.add(clayBox(parts, 'Body', 1.8, 0.42, 0.1, 0, 0.7, -0.26));
      for (const sx of [-0.75, 0.75]) {
        group.add(clayBox(parts, 'Dark', 0.1, 0.45, 0.5, sx, 0.22, 0));
      }
      break;
    }
    case 'vent': {
      group.add(clayBox(parts, 'Body', 1.0, 0.62, 1.0, 0, 0.31, 0));
      group.add(clayBox(parts, 'Dark', 1.1, 0.18, 1.1, 0, 0.7, 0));
      group.add(clayBox(parts, 'Trim', 0.6, 0.1, 0.6, 0, 0.83, 0));
      break;
    }
    case 'chimney': {
      group.add(clayBox(parts, 'Body', 0.9, 2.1, 0.9, 0, 1.05, 0));
      group.add(clayBox(parts, 'Trim', 1.0, 0.12, 1.0, 0, 2.1, 0));
      const pot = clayCylinder(parts, 'Dark', 0.24, 0.2, 0.42, 10);
      pot.position.y = 2.36;
      group.add(pot);
      break;
    }
    case 'water_tank': {
      for (const sx of [-0.6, 0.6]) {
        for (const sz of [-0.6, 0.6]) {
          group.add(clayBox(parts, 'Trim', 0.1, 1.2, 0.1, sx, 0.6, sz));
        }
      }
      const tank = clayCylinder(parts, 'Body', 0.8, 0.8, 1.2, 12);
      tank.position.y = 1.8;
      group.add(tank);
      const lid = clayCylinder(parts, 'Dark', 0.82, 0.82, 0.1, 12);
      lid.position.y = 2.45;
      group.add(lid);
      break;
    }
    case 'aerial': {
      const mast = clayCylinder(parts, 'Trim', 0.05, 0.07, 3.0, 6);
      mast.position.y = 1.5;
      group.add(mast);
      for (let i = 0; i < 4; i++) {
        const bar = clayBox(parts, 'Trim', 0.5 - i * 0.08, 0.03, 0.03, 0, 1.4 + i * 0.45, 0);
        group.add(bar);
      }
      group.add(clayBox(parts, 'Dark', 0.3, 0.1, 0.3, 0, 0.05, 0));
      break;
    }
    case 'tree': {
      const trunk = clayCylinder(parts, 'Trim', 0.22, 0.3, 2.4, 8);
      trunk.position.y = 1.2;
      group.add(trunk);
      group.add(clayBox(parts, 'Body', 2.2, 1.2, 2.0, 0, 3.0, 0));
      group.add(clayBox(parts, 'Body', 1.6, 1.0, 1.5, 0.4, 3.9, 0.2));
      group.add(clayBox(parts, 'Body', 1.3, 0.9, 1.2, -0.4, 4.4, -0.2));
      break;
    }
    case 'bush': {
      for (const [x, y, z, r] of [
        [0, 0.42, 0, 0.5],
        [0.42, 0.34, 0.18, 0.38],
        [-0.32, 0.3, -0.24, 0.34],
      ] as const) {
        const bush = claySphere(parts, 'Body', r);
        bush.position.set(x, y, z);
        bush.scale.set(1, 0.85, 1);
        group.add(bush);
      }
      break;
    }
    case 'boulder': {
      const rock = claySphere(parts, 'Body', 0.72);
      rock.position.y = 0.52;
      rock.scale.set(1.05, 0.78, 0.9);
      group.add(rock);
      const chip = claySphere(parts, 'Body', 0.3);
      chip.position.set(0.5, 0.18, 0.3);
      group.add(chip);
      break;
    }
    case 'tyres': {
      for (let i = 0; i < 3; i++) {
        const tyre = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.12, 8, 16), parts.dark);
        tyre.name = 'Dark';
        tyre.rotation.x = Math.PI / 2;
        tyre.position.y = 0.16 + i * 0.22;
        tyre.castShadow = true;
        group.add(tyre);
      }
      break;
    }
    case 'rubble': {
      const chunks: [number, number, number, number, number][] = [
        [0, 0.18, 0, 0.5, 0.3],
        [0.42, 0.14, 0.3, 0.36, 0.5],
        [-0.38, 0.12, -0.26, 0.4, 0.7],
        [0.1, 0.42, -0.2, 0.3, 1.1],
      ];
      for (const [x, y, z, size, rot] of chunks) {
        const chunk = clayBox(parts, 'Body', size, size * 0.7, size * 0.8, x, y, z);
        chunk.rotation.set(0.2, rot, 0.15);
        group.add(chunk);
      }
      break;
    }
    case 'broken_wall': {
      group.add(clayBox(parts, 'Body', 3.0, 1.9, 0.4, 0, 0.95, 0));
      group.add(clayBox(parts, 'Dark', 0.8, 1.2, 0.42, 0.6, 1.3, 0));
      group.add(clayBox(parts, 'Body', 0.7, 0.6, 0.42, 1.1, 1.6, 0));
      group.add(clayBox(parts, 'Trim', 3.0, 0.12, 0.5, 0, 1.9, 0));
      break;
    }

    // --- The clay military kit -------------------------------------------------
    case 'army_tank':
    case 'army_carrier':
    case 'army_missile_truck':
    case 'army_radar_van':
    case 'army_turret': {
      const piece =
        id === 'army_tank'
          ? buildArmyTank(parts)
          : id === 'army_carrier'
            ? buildArmyCarrier(parts)
            : id === 'army_missile_truck'
              ? buildArmyMissileTruck(parts)
              : id === 'army_radar_van'
                ? buildArmyRadarVan(parts)
                : buildArmyGunTurret(parts);
      piece.root.scale.setScalar(CLAY_SCALE);
      group.add(piece.root);
      if (piece.turning) {
        piece.turning.name = 'turret';
      }
      break;
    }

    // --- The defence towers ----------------------------------------------------
    case 'tower_gun':
    case 'tower_arc':
    case 'tower_mortar': {
      const kind = id === 'tower_gun' ? 'gun' : id === 'tower_arc' ? 'arc' : 'mortar';
      const piece = buildDefenceTower(
        parts,
        kind,
        spec.range ?? 10,
        materials.accent.color,
      );
      group.add(piece.root);
      if (piece.turning) {
        piece.turning.name = 'turretHead';
      }
      break;
    }

    default:
      return null;
  }

  return group;
}

// --- The mode's own props ---------------------------------------------------------

export function buildPropMesh(prop: PropState, materials: ClayMaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  const isBlue = prop.team === 'blue';
  const teamMat = isBlue ? materials.accent : materials.enemyDark;
  const glowMat = isBlue ? materials.accentEmissive : materials.crateOrange;

  const catalogue = buildCatalogueProp(propInstanceId(prop) ?? '', prop, materials);
  if (catalogue) {
    g.add(catalogue);
    g.position.set(prop.position.x, prop.position.y, prop.position.z);
    // A defence tower is turned by its own head, so the body keeps its
    // heading and the head takes the aim.
    const id = propInstanceId(prop) ?? '';
    g.rotation.y = id.startsWith('tower_') ? 0 : (prop.yaw ?? 0);
    return g;
  }

  if (prop.kind === 'crate' || prop.kind === 'resource') {
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.58, 0.68), materials.crateOrange);
    box.position.y = 0.29;
    box.castShadow = true;
    box.receiveShadow = true;
    g.add(box);

    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.09, 0.72), materials.recessDark);
    strap.position.y = 0.29;
    g.add(strap);
  } else if (prop.kind === 'flag') {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.2, 6), materials.metalWire);
    pole.position.y = 1.1;
    pole.castShadow = true;
    g.add(pole);

    const cloth = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.45, 0.05), teamMat);
    cloth.position.set(0.38, 1.9, 0);
    cloth.castShadow = true;
    g.add(cloth);
  } else if (prop.kind === 'checkpoint') {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.07, 8, 24), materials.accentEmissive);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.12;
    g.add(ring);
  } else if (prop.kind === 'tower') {
    // The tower defence turret: a plinth, a turning head and a muzzle.
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.44, 0.65, 8), materials.clayPrimary);
    base.position.y = 0.325;
    base.castShadow = true;
    g.add(base);

    const head = new THREE.Group();
    head.name = 'turretHead';
    head.position.y = 0.82;

    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.32, 0.52), teamMat);
    housing.castShadow = true;
    head.add(housing);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.55, 6), materials.recessDark);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0, 0.42);
    head.add(barrel);

    const muzzle = new THREE.Object3D();
    muzzle.name = 'muzzle';
    muzzle.position.set(0, 0, 0.72);
    head.add(muzzle);

    g.add(head);
    g.add(buildRangeRing(10, materials.accent.color));
  } else if (prop.kind === 'hq') {
    // The command centre: a reinforced slab, a command tower, a spinning radar
    // dish and a beacon.
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.5, 3.8), materials.claySecondary);
    plinth.position.y = 0.25;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    g.add(plinth);

    const bunker = new THREE.Mesh(new THREE.BoxGeometry(2.9, 1.45, 2.6), materials.clayPrimary);
    bunker.position.y = 1.22;
    bunker.castShadow = true;
    bunker.receiveShadow = true;
    g.add(bunker);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(3.02, 0.24, 2.72), teamMat);
    stripe.position.y = 1.85;
    g.add(stripe);

    const bridge = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.75, 1.4), materials.clayTrim);
    bridge.position.set(-0.4, 2.28, -0.2);
    bridge.castShadow = true;
    g.add(bridge);

    const win = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.24, 1.44), materials.windowGlow);
    win.position.set(-0.4, 2.34, -0.2);
    g.add(win);

    const radarGroup = new THREE.Group();
    radarGroup.name = 'radarDish';
    radarGroup.position.set(0.65, 2.35, 0.35);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.75, 6), materials.metalWire);
    radarGroup.add(mast);
    const dish = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.42, 0.12), teamMat);
    dish.position.y = 0.42;
    dish.rotation.x = -0.35;
    radarGroup.add(dish);
    g.add(radarGroup);

    addHealthBar(g, 3.45, 2.8, glowMat);
  } else if (prop.kind === 'supply_center') {
    // The supply centre: an open truck bay awning and resource crate stacks.
    const pad = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.22, 2.8), materials.claySecondary);
    pad.position.y = 0.11;
    pad.receiveShadow = true;
    g.add(pad);

    const hall = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.25, 1.4), materials.clayPrimary);
    hall.position.set(0, 0.84, -0.45);
    hall.castShadow = true;
    g.add(hall);

    const awning = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.18, 1.25), teamMat);
    awning.position.set(0, 1.32, 0.72);
    awning.castShadow = true;
    g.add(awning);

    const cargo = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.55, 0.65), materials.crateOrange);
    cargo.position.set(-0.65, 0.5, 0.65);
    g.add(cargo);

    addHealthBar(g, 2.3, 2.2, glowMat);
  } else if (prop.kind === 'barracks') {
    // The barracks: an arched garrison hall with twin watch pillars.
    const pad = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.25, 2.6), materials.claySecondary);
    pad.position.y = 0.125;
    pad.receiveShadow = true;
    g.add(pad);

    const body = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.25, 2.0), materials.clayPrimary);
    body.position.y = 0.87;
    body.castShadow = true;
    g.add(body);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.22, 2.15), teamMat);
    roof.position.y = 1.56;
    g.add(roof);

    const door = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.82, 0.14), materials.windowGlow);
    door.position.set(0, 0.64, 0.98);
    g.add(door);

    for (const sx of [-1.02, 1.02]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.7, 0.3), materials.clayTrim);
      pillar.position.set(sx, 0.85, 0.95);
      pillar.castShadow = true;
      g.add(pillar);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.24), materials.accentEmissive);
      lamp.position.set(sx, 1.78, 0.95);
      g.add(lamp);
    }

    addHealthBar(g, 2.35, 2.1, glowMat);
  } else if (prop.kind === 'war_factory') {
    // The war factory: a wide vehicle hangar bay, a gantry arch and smokestacks.
    const apron = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.24, 3.6), materials.claySecondary);
    apron.position.y = 0.12;
    apron.receiveShadow = true;
    g.add(apron);

    const bayL = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.7, 2.9), materials.clayPrimary);
    bayL.position.set(-1.32, 1.05, -0.1);
    bayL.castShadow = true;
    g.add(bayL);

    const bayR = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.7, 2.9), materials.clayPrimary);
    bayR.position.set(1.32, 1.05, -0.1);
    bayR.castShadow = true;
    g.add(bayR);

    const gantry = new THREE.Mesh(new THREE.BoxGeometry(3.55, 0.34, 2.95), materials.clayTrim);
    gantry.position.set(0, 1.98, -0.1);
    gantry.castShadow = true;
    g.add(gantry);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.2, 0.45), teamMat);
    stripe.position.set(0, 1.98, 1.22);
    g.add(stripe);

    const bayGlow = new THREE.Mesh(new THREE.BoxGeometry(1.75, 1.25, 0.45), materials.windowGlow);
    bayGlow.position.set(0, 0.85, -1.1);
    g.add(bayGlow);

    for (const sx of [-1.25, 1.25]) {
      const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.95, 8), materials.recessDark);
      stack.position.set(sx, 2.55, -0.95);
      stack.castShadow = true;
      g.add(stack);
    }

    addHealthBar(g, 3.35, 2.6, glowMat);
  } else if (prop.kind === 'turret') {
    // The RTS gun turret: a sandbagged base and a head that turns on its own.
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.86, 0.85, 8), materials.claySecondary);
    base.position.y = 0.425;
    base.castShadow = true;
    g.add(base);

    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const bag = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.2, 0.26), materials.recessDark);
      bag.position.set(Math.cos(a) * 0.62, 0.86, Math.sin(a) * 0.62);
      bag.rotation.y = -a;
      g.add(bag);
    }

    const turretHead = new THREE.Group();
    turretHead.name = 'turretHead';
    turretHead.position.y = 1.02;

    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.44, 0.92), teamMat);
    housing.castShadow = true;
    turretHead.add(housing);

    const band = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.1, 0.6), teamMat);
    band.position.y = 0.16;
    turretHead.add(band);

    for (const bx of [-0.16, 0.16]) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.88, 6), materials.recessDark);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(bx, 0, 0.65);
      turretHead.add(barrel);
    }

    const muzzle = new THREE.Object3D();
    muzzle.name = 'muzzle';
    muzzle.position.set(0, 0, 1.1);
    turretHead.add(muzzle);

    g.add(turretHead);
    addHealthBar(g, 1.85, 1.3, glowMat);
  } else if (prop.kind === 'bomb_planted') {
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.3), materials.recessDark);
    pack.position.y = 0.11;
    g.add(pack);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), materials.accentEmissive);
    beacon.position.y = 0.25;
    g.add(beacon);
  } else if (prop.kind === 'hazard') {
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.9, 6), materials.enemyDark);
    spike.position.y = 0.45;
    spike.castShadow = true;
    g.add(spike);
  }

  g.position.set(prop.position.x, prop.position.y, prop.position.z);
  return g;
}
