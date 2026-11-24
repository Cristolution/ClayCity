import * as THREE from 'three';
import { wrapAngle } from '../core/math.ts';
import type { VehicleDefinition, VehicleState } from '../core/types.ts';
import { ClayMaterialLibrary } from './materials.ts';

export interface VehicleRig {
  root: THREE.Group;
  turret?: THREE.Group;
  wheels: THREE.Mesh[];
  dispose: () => void;
}

export function buildVehicleRig(
  def: VehicleDefinition,
  materials: ClayMaterialLibrary,
  useAccent: boolean,
): VehicleRig {
  const root = new THREE.Group();
  const bodyMat = useAccent ? materials.clayPrimary : materials.enemyLight;
  const trimMat = useAccent ? materials.accent : materials.enemyDark;
  const wheelMat = materials.recessDark;
  const wheels: THREE.Mesh[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };

  let turret: THREE.Group | undefined;

  if (def.kind === 'motorcycle') {
    const frame = new THREE.Mesh(track(new THREE.BoxGeometry(0.42, 0.36, 1.45)), bodyMat);
    frame.position.set(0, 0.46, 0);
    frame.castShadow = true;
    root.add(frame);

    const tank = new THREE.Mesh(track(new THREE.BoxGeometry(0.46, 0.22, 0.62)), trimMat);
    tank.position.set(0, 0.66, 0.16);
    tank.castShadow = true;
    root.add(tank);

    const seat = new THREE.Mesh(track(new THREE.BoxGeometry(0.36, 0.1, 0.56)), wheelMat);
    seat.position.set(0, 0.66, -0.35);
    root.add(seat);

    const fork = new THREE.Mesh(track(new THREE.BoxGeometry(0.12, 0.6, 0.14)), materials.metalWire);
    fork.position.set(0, 0.58, 0.54);
    fork.rotation.x = -0.32;
    root.add(fork);

    const handle = new THREE.Mesh(track(new THREE.BoxGeometry(0.72, 0.06, 0.06)), materials.metalWire);
    handle.position.set(0, 0.86, 0.44);
    root.add(handle);

    const headlight = new THREE.Mesh(track(new THREE.CylinderGeometry(0.08, 0.08, 0.1, 8)), materials.accentEmissive);
    headlight.rotation.x = Math.PI / 2;
    headlight.position.set(0, 0.72, 0.66);
    root.add(headlight);

    const wGeo = track(new THREE.CylinderGeometry(0.3, 0.3, 0.16, 12));
    wGeo.rotateZ(Math.PI / 2);
    for (const wz of [-0.62, 0.66]) {
      const w = new THREE.Mesh(wGeo, wheelMat);
      w.position.set(0, 0.3, wz);
      w.castShadow = true;
      root.add(w);
      wheels.push(w);
    }
  } else if (def.kind === 'tank') {
    const hull = new THREE.Mesh(track(new THREE.BoxGeometry(1.72, 0.54, 2.58)), bodyMat);
    hull.position.y = 0.5;
    hull.castShadow = true;
    hull.receiveShadow = true;
    root.add(hull);

    const glacis = new THREE.Mesh(track(new THREE.BoxGeometry(1.66, 0.24, 0.5)), materials.claySecondary);
    glacis.position.set(0, 0.62, 1.05);
    glacis.rotation.x = 0.28;
    root.add(glacis);

    for (const sx of [-0.96, 0.96]) {
      const tread = new THREE.Mesh(track(new THREE.BoxGeometry(0.38, 0.48, 2.86)), wheelMat);
      tread.position.set(sx, 0.24, 0);
      tread.castShadow = true;
      root.add(tread);

      const skirt = new THREE.Mesh(track(new THREE.BoxGeometry(0.4, 0.14, 2.7)), trimMat);
      skirt.position.set(sx, 0.52, 0);
      root.add(skirt);
    }

    turret = new THREE.Group();
    turret.position.set(0, 0.82, 0);
    root.add(turret);

    const turretBox = new THREE.Mesh(track(new THREE.BoxGeometry(1.22, 0.46, 1.42)), materials.claySecondary);
    turretBox.position.y = 0.24;
    turretBox.castShadow = true;
    turret.add(turretBox);

    const mantlet = new THREE.Mesh(track(new THREE.BoxGeometry(0.44, 0.28, 0.28)), trimMat);
    mantlet.position.set(0, 0.26, 0.72);
    turret.add(mantlet);

    const hatch = new THREE.Mesh(track(new THREE.CylinderGeometry(0.24, 0.24, 0.12, 8)), trimMat);
    hatch.position.set(0.22, 0.52, -0.18);
    turret.add(hatch);

    const barrel = new THREE.Mesh(track(new THREE.CylinderGeometry(0.08, 0.1, 1.65, 8)), wheelMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.26, 1.45);
    barrel.castShadow = true;
    turret.add(barrel);

    const muzzle = new THREE.Mesh(track(new THREE.CylinderGeometry(0.11, 0.11, 0.18, 8)), trimMat);
    muzzle.rotation.x = Math.PI / 2;
    muzzle.position.set(0, 0.26, 2.25);
    turret.add(muzzle);
  } else if (def.kind === 'plane') {
    const fuselage = new THREE.Mesh(track(new THREE.BoxGeometry(0.65, 0.55, 3.2)), bodyMat);
    fuselage.position.y = 0.6;
    fuselage.castShadow = true;
    root.add(fuselage);

    const wing = new THREE.Mesh(track(new THREE.BoxGeometry(4.2, 0.1, 0.9)), trimMat);
    wing.position.set(0, 0.68, 0.2);
    wing.castShadow = true;
    root.add(wing);

    const tail = new THREE.Mesh(track(new THREE.BoxGeometry(1.3, 0.08, 0.5)), bodyMat);
    tail.position.set(0, 0.72, -1.35);
    root.add(tail);
  } else if (def.kind === 'ship') {
    const hull = new THREE.Mesh(track(new THREE.BoxGeometry(2.4, 0.9, 5.4)), bodyMat);
    hull.position.y = 0.45;
    hull.castShadow = true;
    root.add(hull);

    const mast = new THREE.Mesh(track(new THREE.CylinderGeometry(0.08, 0.1, 2.8, 6)), materials.metalWire);
    mast.position.set(0, 2.1, 0.2);
    root.add(mast);

    const sail = new THREE.Mesh(track(new THREE.BoxGeometry(1.9, 1.4, 0.08)), trimMat);
    sail.position.set(0, 2.2, 0.28);
    root.add(sail);
  } else {
    // Car (Clay Coupe) — sleek sports silhouette with bumpers, headlights, racing stripe & hubs
    const lower = new THREE.Mesh(track(new THREE.BoxGeometry(1.74, 0.48, 3.5)), bodyMat);
    lower.position.y = 0.48;
    lower.castShadow = true;
    lower.receiveShadow = true;
    root.add(lower);

    const bumperF = new THREE.Mesh(track(new THREE.BoxGeometry(1.8, 0.16, 0.2)), wheelMat);
    bumperF.position.set(0, 0.32, 1.76);
    root.add(bumperF);

    const bumperR = new THREE.Mesh(track(new THREE.BoxGeometry(1.8, 0.16, 0.2)), wheelMat);
    bumperR.position.set(0, 0.32, -1.76);
    root.add(bumperR);

    const cabin = new THREE.Mesh(track(new THREE.BoxGeometry(1.42, 0.46, 1.65)), materials.claySecondary);
    cabin.position.set(0, 0.94, -0.18);
    cabin.castShadow = true;
    root.add(cabin);

    const windshield = new THREE.Mesh(track(new THREE.BoxGeometry(1.3, 0.32, 1.69)), wheelMat);
    windshield.position.set(0, 0.93, -0.18);
    root.add(windshield);

    const stripe = new THREE.Mesh(track(new THREE.BoxGeometry(0.42, 0.04, 3.52)), trimMat);
    stripe.position.set(0, 0.73, 0);
    root.add(stripe);

    const spoiler = new THREE.Mesh(track(new THREE.BoxGeometry(1.54, 0.08, 0.24)), trimMat);
    spoiler.position.set(0, 0.84, -1.56);
    root.add(spoiler);

    for (const sx of [-0.58, 0.58]) {
      const hl = new THREE.Mesh(track(new THREE.BoxGeometry(0.28, 0.12, 0.06)), materials.accentEmissive);
      hl.position.set(sx, 0.54, 1.76);
      root.add(hl);
    }

    const wGeo = track(new THREE.CylinderGeometry(0.32, 0.32, 0.24, 12));
    wGeo.rotateZ(Math.PI / 2);
    for (const [wx, wz] of [
      [-0.86, 1.05],
      [0.86, 1.05],
      [-0.86, -1.05],
      [0.86, -1.05],
    ]) {
      const w = new THREE.Mesh(wGeo, wheelMat);
      w.position.set(wx, 0.32, wz);
      w.castShadow = true;
      root.add(w);
      wheels.push(w);
    }
  }

  return {
    root,
    turret,
    wheels,
    dispose: () => geos.forEach((g) => g.dispose()),
  };
}

export function animateVehicleRig(
  rig: VehicleRig,
  v: VehicleState,
  dt: number,
  alpha = 1,
): void {
  // The simulation steps at a fixed rate while the display may run faster, so
  // the rig is drawn between the last two simulation states.
  rig.root.position.set(
    v.prevPosition.x + (v.position.x - v.prevPosition.x) * alpha,
    v.prevPosition.y + (v.position.y - v.prevPosition.y) * alpha,
    v.prevPosition.z + (v.position.z - v.prevPosition.z) * alpha,
  );
  rig.root.rotation.y = v.prevYaw + wrapAngle(v.yaw - v.prevYaw) * alpha;
  rig.root.visible = v.health > 0;
  if (rig.turret) {
    rig.turret.rotation.y = v.turretYaw - rig.root.rotation.y;
  }
  for (const w of rig.wheels) {
    w.rotation.x += v.speed * dt * 2.2;
  }
}
