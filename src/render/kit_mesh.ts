import * as THREE from 'three';
import { ClayMaterialLibrary } from './materials.ts';

/**
 * The clay kit: the pieces the game builds out of boxes and cylinders.
 *
 * Every part is flat shaded with no textures and no UVs. The clay look is
 * carried by the material each part is *named* after, the way the reference
 * project names the surfaces of its Blender models:
 *
 *   Body   - clay grey, the bulk of the piece
 *   Accent - the team colour, and only the accent parts take it
 *   Dark   - tracks, tyres, rubber, the deep recesses
 *   Trim   - metal: barrels, rails, brackets
 *   Barrel - the pale grey of a gun barrel
 *
 * A piece that turns (a turret, a radar dish, a missile rack) is built as a
 * group whose origin sits on the axis it turns about, so turning it never
 * swings it sideways.
 */

export type ClayPartName = 'Body' | 'Accent' | 'Dark' | 'Trim' | 'Barrel';

export interface ClayParts {
  body: THREE.Material;
  accent: THREE.Material;
  dark: THREE.Material;
  trim: THREE.Material;
  barrel: THREE.Material;
}

/**
 * The five house materials. `useAccent` is false for the pieces that must
 * stay monochrome (an enemy unit, a neutral prop).
 */
export function clayParts(materials: ClayMaterialLibrary, useAccent: boolean): ClayParts {
  return {
    body: useAccent ? materials.clayPrimary : materials.enemyLight,
    accent: useAccent ? materials.accent : materials.enemyDark,
    dark: materials.recessDark,
    trim: materials.metalWire,
    barrel: materials.clayTrim,
  };
}

/** Names a mesh after the clay material it wears, the way a model does. */
export function clay(mesh: THREE.Mesh, name: ClayPartName): THREE.Mesh {
  mesh.name = name;
  mesh.castShadow = true;
  return mesh;
}

export function clayBox(
  parts: ClayParts,
  name: ClayPartName,
  w: number,
  h: number,
  d: number,
  x = 0,
  y = 0,
  z = 0,
): THREE.Mesh {
  const m = clay(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), matFor(parts, name)), name);
  m.position.set(x, y, z);
  return m;
}

export function clayCylinder(
  parts: ClayParts,
  name: ClayPartName,
  radiusTop: number,
  radiusBottom: number,
  height: number,
  segments = 8,
): THREE.Mesh {
  return clay(
    new THREE.Mesh(
      new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments),
      matFor(parts, name),
    ),
    name,
  );
}

export function claySphere(
  parts: ClayParts,
  name: ClayPartName,
  radius: number,
): THREE.Mesh {
  return clay(new THREE.Mesh(new THREE.IcosahedronGeometry(radius, 0), matFor(parts, name)), name);
}

