import * as THREE from 'three';
import type { PropState } from '../core/types.ts';
import { ClayMaterialLibrary } from './materials.ts';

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

export function buildPropMesh(prop: PropState, materials: ClayMaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  const isBlue = prop.team === 'blue';
  const teamMat = isBlue ? materials.accent : materials.enemyDark;
  const glowMat = isBlue ? materials.accentEmissive : materials.crateOrange;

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
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.44, 0.65, 8), materials.clayPrimary);
    base.position.y = 0.325;
    base.castShadow = true;
    g.add(base);

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.32, 0.52), materials.accent);
    head.position.y = 0.82;
    head.castShadow = true;
    g.add(head);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.55, 6), materials.recessDark);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.82, 0.42);
    g.add(barrel);
  } else if (prop.kind === 'hq') {
    // C&C Generals Command Center: reinforced slab, command tower, spinning radar dish & beacon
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
    // C&C Generals Supply Center: open truck bay awning + resource crate stacks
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
    // C&C Generals Barracks: arched garrison hall with twin watch pillars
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

    addHealthBar(g, 2.35, 2.1, glowMat);
  } else if (prop.kind === 'war_factory') {
    // C&C Generals War Factory: wide vehicle hangar bay, gantry arch & smokestacks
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
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.86, 0.85, 8), materials.claySecondary);
    base.position.y = 0.425;
    base.castShadow = true;
    g.add(base);

    const turretHead = new THREE.Group();
    turretHead.name = 'turretHead';
    turretHead.position.y = 1.02;

    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.44, 0.92), teamMat);
    housing.castShadow = true;
    turretHead.add(housing);

    for (const bx of [-0.16, 0.16]) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.88, 6), materials.recessDark);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(bx, 0, 0.65);
      turretHead.add(barrel);
    }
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
