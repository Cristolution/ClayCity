import * as THREE from 'three';

// Mirrors the rig hierarchy of src/render/character_mesh.ts (clay_knight
// proportions) so the aim pose can be measured instead of guessed.

const PW = 0.52;
const PH = 0.6;
const LW = 0.16;
const SPINE_Y = 0.05;
const UPPER = 0.26;
const FORE = 0.24;

function build() {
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
    shoulder.position.set(side * (PW * 0.5 + LW * 0.6), PH - 0.06 - SPINE_Y, 0);
    spine.add(shoulder);
    const elbow = new THREE.Group();
    elbow.position.y = -UPPER;
    shoulder.add(elbow);
    return { shoulder, elbow };
  };
  const L = mkArm(-1);
  const R = mkArm(1);
  const anchor = new THREE.Group();
  anchor.position.set(0, -0.23, 0.1);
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

// The aim pose as character_mesh.ts writes it today (hip fire, no ADS).
const aimHip: Pose = {
  spine: [0.12, 0.35, 0],
  neck: [0, -0.3, 0],
  shoulderL: [0.6, 0, -0.1],
  elbowL: [0.5, 0, 0],
  shoulderR: [1.22, 0, 0.2],
  elbowR: [1.9, 0, 0],
};

const rig = build();
apply(rig, aimHip);

const anchorPos = new THREE.Vector3();
rig.anchor.getWorldPosition(anchorPos);
const barrelDir = new THREE.Vector3(0, 0, 1).applyQuaternion(rig.anchor.getWorldQuaternion(new THREE.Quaternion()));
const foreDir = new THREE.Vector3(0, -1, 0).applyQuaternion(rig.R.elbow.getWorldQuaternion(new THREE.Quaternion()));
const handPos = new THREE.Vector3(0, -FORE, 0).applyMatrix4(rig.R.elbow.matrixWorld);

console.log('anchor world  ', p(anchorPos));
console.log('barrel dir    ', p(barrelDir));
console.log('forearm dir   ', p(foreDir));
console.log('right hand    ', p(handPos));
console.log('left shoulder ', p(new THREE.Vector3().setFromMatrixPosition(rig.L.shoulder.matrixWorld)));
console.log('left elbow    ', p(new THREE.Vector3().setFromMatrixPosition(rig.L.elbow.matrixWorld)));

// Where the left hand would have to be to hold the barrel 0.42 m ahead of the
// grip, under the barrel.
const foreGrip = anchorPos.clone().addScaledVector(barrelDir, 0.4).add(new THREE.Vector3(0, -0.09, 0));
console.log('foregrip target', p(foreGrip));

// Solve shoulderL/elbowL for the two-handed hold: brute force over the three
// angles the pose system can write.
const ls = new THREE.Vector3().setFromMatrixPosition(rig.L.shoulder.matrixWorld);
let best = { err: Infinity, sx: 0, sy: 0, sz: 0, ex: 0 };
for (let sx = -0.4; sx <= 2.2; sx += 0.05) {
  for (let sz = -1.2; sz <= 0.6; sz += 0.05) {
    for (let ex = 0; ex <= 2.0; ex += 0.05) {
      const r2 = build();
      apply(r2, { ...aimHip, shoulderL: [sx, 0, sz], elbowL: [ex, 0, 0] });
      const hand = new THREE.Vector3(0, -FORE, 0).applyMatrix4(r2.L.elbow.matrixWorld);
      const err = hand.distanceTo(foreGrip);
      if (err < best.err) best = { err, sx, sy: 0, sz, ex };
    }
  }
}
console.log('best left arm', JSON.stringify(best));
console.log('reach check  ', ls.distanceTo(foreGrip).toFixed(3), 'max', (UPPER + FORE).toFixed(3));
