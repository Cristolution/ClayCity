import * as THREE from 'three';

const PW = 0.52;
const PH = 0.6;
const LW = 0.16;
const SPINE_Y = 0.05;
const UPPER = 0.26;
const FORE = 0.24;
const SHOULDER_X = PW * 0.5 + LW * 0.6;

function build(anchorRot: [number, number, number], anchorPos: [number, number, number], shoulderX = SHOULDER_X) {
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
    shoulder.position.set(side * shoulderX, PH - 0.06 - SPINE_Y, 0);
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

const ANCHOR_ROT: [number, number, number] = [Math.PI / 2, 0, 0];

// "Carried at the chest": the elbow is tucked in, the forearm points forward
// and the gun sits close to the sternum.
const carried: Pose = {
  spine: [0.08, 0, 0],
  shoulderL: [0.6, 0, -0.1],
  elbowL: [0.5, 0, 0],
  shoulderR: [0.62, 0, -0.42],
  elbowR: [0.89, 0, 0],
};

const rig = build(ANCHOR_ROT, [0, -0.23, 0.1]);
apply(rig, carried);
const anchorPos = new THREE.Vector3();
rig.anchor.getWorldPosition(anchorPos);
const barrelDir = new THREE.Vector3(0, 0, 1).applyQuaternion(rig.anchor.getWorldQuaternion(new THREE.Quaternion()));
const upDir = new THREE.Vector3(0, 1, 0).applyQuaternion(rig.anchor.getWorldQuaternion(new THREE.Quaternion()));
console.log('carried: anchor', p(anchorPos), 'barrel', p(barrelDir), 'up', p(upDir));

for (const ahead of [0.16, 0.24, 0.32]) {
  const grip = anchorPos.clone().addScaledVector(barrelDir, ahead).addScaledVector(upDir, -0.075);
  const ls = new THREE.Vector3().setFromMatrixPosition(rig.L.shoulder.matrixWorld);
  console.log(`foregrip @${ahead}m`, p(grip), 'reach', ls.distanceTo(grip).toFixed(3), '/', (UPPER + FORE).toFixed(3));
}

// Best-effort left arm: bring the hand as close to the 0.24 m foregrip as the
// rig allows.
const foreGrip = anchorPos.clone().addScaledVector(barrelDir, 0.24).addScaledVector(upDir, -0.075);
let best = { err: Infinity, sx: 0, sy: 0, sz: 0, ex: 0 };
for (let sx = 0.2; sx <= 2.0; sx += 0.04) {
  for (let sy = -1.0; sy <= 1.0; sy += 0.1) {
    for (let sz = -1.4; sz <= 0.8; sz += 0.04) {
      for (let ex = 0; ex <= 2.0; ex += 0.08) {
        const r2 = build(ANCHOR_ROT, [0, -0.23, 0.1]);
        apply(r2, { ...carried, shoulderL: [sx, sy, sz], elbowL: [ex, 0, 0] });
        const hand = new THREE.Vector3(0, -FORE, 0).applyMatrix4(r2.L.elbow.matrixWorld);
        const err = hand.distanceTo(foreGrip);
        if (err < best.err) best = { err, sx, sy, sz, ex };
      }
    }
  }
}
console.log('best left arm (carried)', JSON.stringify(best));

// What the anchor would have to be for a true touch: solve the anchor's
// inboard offset so the left hand lands on the foregrip.
for (const ax of [-0.1, -0.16, -0.22, -0.28]) {
  let b2 = { err: Infinity, sx: 0, sy: 0, sz: 0, ex: 0 };
  for (let sx = 0.2; sx <= 2.0; sx += 0.04) {
    for (let sy = -1.0; sy <= 1.0; sy += 0.1) {
      for (let sz = -1.4; sz <= 0.8; sz += 0.04) {
        for (let ex = 0; ex <= 2.0; ex += 0.08) {
          const r2 = build(ANCHOR_ROT, [ax, -0.23, 0.1]);
          apply(r2, { ...carried, shoulderL: [sx, sy, sz], elbowL: [ex, 0, 0] });
          const hand = new THREE.Vector3(0, -FORE, 0).applyMatrix4(r2.L.elbow.matrixWorld);
          const err = hand.distanceTo(foreGrip);
          if (err < b2.err) b2 = { err, sx, sy, sz, ex };
        }
      }
    }
  }
  console.log(`anchor x=${ax}:`, JSON.stringify(b2));
}
