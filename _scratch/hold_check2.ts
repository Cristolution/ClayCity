import * as THREE from 'three';

const PW = 0.52;
const PH = 0.6;
const LW = 0.16;
const SPINE_Y = 0.05;
const UPPER = 0.26;
const FORE = 0.24;

function build(anchorRot?: [number, number, number]) {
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
  if (anchorRot) anchor.rotation.set(anchorRot[0], anchorRot[1], anchorRot[2]);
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

const ANCHOR: [number, number, number] = [Math.PI / 2, 0, Math.PI];

const proposed: Pose = {
  spine: [0.1, 0, 0],
  neck: [0, -0.3, 0],
  shoulderL: [0.6, 0, -0.1],
  elbowL: [0.5, 0, 0],
  shoulderR: [1.02, 0, 0.12],
  elbowR: [0.55, 0, 0],
};

const rig = build(ANCHOR);
apply(rig, proposed);

const anchorPos = new THREE.Vector3();
rig.anchor.getWorldPosition(anchorPos);
const anchorQ = rig.anchor.getWorldQuaternion(new THREE.Quaternion());
const barrelDir = new THREE.Vector3(0, 0, 1).applyQuaternion(anchorQ);
const upDir = new THREE.Vector3(0, 1, 0).applyQuaternion(anchorQ);
const foreDir = new THREE.Vector3(0, -1, 0).applyQuaternion(
  rig.R.elbow.getWorldQuaternion(new THREE.Quaternion()),
);
console.log('=== proposed right arm (anchor rotated) ===');
console.log('anchor world  ', p(anchorPos));
console.log('barrel dir    ', p(barrelDir));
console.log('gun up dir    ', p(upDir));
console.log('forearm dir   ', p(foreDir));

// foregrip: 0.36 m ahead of the grip along the barrel, 0.06 m under it
const foreGrip = anchorPos.clone().addScaledVector(barrelDir, 0.34).addScaledVector(upDir, -0.075);
console.log('foregrip      ', p(foreGrip));

const ls = new THREE.Vector3().setFromMatrixPosition(rig.L.shoulder.matrixWorld);
console.log('left shoulder ', p(ls), 'reach', ls.distanceTo(foreGrip).toFixed(3), '/', (UPPER + FORE).toFixed(3));

let best = { err: Infinity, sx: 0, sy: 0, sz: 0, ex: 0 };
for (let sx = -0.2; sx <= 2.0; sx += 0.02) {
  for (let sy = -0.9; sy <= 0.9; sy += 0.05) {
    for (let sz = -1.4; sz <= 0.8; sz += 0.05) {
      for (let ex = 0; ex <= 2.0; ex += 0.05) {
        const r2 = build(ANCHOR);
        apply(r2, { ...proposed, shoulderL: [sx, sy, sz], elbowL: [ex, 0, 0] });
        const hand = new THREE.Vector3(0, -FORE, 0).applyMatrix4(r2.L.elbow.matrixWorld);
        const err = hand.distanceTo(foreGrip);
        if (err < best.err) best = { err, sx, sy, sz, ex };
      }
    }
  }
}
console.log('best left arm', JSON.stringify(best));