function matFor(parts: ClayParts, name: ClayPartName): THREE.Material {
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

/** A cylinder laid along the Z axis, the way a gun barrel sits. */
export function clayTubeZ(
  parts: ClayParts,
  name: ClayPartName,
  radius: number,
  length: number,
  segments = 8,
): THREE.Mesh {
  const m = clayCylinder(parts, name, radius, radius, length, segments);
  m.rotation.x = Math.PI / 2;
  return m;
}

/**
 * The flat ring that shows a tower's reach on the ground.
 *
 * It is drawn as a thin unlit ring so it reads as a marker on the clay rather
 * than as a solid piece of the model.
 */
export function buildRangeRing(radius: number, color: THREE.Color): THREE.Mesh {
  const geo = new THREE.RingGeometry(radius - 0.12, radius, 64);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'rangeRing';
  mesh.position.y = 0.03;
  mesh.renderOrder = 1;
  return mesh;
}

/**
 * The clay military kit: the tank, the tracked carrier, the missile truck, the
 * radar van and the sandbag gun turret.
 *
 * The models are built at **true size** - the tank is 6.9 m long - and the
 * caller scales them by `CLAY_SCALE` when they stand in the clay world.
 */

const ARMY_TURRET_BAND = 'Accent';

export interface KitPiece {
  root: THREE.Group;
  /** The group that turns, when the piece has one. */
  turning?: THREE.Group;
  /** The world-local point the muzzle sits at, when the piece has one. */
  muzzle?: THREE.Object3D;
}

/** The medium tank: sloped hull, two tracks, a turret that turns on its own. */
export function buildArmyTank(parts: ClayParts): KitPiece {
  const root = new THREE.Group();
  root.name = 'body';

  const hull = clayBox(parts, 'Body', 3.4, 1.0, 6.6, 0, 1.35, 0);
  root.add(hull);

  const glacis = clayBox(parts, 'Body', 3.2, 0.7, 1.9, 0, 1.35, 3.1);
  glacis.rotation.x = -0.42;
  root.add(glacis);

  const deck = clayBox(parts, 'Body', 3.5, 0.22, 5.4, 0, 1.92, -0.5);
  root.add(deck);

  for (const sx of [-1.42, 1.42]) {
    const track = clayBox(parts, 'Dark', 0.78, 1.0, 6.9, sx, 0.5, 0);
    root.add(track);
    const skirt = clayBox(parts, 'Body', 0.86, 0.42, 6.2, sx * 0.94, 1.28, 0);
    root.add(skirt);
    for (let i = -2; i <= 2; i++) {
      const roadWheel = clayCylinder(parts, 'Dark', 0.46, 0.46, 0.24, 10);
      roadWheel.rotation.z = Math.PI / 2;
      roadWheel.position.set(sx * 0.9, 0.52, i * 1.25);
      root.add(roadWheel);
    }
  }

  // The turret turns about its own axis: the group's origin sits on the axis.
  const turret = new THREE.Group();
  turret.name = 'turret';
  turret.position.set(0, 1.98, -0.4);

  const turretBox = clayBox(parts, 'Body', 2.3, 0.95, 2.9, 0, 0.48, 0);
  turret.add(turretBox);

  const band = clayBox(parts, ARMY_TURRET_BAND, 2.36, 0.22, 2.2, 0, 0.72, 0.1);
  turret.add(band);

  const hatch = clayCylinder(parts, 'Dark', 0.52, 0.52, 0.14, 10);
  hatch.position.set(0.5, 1.0, -0.6);
  turret.add(hatch);

  const mantlet = clayBox(parts, 'Dark', 1.0, 0.72, 0.5, 0, 0.5, 1.5);
  turret.add(mantlet);

  const barrel = clayTubeZ(parts, 'Barrel', 0.15, 4.2);
  barrel.name = 'barrel';
  barrel.position.set(0, 0.5, 3.4);
  turret.add(barrel);

  const muzzle = new THREE.Object3D();
  muzzle.name = 'muzzle';
  muzzle.position.set(0, 0.5, 5.4);
  turret.add(muzzle);

  root.add(turret);
  return { root, turning: turret, muzzle };
}

/** The tracked carrier: a tall box hull on tracks with a small cupola. */
export function buildArmyCarrier(parts: ClayParts): KitPiece {
  const root = new THREE.Group();
  root.name = 'body';

  for (const sx of [-1.2, 1.2]) {
    const track = clayBox(parts, 'Dark', 0.72, 0.95, 6.4, sx, 0.48, 0);
    root.add(track);
    for (let i = -2; i <= 2; i++) {
      const roadWheel = clayCylinder(parts, 'Dark', 0.44, 0.44, 0.22, 10);
      roadWheel.rotation.z = Math.PI / 2;
      roadWheel.position.set(sx * 0.85, 0.5, i * 1.2);
      root.add(roadWheel);
    }
  }

  const hull = clayBox(parts, 'Body', 2.5, 1.7, 6.0, 0, 1.75, 0);
  root.add(hull);

  const roof = clayBox(parts, 'Body', 2.6, 0.2, 5.6, 0, 2.68, 0);
  root.add(roof);

  for (const sx of [-1.28, 1.28]) {
    const stripe = clayBox(parts, 'Accent', 0.06, 0.34, 5.2, sx, 1.9, 0);
    root.add(stripe);
  }

  const ramp = clayBox(parts, 'Dark', 2.2, 1.3, 0.16, 0, 1.5, 3.05);
  ramp.rotation.x = 0.22;
  root.add(ramp);

  const turret = new THREE.Group();
  turret.name = 'turret';
  turret.position.set(0, 2.78, 0.4);
  const cupola = clayCylinder(parts, 'Body', 0.62, 0.68, 0.44, 10);
  cupola.position.y = 0.22;
  turret.add(cupola);
  const cupolaBand = clayCylinder(parts, 'Accent', 0.7, 0.7, 0.14, 10);
  cupolaBand.position.y = 0.1;
  turret.add(cupolaBand);
  const hatch = clayBox(parts, 'Dark', 0.5, 0.16, 0.5, 0, 0.5, 0);
  turret.add(hatch);
  root.add(turret);

  return { root, turning: turret };
}

/** The missile truck: a wheeled truck with a rack of launch tubes. */
export function buildArmyMissileTruck(parts: ClayParts): KitPiece {
  const root = new THREE.Group();
  root.name = 'body';

  const chassis = clayBox(parts, 'Dark', 2.1, 0.4, 7.0, 0, 0.85, 0);
  root.add(chassis);

  const cab = clayBox(parts, 'Body', 2.4, 1.7, 2.1, 0, 1.9, 2.4);
  root.add(cab);

  const windscreen = clayBox(parts, 'Dark', 2.0, 0.7, 0.12, 0, 2.2, 3.44);
  root.add(windscreen);

  const grille = clayBox(parts, 'Trim', 2.2, 0.5, 0.14, 0, 1.45, 3.46);
  root.add(grille);

  const bumper = clayBox(parts, 'Trim', 2.5, 0.3, 0.24, 0, 1.05, 3.5);
  root.add(bumper);

  const bed = clayBox(parts, 'Body', 2.4, 0.5, 4.2, 0, 1.3, -0.9);
  root.add(bed);

  const rack = new THREE.Group();
  rack.name = 'rack';
  rack.position.set(0, 1.55, -0.9);
  const frame = clayBox(parts, 'Trim', 2.0, 0.12, 3.4, 0, 0.06, 0);
  rack.add(frame);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 2; j++) {
      const tube = clayCylinder(parts, j === 0 && i === 0 ? 'Accent' : 'Dark', 0.26, 0.26, 3.2, 10);
      tube.rotation.x = Math.PI / 2;
      tube.position.set(-0.5 + j * 1.0, 0.42, 0);
      rack.add(tube);
      const cap = clayCylinder(parts, 'Trim', 0.28, 0.28, 0.12, 10);
      cap.rotation.x = Math.PI / 2;
      cap.position.set(-0.5 + j * 1.0, 0.42, 1.62);
      rack.add(cap);
    }
  }
  root.add(rack);

  const wheelGeoRadius = 0.62;
  for (const [wx, wz] of [
    [-1.1, 2.3],
    [1.1, 2.3],
    [-1.1, -1.6],
    [1.1, -1.6],
  ]) {
    const wheel = clayCylinder(parts, 'Dark', wheelGeoRadius, wheelGeoRadius, 0.42, 12);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(wx, wheelGeoRadius, wz);
    root.add(wheel);
  }

  return { root, turning: rack };
}

