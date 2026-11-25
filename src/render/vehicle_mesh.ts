import * as THREE from 'three';
import { wrapAngle } from '../core/math.ts';
import type { VehicleDefinition, VehicleState } from '../core/types.ts';
import { clayParts, type ClayParts } from './kit_mesh.ts';
import { ClayMaterialLibrary } from './materials.ts';
import { VEHICLE_RIGS, type VehicleBody, type VehicleRigSpec } from './vehicle_rigs.ts';

export interface VehicleRig {
  root: THREE.Group;
  turret?: THREE.Group;
  wheels: THREE.Mesh[];
  /** Where the exhaust flame sits, so the renderer can light it up. */
  exhaust?: THREE.Object3D;
  /** The flame itself, lit while the machine is on the boost. */
  flame?: THREE.Mesh;
  /** The rider's seat, so a character can be posed on the machine. */
  seat?: THREE.Object3D;
  dispose: () => void;
}

/** Which body each vehicle definition wears. */
const BODY_BY_DEF: Record<string, VehicleBody> = {
  kart: 'kart',
  roadster: 'roadster',
  buggy: 'buggy',
  scooter: 'scooter',
  moto: 'moto',
  motorcycle: 'bike',
  car: 'coupe',
  tank: 'tank',
  plane: 'plane',
  ship: 'ship',
};

function rigFor(def: VehicleDefinition): VehicleRigSpec {
  const body = BODY_BY_DEF[def.id] ?? (def.kind === 'motorcycle' ? 'bike' : 'coupe');
  return VEHICLE_RIGS[body];
}

function wheelMesh(parts: ClayParts, radius: number, width: number): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(radius, radius, width, 14);
  geo.rotateZ(Math.PI / 2);
  const tyre = new THREE.Mesh(geo, parts.dark);
  tyre.name = 'Dark';
  tyre.castShadow = true;
  return tyre;
}

function hubMesh(parts: ClayParts, radius: number, width: number): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(radius, radius, width + 0.02, 10);
  geo.rotateZ(Math.PI / 2);
  const hub = new THREE.Mesh(geo, parts.trim);
  hub.name = 'Trim';
  return hub;
}

