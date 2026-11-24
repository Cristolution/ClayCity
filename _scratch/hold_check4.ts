import * as THREE from 'three';

const PW = 0.52;
const PH = 0.6;
const LW = 0.16;
const SPINE_Y = 0.05;
const UPPER = 0.26;
const FORE = 0.24;
const SHOULDER_X = PW * 0.5 + LW * 0.6;

function build(anchorRot: [number, number, number], anchorPos: [number, number, number]) {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);
  const hips = new THREE.Group();
  hips.position.y = 0.72;
  bodyPivot.add(hips);
  const torso = new THREE.Group();
  hips.add(torso);
  const spine = new THREE.Group();
  spine.position.y = SPINE_Y;
  torso.add(spine);
  const mkArm = (side: number) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * SHOULDER_X, PH - 0.06 - SPINE_Y, 0);
    spine.add(shoulder);
    const elbow = new THREE.Group();
    elbow.position.y = -UPPER;
    shoulder.add(elbow);
    return { shoulder, elbow };
  };
  const L = mkArm(-1);
  const R = mkArm(1);
  const anchor = new THREE.Group();
  anchor.position.set(anchorPos[0], anchorPos[1], anchorPos[2]);
  anchor.rotation.set(anchorRot[0], anchorRot[1], anchorRot[2]);
  R.elbow.add(anchor);
  return { root, bodyPivot, hips, spine, L, R, anchor };
}

type Pose = Record<string, [number, number, number]>;

function apply(rig: ReturnType<typeof build>, pose: Pose) {
  rig.spine.rotation.set(-(pose.spine?.[0] ?? 0), pose.spine?.[1] ?? 0, pose.spine?.[2] ?? 0);
  rig.L.shoulder.rotation.set(-(pose.shoulderL?.[0] ?? 0), pose.shoulderL?.[1] ?? 0, pose.shoulderL?.[2] ?? 0);
  rig.L.elbow.rotation.set(-(pose.elbowL?.[0] ?? 0), pose.elbowL?.[1] ?? 0, pose.elbowL?.[2] ?? 0);
  rig.R.shoulder.rotation.set(-(pose.shoulderR?.[0] ?? 0), pose.shoulderR?.[1] ?? 0, pose.shoulderR?.[2] ?? 0);
  rig.R.elbow.rotation.set(-(pose.elbowR?.[0] ?? 0), pose.elbowR?.[1] ?? 0, pose.elbowR?.[2] ?? 0);
  rig.root.updateMatrixWorld(true);
}

function p(v: THREE.Vector3) {
  return `(${v.x.toFixed(3)}, ${v.y.toFixed(3)}, ${v.z.toFixed(3)})`;
}

const ROT: [number, number, number] = [Math.PI / 2, 0, 0];
const RIGHT: Pose = {
  spine: [0.08, 0, 0],
  shoulderL: [0.6, 0, -0.1],
  elbowL: [0.5, 0, 0],
  shoulderR: [0.62, 0, -0.06],
  elbowR: [0.89, 0, 0],
};

let bestOverall: {
  err: number;
  ax: number;
  az: number;
  sx: number;
  sy: number;
  sz: number;
  ex: number;
} = { err: Infinity, ax: 0, az: 0, sx: 0, sy: 0, sz: 0, ex: 0 };

for (let ax = -0.32; ax <= -0.12; ax += 0.02) {
  for (let az = -0.04; az <= 0.1; az += 0.02) {
    const r0 = build(ROT, [ax, -0.23, az]);
    apply(r0, RIGHT);
    const anchorPos = new THREE.Vector3();
    r0.anchor.getWorldPosition(anchorPos);
    const q = r0.anchor.getWorldQuaternion(new THREE.Quaternion());
    const barrel = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const foreGrip = anchorPos.clone().addScaledVector(barrel, 0.25).addScaledVector(up, -0.075);
    for (let sx = 0.4; sx <= 1.8; sx += 0.05) {
      for (let sy = -0.8; sy <= 0.8; sy += 0.1) {
        for (let sz = -1.2; sz <= 0.8; sz += 0.05) {
          for (let ex = 0; ex <= 1.6; ex += 0.1) {
            const r2 = build(ROT, [ax, -0.23, az]);
            apply(r2, { ...RIGHT, shoulderL: [sx, sy, sz], elbowL: [ex, 0, 0] });
            const hand = new THREE.Vector3(0, -FORE, 0).applyMatrix4(r2.L.elbow.matrixWorld);
            const err = hand.distanceTo(foreGrip);
            if (err < bestOverall.err) {
              bestOverall = { err, ax, az, sx, sy, sz, ex };
            }
          }
        }
      }
    }
  }
}
console.log('best overall', JSON.stringify(bestOverall));

// Detail the winner.
const w = bestOverall;
const r = build(ROT, [w.ax, -0.23, w.az]);
apply(r, { ...RIGHT, shoulderL: [w.sx, w.sy, w.sz], elbowL: [w.ex, 0, 0] });
const anchorPos = new THREE.Vector3();
r.anchor.getWorldPosition(anchorPos);
const q = r.anchor.getWorldQuaternion(new THREE.Quaternion());
const barrel = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
const foreGrip = anchorPos.clone().addScaledVector(barrel, 0.25).addScaledVector(up, -0.075);
const hand = new THREE.Vector3(0, -FORE, 0).applyMatrix4(r.L.elbow.matrixWorld);
console.log('anchor  ', p(anchorPos));
console.log('barrel  ', p(barrel));
console.log('gun up  ', p(up));
console.log('foregrip', p(foreGrip));
console.log('left hand', p(hand), 'gap', hand.distanceTo(foreGrip).toFixed(3));