/** The radar van: a boxy van with a dish on the roof that turns. */
export function buildArmyRadarVan(parts: ClayParts): KitPiece {
  const root = new THREE.Group();
  root.name = 'body';

  const body = clayBox(parts, 'Body', 2.3, 1.9, 4.4, 0, 1.5, 0);
  root.add(body);

  const nose = clayBox(parts, 'Body', 2.2, 1.2, 1.4, 0, 1.2, 2.7);
  root.add(nose);

  const windscreen = clayBox(parts, 'Dark', 1.9, 0.7, 0.12, 0, 1.6, 3.36);
  root.add(windscreen);

  const stripe = clayBox(parts, 'Accent', 2.34, 0.3, 4.0, 0, 1.1, 0);
  root.add(stripe);

  const dish = new THREE.Group();
  dish.name = 'dish';
  dish.position.set(0, 2.45, -0.3);
  const mast = clayCylinder(parts, 'Trim', 0.12, 0.14, 0.5, 8);
  mast.position.y = 0.25;
  dish.add(mast);
  const panel = clayBox(parts, 'Body', 1.5, 0.9, 0.12, 0, 0.85, 0);
  panel.rotation.x = -0.4;
  dish.add(panel);
  const face = clayBox(parts, 'Accent', 1.2, 0.7, 0.06, 0, 0.85, 0.1);
  face.rotation.x = -0.4;
  dish.add(face);
  root.add(dish);

  const aerial = clayCylinder(parts, 'Trim', 0.03, 0.03, 1.6, 6);
  aerial.position.set(0.9, 3.1, -1.6);
  root.add(aerial);

  for (const [wx, wz] of [
    [-1.05, 1.8],
    [1.05, 1.8],
    [-1.05, -1.5],
    [1.05, -1.5],
  ]) {
    const wheel = clayCylinder(parts, 'Dark', 0.5, 0.5, 0.34, 12);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(wx, 0.5, wz);
    root.add(wheel);
  }

  return { root, turning: dish };
}

/** The sandbag gun turret: the tower you place to stop a column. */
export function buildArmyGunTurret(parts: ClayParts): KitPiece {
  const root = new THREE.Group();
  root.name = 'body';

  const plinth = clayCylinder(parts, 'Body', 1.0, 1.1, 0.5, 10);
  plinth.position.y = 0.25;
  root.add(plinth);

  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const bag = clayBox(parts, 'Dark', 0.5, 0.26, 0.34, Math.cos(a) * 0.82, 0.62, Math.sin(a) * 0.82);
    bag.rotation.y = -a;
    root.add(bag);
  }

  const turret = new THREE.Group();
  turret.name = 'turret';
  turret.position.set(0, 0.75, 0);
  const housing = clayBox(parts, 'Body', 1.1, 0.6, 1.2, 0, 0.3, 0);
  turret.add(housing);
  const band = clayBox(parts, 'Accent', 1.16, 0.16, 0.6, 0, 0.42, 0.1);
  turret.add(band);
  const barrel = clayTubeZ(parts, 'Barrel', 0.1, 2.0);
  barrel.name = 'barrel';
  barrel.position.set(0, 0.32, 1.4);
  turret.add(barrel);
  const muzzle = new THREE.Object3D();
  muzzle.name = 'muzzle';
  muzzle.position.set(0, 0.32, 2.4);
  turret.add(muzzle);
  root.add(turret);

  return { root, turning: turret, muzzle };
}