function box(
  parts: ClayParts,
  name: 'Body' | 'Accent' | 'Dark' | 'Trim' | 'Barrel',
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  const mat =
    name === 'Accent'
      ? parts.accent
      : name === 'Dark'
        ? parts.dark
        : name === 'Trim'
          ? parts.trim
          : name === 'Barrel'
            ? parts.barrel
            : parts.body;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

/**
 * Builds the machine a vehicle definition wears.
 *
 * Every body is flat shaded boxes and cylinders with no textures and no UVs.
 * The parts are named after the clay material they wear - `Body`, `Accent`,
 * `Dark`, `Trim`, `Barrel` - and only the accent parts take the team colour.
 *
 * The wheels hang on the rig's mounts, the rider sits on the rig's seat, the
 * exhaust flame and the headlight sit on their own mounts, and a tank wears a
 * turret that turns on its own.
 */
export function buildVehicleRig(
  def: VehicleDefinition,
  materials: ClayMaterialLibrary,
  useAccent: boolean,
): VehicleRig {
  const root = new THREE.Group();
  const parts = clayParts(materials, useAccent);
  const spec = rigFor(def);
  const wheels: THREE.Mesh[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };

  let turret: THREE.Group | undefined;
  let exhaust: THREE.Object3D | undefined;
  let rigFlame: THREE.Mesh | undefined;

  const addWheel = (x: number, y: number, z: number, radius: number, width: number) => {
    const tyre = wheelMesh(parts, radius, width);
    tyre.position.set(x, y, z);
    root.add(tyre);
    wheels.push(tyre);
    const hub = hubMesh(parts, radius * 0.45, width);
    hub.position.set(x, y, z);
    root.add(hub);
  };

  const addExhaust = (x: number, y: number, z: number) => {
    const mount = new THREE.Object3D();
    mount.name = 'exhaust';
    mount.position.set(x, y, z);
    root.add(mount);
    exhaust = mount;

    const flame = new THREE.Mesh(
      track(new THREE.ConeGeometry(0.09, 0.3, 6)),
      materials.accentEmissive,
    );
    flame.name = 'flame';
    flame.rotation.x = -Math.PI / 2;
    flame.position.set(x, y, z - 0.18);
    flame.visible = false;
    root.add(flame);
    rigFlame = flame;
  };

  const addLamp = (x: number, y: number, z: number, w: number, h: number) => {
    const lamp = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, 0.08),
      materials.accentEmissive,
    );
    lamp.name = 'Accent';
    lamp.position.set(x, y, z);
    root.add(lamp);
  };

  switch (spec.body) {
    case 'kart': {
      const floor = box(parts, 'Body', 1.16, 0.12, 1.9, 0, 0.24, 0);
      root.add(floor);
      const nose = box(parts, 'Body', 0.8, 0.28, 0.5, 0, 0.34, 0.98);
      nose.rotation.x = -0.2;
      root.add(nose);
      const engine = box(parts, 'Dark', 0.6, 0.36, 0.5, 0, 0.46, -0.78);
      root.add(engine);
      const seat = box(parts, 'Dark', 0.5, 0.34, 0.5, 0, 0.46, -0.1);
      root.add(seat);
      const seatBack = box(parts, 'Accent', 0.52, 0.42, 0.1, 0, 0.62, -0.36);
      root.add(seatBack);
      for (const sx of [-0.6, 0.6]) {
        const pod = box(parts, 'Accent', 0.16, 0.26, 0.9, sx, 0.36, 0.1);
        root.add(pod);
      }
      const column = box(parts, 'Trim', 0.06, 0.34, 0.06, 0, 0.6, 0.52);
      column.rotation.x = 0.4;
      root.add(column);
      const wheelBar = new THREE.Mesh(
        track(new THREE.TorusGeometry(0.15, 0.025, 6, 14)),
        parts.dark,
      );
      wheelBar.name = 'Dark';
      wheelBar.position.set(0, 0.74, 0.46);
      wheelBar.rotation.x = -0.9;
      root.add(wheelBar);
      const skid = box(parts, 'Trim', 0.9, 0.08, 0.08, 0, 0.2, 1.16);
      root.add(skid);
      addExhaust(spec.exhaust.x, spec.exhaust.y, spec.exhaust.z);
      addLamp(spec.lamp.x, spec.lamp.y, spec.lamp.z, 0.2, 0.12);
      for (const m of spec.mounts) addWheel(m.x, m.y, m.z, spec.wheelRadius, spec.wheelWidth);
      break;
    }

    case 'roadster': {
      const hull = box(parts, 'Body', 1.72, 0.46, 3.9, 0, 0.5, 0);
      root.add(hull);
      const bonnet = box(parts, 'Body', 1.5, 0.24, 1.5, 0, 0.78, 1.05);
      bonnet.rotation.x = -0.12;
      root.add(bonnet);
      const tail = box(parts, 'Body', 1.5, 0.3, 1.0, 0, 0.8, -1.5);
      tail.rotation.x = 0.16;
      root.add(tail);
      const cabin = box(parts, 'Dark', 1.3, 0.34, 1.3, 0, 0.92, -0.28);
      root.add(cabin);
      const screen = box(parts, 'Trim', 1.24, 0.36, 0.08, 0, 0.94, 0.38);
      screen.rotation.x = 0.42;
      root.add(screen);
      for (const sx of [-0.87, 0.87]) {
        root.add(box(parts, 'Accent', 0.05, 0.1, 2.4, sx, 0.66, 0.1));
      }
      const bumperF = box(parts, 'Trim', 1.76, 0.14, 0.18, 0, 0.4, 1.98);
      root.add(bumperF);
      const bumperR = box(parts, 'Trim', 1.76, 0.14, 0.18, 0, 0.4, -1.98);
      root.add(bumperR);
      const steering = new THREE.Mesh(
        track(new THREE.TorusGeometry(0.16, 0.025, 6, 14)),
        parts.dark,
      );
      steering.name = 'Dark';
      steering.position.set(0, 0.86, 0.18);
      steering.rotation.x = -0.9;
      root.add(steering);
      addExhaust(spec.exhaust.x, spec.exhaust.y, spec.exhaust.z);
      for (const sx of [-0.4, 0.4]) {
        addLamp(spec.lamp.x + sx, spec.lamp.y, spec.lamp.z, 0.26, 0.14);
      }
      for (const m of spec.mounts) addWheel(m.x, m.y, m.z, spec.wheelRadius, spec.wheelWidth);
      break;
    }

    case 'buggy': {
      const pan = box(parts, 'Body', 1.3, 0.14, 2.6, 0, 0.5, 0);
      root.add(pan);
      const nose = box(parts, 'Body', 1.0, 0.3, 0.9, 0, 0.66, 1.16);
      nose.rotation.x = -0.26;
      root.add(nose);
      const seat = box(parts, 'Dark', 0.56, 0.36, 0.5, 0, 0.66, -0.2);
      root.add(seat);
      const seatBack = box(parts, 'Dark', 0.56, 0.5, 0.1, 0, 0.86, -0.46);
      root.add(seatBack);
      const dash = box(parts, 'Accent', 0.6, 0.16, 0.24, 0, 0.82, 0.42);
      root.add(dash);
      // The roll cage.
      for (const sx of [-0.58, 0.58]) {
        const front = box(parts, 'Accent', 0.07, 0.78, 0.07, sx, 1.28, 0.5);
        front.rotation.x = 0.16;
        root.add(front);
        const rear = box(parts, 'Accent', 0.07, 0.7, 0.07, sx, 1.22, -0.72);
        root.add(rear);
        const top = box(parts, 'Accent', 0.07, 0.07, 1.3, sx, 1.62, -0.1);
        root.add(top);
      }
      const cageTop = box(parts, 'Accent', 1.2, 0.07, 0.07, 0, 1.62, -0.1);
      root.add(cageTop);
      const bar = box(parts, 'Trim', 0.9, 0.06, 0.06, 0, 1.4, 0.86);
      root.add(bar);
      const lightBar = box(parts, 'Trim', 0.9, 0.08, 0.1, 0, 1.5, 0.9);
      root.add(lightBar);
      addExhaust(spec.exhaust.x, spec.exhaust.y, spec.exhaust.z);
      for (const sx of [-0.3, 0.3]) {
        addLamp(spec.lamp.x + sx, spec.lamp.y, spec.lamp.z, 0.16, 0.16);
      }
      for (const m of spec.mounts) addWheel(m.x, m.y, m.z, spec.wheelRadius, spec.wheelWidth);
      break;
    }

    case 'scooter': {
      const deck = box(parts, 'Body', 0.42, 0.1, 1.0, 0, 0.34, 0.1);
      root.add(deck);
      const shield = box(parts, 'Accent', 0.44, 0.56, 0.12, 0, 0.56, 0.5);
      shield.rotation.x = 0.22;
      root.add(shield);
      const seat = box(parts, 'Dark', 0.36, 0.14, 0.66, 0, 0.62, -0.16);
      root.add(seat);
      const tail = box(parts, 'Body', 0.34, 0.3, 0.4, 0, 0.56, -0.6);
      root.add(tail);
      const fork = box(parts, 'Trim', 0.08, 0.6, 0.08, 0, 0.62, 0.62);
      fork.rotation.x = -0.24;
      root.add(fork);
      const bars = box(parts, 'Trim', 0.62, 0.05, 0.05, 0, 0.86, 0.54);
      root.add(bars);
      const stand = box(parts, 'Trim', 0.06, 0.34, 0.06, 0.22, 0.22, -0.42);
      root.add(stand);
      addExhaust(spec.exhaust.x, spec.exhaust.y, spec.exhaust.z);
      addLamp(spec.lamp.x, spec.lamp.y, spec.lamp.z, 0.18, 0.16);
      for (const m of spec.mounts) addWheel(m.x, m.y, m.z, spec.wheelRadius, spec.wheelWidth);
      break;
    }

    case 'moto': {
      const frame = box(parts, 'Body', 0.3, 0.26, 1.5, 0, 0.56, 0);
      root.add(frame);
      const tank = box(parts, 'Accent', 0.4, 0.24, 0.66, 0, 0.78, 0.22);
      tank.rotation.x = -0.16;
      root.add(tank);
      const fairing = box(parts, 'Accent', 0.42, 0.44, 0.34, 0, 0.78, 0.72);
      fairing.rotation.x = 0.3;
      root.add(fairing);
      const screen = box(parts, 'Dark', 0.34, 0.24, 0.08, 0, 0.96, 0.66);
      screen.rotation.x = 0.4;
      root.add(screen);
      const seat = box(parts, 'Dark', 0.28, 0.12, 0.62, 0, 0.76, -0.36);
      root.add(seat);
      const tail = box(parts, 'Body', 0.24, 0.2, 0.4, 0, 0.72, -0.76);
      root.add(tail);
      const fork = box(parts, 'Trim', 0.1, 0.66, 0.1, 0, 0.66, 0.66);
      fork.rotation.x = -0.3;
      root.add(fork);
      const bars = box(parts, 'Trim', 0.6, 0.05, 0.05, 0, 0.92, 0.56);
      root.add(bars);
      const swing = box(parts, 'Trim', 0.12, 0.1, 0.5, 0.16, 0.4, -0.6);
      root.add(swing);
      addExhaust(spec.exhaust.x, spec.exhaust.y, spec.exhaust.z);
      addLamp(spec.lamp.x, spec.lamp.y, spec.lamp.z, 0.2, 0.18);
      for (const m of spec.mounts) addWheel(m.x, m.y, m.z, spec.wheelRadius, spec.wheelWidth);
      break;
    }

    case 'bike': {
      const frame = box(parts, 'Body', 0.42, 0.34, 1.42, 0, 0.46, 0);
      root.add(frame);
      const tank = box(parts, 'Accent', 0.44, 0.22, 0.6, 0, 0.68, 0.16);
      root.add(tank);
      const seat = box(parts, 'Dark', 0.34, 0.1, 0.54, 0, 0.66, -0.36);
      root.add(seat);
      const fork = box(parts, 'Trim', 0.1, 0.6, 0.12, 0, 0.58, 0.54);
      fork.rotation.x = -0.32;
      root.add(fork);
      const bars = box(parts, 'Trim', 0.7, 0.06, 0.06, 0, 0.86, 0.44);
      root.add(bars);
      const engine = box(parts, 'Dark', 0.36, 0.3, 0.44, 0, 0.4, 0.06);
      root.add(engine);
      addExhaust(spec.exhaust.x, spec.exhaust.y, spec.exhaust.z);
      addLamp(spec.lamp.x, spec.lamp.y, spec.lamp.z, 0.2, 0.18);
      for (const m of spec.mounts) addWheel(m.x, m.y, m.z, spec.wheelRadius, spec.wheelWidth);
      break;
    }

    case 'coupe': {
      const lower = box(parts, 'Body', 1.74, 0.48, 3.5, 0, 0.48, 0);
      root.add(lower);
      const cabin = box(parts, 'Body', 1.42, 0.44, 1.6, 0, 0.92, -0.2);
      root.add(cabin);
      const windshield = box(parts, 'Dark', 1.3, 0.34, 0.1, 0, 0.92, 0.56);
      windshield.rotation.x = 0.34;
      root.add(windshield);
      const stripe = box(parts, 'Accent', 0.34, 0.04, 3.54, 0, 0.73, 0);
      root.add(stripe);
      const spoiler = box(parts, 'Accent', 1.5, 0.07, 0.22, 0, 0.84, -1.54);
      root.add(spoiler);
      const bumperF = box(parts, 'Trim', 1.8, 0.14, 0.18, 0, 0.32, 1.76);
      root.add(bumperF);
      const bumperR = box(parts, 'Trim', 1.8, 0.14, 0.18, 0, 0.32, -1.76);
      root.add(bumperR);
      addExhaust(spec.exhaust.x, spec.exhaust.y, spec.exhaust.z);
      for (const sx of [-0.52, 0.52]) {
        addLamp(spec.lamp.x + sx, spec.lamp.y, spec.lamp.z, 0.26, 0.12);
      }
      for (const m of spec.mounts) addWheel(m.x, m.y, m.z, spec.wheelRadius, spec.wheelWidth);
      break;
    }

    case 'tank': {
      // A light clay tank, sized to the vehicle definition.
      for (const sx of [-0.88, 0.88]) {
        const tread = box(parts, 'Dark', 0.4, 0.46, 2.86, sx, 0.24, 0);
        root.add(tread);
        const skirt = box(parts, 'Body', 0.42, 0.14, 2.7, sx, 0.5, 0);
        root.add(skirt);
        for (let i = -1; i <= 1; i++) {
          const road = new THREE.Mesh(
            track(new THREE.CylinderGeometry(0.2, 0.2, 0.16, 10)),
            parts.dark,
          );
          road.name = 'Dark';
          road.rotation.z = Math.PI / 2;
          road.position.set(sx * 0.9, 0.22, i * 0.8);
          root.add(road);
        }
      }
      const hull = box(parts, 'Body', 1.66, 0.52, 2.54, 0, 0.5, 0);
      root.add(hull);
      const glacis = box(parts, 'Body', 1.6, 0.26, 0.6, 0, 0.62, 1.02);
      glacis.rotation.x = 0.3;
      root.add(glacis);

      turret = new THREE.Group();
      turret.name = 'turret';
      turret.position.set(0, 0.8, 0);
      const turretBox = box(parts, 'Body', 1.2, 0.44, 1.4, 0, 0.24, 0);
      turret.add(turretBox);
      const band = box(parts, 'Accent', 1.24, 0.12, 0.9, 0, 0.32, 0.05);
      turret.add(band);
      const mantlet = box(parts, 'Dark', 0.44, 0.28, 0.28, 0, 0.26, 0.72);
      turret.add(mantlet);
      const barrel = new THREE.Mesh(
        track(new THREE.CylinderGeometry(0.075, 0.09, 1.6, 10)),
        parts.barrel,
      );
      barrel.name = 'Barrel';
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.26, 1.45);
      turret.add(barrel);
      const muzzle = box(parts, 'Trim', 0.16, 0.16, 0.16, 0, 0.26, 2.24);
      turret.add(muzzle);
      root.add(turret);

      addExhaust(spec.exhaust.x, spec.exhaust.y, spec.exhaust.z);
      break;
    }

    case 'plane': {
      const fuselage = box(parts, 'Body', 0.62, 0.56, 3.2, 0, 0.6, 0);
      root.add(fuselage);
      const nose = box(parts, 'Accent', 0.5, 0.4, 0.7, 0, 0.6, 1.7);
      root.add(nose);
      const wing = box(parts, 'Body', 4.2, 0.1, 0.86, 0, 0.68, 0.2);
      root.add(wing);
      const tail = box(parts, 'Accent', 1.3, 0.08, 0.5, 0, 0.72, -1.35);
      root.add(tail);
      const fin = box(parts, 'Accent', 0.08, 0.7, 0.44, 0, 1.0, -1.35);
      root.add(fin);
      const prop = box(parts, 'Trim', 0.08, 1.3, 0.08, 0, 0.6, 1.72);
      root.add(prop);
      addExhaust(spec.exhaust.x, spec.exhaust.y, spec.exhaust.z);
      break;
    }

    case 'ship': {
      const hull = box(parts, 'Body', 2.4, 0.9, 5.4, 0, 0.45, 0);
      root.add(hull);
      const deck = box(parts, 'Trim', 2.5, 0.14, 5.0, 0, 0.94, 0);
      root.add(deck);
      const mast = new THREE.Mesh(
        track(new THREE.CylinderGeometry(0.08, 0.1, 2.8, 6)),
        parts.trim,
      );
      mast.name = 'Trim';
      mast.position.set(0, 2.1, 0.2);
      root.add(mast);
      const sail = box(parts, 'Accent', 1.9, 1.4, 0.08, 0, 2.2, 0.28);
      root.add(sail);
      const bow = box(parts, 'Accent', 1.6, 0.5, 0.7, 0, 0.62, 2.9);
      bow.rotation.x = 0.3;
      root.add(bow);
      addExhaust(spec.exhaust.x, spec.exhaust.y, spec.exhaust.z);
      break;
    }
  }

  const seat = new THREE.Object3D();
  seat.name = 'seat';
  seat.position.set(spec.seat.x, spec.seat.y, spec.seat.z);
  root.add(seat);

  return {
    root,
    turret,
    wheels,
    exhaust,
    flame: rigFlame,
    seat,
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
  if (rig.flame) {
    // The exhaust flame only burns while the machine is on the boost.
    rig.flame.visible = v.boosting && v.health > 0;
    if (rig.flame.visible) {
      const flicker = 0.8 + Math.sin(v.speed * 3.1) * 0.2;
      rig.flame.scale.set(flicker, flicker, 0.8 + flicker * 0.5);
    }
  }
  for (const w of rig.wheels) {
    w.rotation.x += v.speed * dt * 2.2;
  }
}