/**
 * The defence towers: a mast, a turning head and a muzzle, with the reach
 * drawn on the ground.
 */
export function buildDefenceTower(
  parts: ClayParts,
  kind: 'gun' | 'arc' | 'mortar',
  range: number,
  accentColor: THREE.Color,
): KitPiece {
  const root = new THREE.Group();
  root.name = 'body';

  const base = clayCylinder(parts, 'Dark', 0.62, 0.72, 0.34, 10);
  base.position.y = 0.17;
  root.add(base);

  const head = new THREE.Group();
  head.name = 'turret';
  head.position.set(0, 0.34, 0);

  let muzzle: THREE.Object3D | undefined;

  if (kind === 'gun') {
    const mast = clayCylinder(parts, 'Trim', 0.16, 0.22, 2.5, 8);
    mast.position.y = 1.25;
    root.add(mast);

    const collar = clayCylinder(parts, 'Body', 0.36, 0.36, 0.24, 10);
    collar.position.y = 2.45;
    root.add(collar);

    const platform = clayBox(parts, 'Body', 1.0, 0.18, 1.0, 0, 0.09, 0);
    head.add(platform);

    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const bag = clayBox(parts, 'Dark', 0.34, 0.2, 0.24, Math.cos(a) * 0.42, 0.26, Math.sin(a) * 0.42);
      bag.rotation.y = -a;
      head.add(bag);
    }

    const housing = clayBox(parts, 'Body', 0.5, 0.36, 0.6, 0, 0.5, 0);
    head.add(housing);
    const barrel = clayTubeZ(parts, 'Barrel', 0.075, 1.5);
    barrel.name = 'barrel';
    barrel.position.set(0, 0.5, 0.9);
    head.add(barrel);
    const flash = clayBox(parts, 'Accent', 0.14, 0.14, 0.2, 0, 0.5, 1.6);
    head.add(flash);
    muzzle = new THREE.Object3D();
    muzzle.name = 'muzzle';
    muzzle.position.set(0, 0.5, 1.7);
    head.add(muzzle);
  } else if (kind === 'arc') {
    const mast = clayCylinder(parts, 'Trim', 0.14, 0.2, 2.2, 8);
    mast.position.y = 1.1;
    root.add(mast);

    const collar = clayCylinder(parts, 'Body', 0.32, 0.32, 0.22, 10);
    collar.position.y = 2.2;
    root.add(collar);

    const platform = clayBox(parts, 'Body', 0.8, 0.16, 0.8, 0, 0.08, 0);
    head.add(platform);

    const pylon = clayCylinder(parts, 'Body', 0.14, 0.3, 0.9, 8);
    pylon.position.y = 0.55;
    head.add(pylon);

    const coil = clayCylinder(parts, 'Accent', 0.26, 0.26, 0.42, 10);
    coil.position.y = 1.05;
    head.add(coil);

    const tip = claySphere(parts, 'Accent', 0.2);
    tip.position.y = 1.42;
    head.add(tip);

    muzzle = new THREE.Object3D();
    muzzle.name = 'muzzle';
    muzzle.position.set(0, 1.42, 0);
    head.add(muzzle);
  } else {
    const plinth = clayBox(parts, 'Body', 1.2, 0.5, 1.2, 0, 0.25, 0);
    root.add(plinth);

    const platform = clayBox(parts, 'Body', 1.1, 0.16, 1.1, 0, 0.08, 0);
    head.add(platform);

    const tub = clayCylinder(parts, 'Body', 0.44, 0.34, 0.5, 10);
    tub.position.set(0, 0.36, 0);
    tub.rotation.x = -0.42;
    head.add(tub);

    const lip = clayCylinder(parts, 'Dark', 0.48, 0.48, 0.12, 10);
    lip.position.set(0, 0.5, 0.16);
    lip.rotation.x = -0.42;
    head.add(lip);

    const shell = clayCylinder(parts, 'Accent', 0.08, 0.08, 0.7, 8);
    shell.position.set(0, 0.78, 0.22);
    shell.rotation.x = -0.42;
    head.add(shell);

    muzzle = new THREE.Object3D();
    muzzle.name = 'muzzle';
    muzzle.position.set(0, 0.95, 0.35);
    head.add(muzzle);
  }

  root.add(head);
  root.add(buildRangeRing(range, accentColor));

  return { root, turning: head, muzzle };
}
