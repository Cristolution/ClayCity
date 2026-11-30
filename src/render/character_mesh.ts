import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ActorState, CharacterDefinition } from '../core/types.ts';
import { clamp, lerp, lerpAngle, lerpVec3, wrapAngle } from '../core/math.ts';
import { ClayMaterialLibrary } from './materials.ts';
import {
  ease,
  overlayPose,
  poseAngle,
  POSES,
  POSE_NAMES,
  selectPoseName,
  blendPoses,
  createPose,
  type JointName,
  type Pose,
  type PoseContext,
  type PoseName,
  type WeightedPose,
} from './character_pose.ts';

/**
 * Reference speeds of the character controller, in metres per second. The
 * sprint speed is what the run cycle normalises against.
 */
const SPRINT_SPEED = 8.8;
const TAU = Math.PI * 2;

/**
 * The animation state the rig carries between frames. Everything that has to
 * survive from one frame to the next lives here: the pose weights, the phase
 * clocks and the springs.
 */
export interface CharacterAnimState {
  /** Seconds of animation time; drives the idle breathing. */
  time: number;
  /** Run-cycle phase in radians, advanced by distance travelled. */
  runPhase: number;
  /** Ladder cycle phase in radians. */
  ladderPhase: number;
  /** Metres climbed; the source of the ladder cadence. */
  ladderDist: number;
  /** Cross-fade weight of every pose. */
  poseWeights: Record<PoseName, number>;
  /** The yaw the body is actually pointing at; it trails the collider. */
  rigYaw: number;
  /** How fast that yaw is turning, in radians per second. */
  yawRate: number;
  /** Landing-crouch spring position. */
  crouch: number;
  /** Landing-crouch spring velocity. */
  crouchVel: number;
  /** How far the crouch input is folded in. */
  crouchAmt: number;
  /** Forward lean from acceleration, in radians. */
  lean: number;
  /** Body roll from turning, in radians. */
  bank: number;
  /** Horizontal speed of the previous frame, for the acceleration estimate. */
  lastSpeed: number;
  /** Whether the actor was on the ground last frame. */
  prevGrounded: boolean;
  /** The previous landing impact, so a landing is only counted once. */
  prevLandImpact: number;
  /** Which leg leads the next take-off. */
  lead: number;
  /** Weight of the weapon layer. */
  aimWeight: number;
  /** Whether the heading has been seeded from the actor yet. */
  seeded: boolean;
}

export interface CharacterRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  weaponAnchor: THREE.Group;
  contactShadow: THREE.Mesh;
  walkPhase: number;
  dispose: () => void;

  // --- Joints the pose system drives -----------------------------------------
  /** Pelvis group; a trick tumbles the body about this point. */
  hips: THREE.Group;
  /** Joint between the pelvis and the chest. */
  spine: THREE.Group;
  /** Joint between the chest and the head. */
  neck: THREE.Group;
  leftElbow: THREE.Group;
  rightElbow: THREE.Group;
  leftKnee: THREE.Group;
  rightKnee: THREE.Group;
  leftAnkle: THREE.Group;
  rightAnkle: THREE.Group;
  /** Per-frame animation state. */
  anim: CharacterAnimState;
}

function makeAnimState(): CharacterAnimState {
  const poseWeights = {} as Record<PoseName, number>;
  for (const name of POSE_NAMES) poseWeights[name] = 0;
  poseWeights.idle = 1;
  return {
    time: 0,
    runPhase: 0,
    ladderPhase: 0,
    ladderDist: 0,
    poseWeights,
    rigYaw: 0,
    yawRate: 0,
    crouch: 0,
    crouchVel: 0,
    crouchAmt: 0,
    lean: 0,
    bank: 0,
    lastSpeed: 0,
    prevGrounded: true,
    prevLandImpact: 0,
    lead: 1,
    aimWeight: 0,
    seeded: false,
  };
}

/** One piece of a rig: the geometry, the clay it wears and where it sits. */
interface RigPart {
  geo: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
  castShadow: boolean;
  receiveShadow: boolean;
}

/** The local transform of a part inside its joint group. */
function localMatrix(
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(1, 1, 1),
  );
}

/**
 * Collects the parts of one joint and merges them per clay.
 *
 * The parts of a joint never move relative to each other - the pose system
 * only rotates the joint itself - so they can share a mesh as long as they
 * share a material. A knight's helm, crown, visor and plume are rigid on the
 * head, and the head therefore costs four meshes instead of five.
 */
class JointParts {
  private readonly bins = new Map<THREE.Material, RigPart[]>();

  add(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    matrix: THREE.Matrix4,
    castShadow: boolean,
    receiveShadow: boolean,
  ): void {
    let bin = this.bins.get(mat);
    if (!bin) {
      bin = [];
      this.bins.set(mat, bin);
    }
    bin.push({ geo, matrix, castShadow, receiveShadow });
  }

  build(parent: THREE.Object3D, track: (g: THREE.BufferGeometry) => void): void {
    for (const [mat, parts] of this.bins) {
      const prepared = parts.map((p) => {
        const geo = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
        geo.applyMatrix4(p.matrix);
        return geo;
      });
      const merged = mergeGeometries(prepared, false);
      for (const geo of prepared) geo.dispose();
      if (!merged) {
        // The parts stay as they are rather than losing a limb.
        for (const p of parts) {
          const mesh = new THREE.Mesh(p.geo, mat);
          p.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
          mesh.castShadow = p.castShadow;
          mesh.receiveShadow = p.receiveShadow;
          parent.add(mesh);
          track(p.geo);
        }
        continue;
      }
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = parts.some((p) => p.castShadow);
      mesh.receiveShadow = parts.some((p) => p.receiveShadow);
      parent.add(mesh);
      track(merged);
      for (const p of parts) p.geo.dispose();
    }
    this.bins.clear();
  }
}

/**
 * Builds the shared low-poly humanoid clay skeleton with archetype-specific multi-part kit
 * (Clay Runner, Astronaut, Clay Knight, Tin Robot).
 * Accent parts use materials.accent ONLY when useAccent is true (player/allied focus);
 * enemies & neutral AI remain strictly monochrome.
 *
 * The mesh hierarchy is a joint chain so the pose system can rotate anything:
 *   root -> bodyPivot -> hips -> torso -> spine -> (neck -> head, shoulder -> elbow)
 *   root -> bodyPivot -> hips -> hip -> knee -> ankle
 */
export function buildCharacterRig(
  def: CharacterDefinition,
  materials: ClayMaterialLibrary,
  useAccent: boolean,
): CharacterRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  // Yaw first, then pitch and roll, so the body leans and banks relative to
  // the direction it is facing rather than to world axes.
  bodyPivot.rotation.order = 'YXZ';
  root.add(bodyPivot);

  const mainMat = useAccent ? materials.clayPrimary : materials.enemyLight;
  const trimMat = useAccent ? materials.claySecondary : materials.enemyDark;
  const accentMat = useAccent ? materials.accent : materials.enemyDark;
  const darkMat = materials.recessDark;

  const geosToDispose: THREE.BufferGeometry[] = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    geosToDispose.push(g);
    return g;
  };

  // Ground contact shadow disc
  const shadowGeo = track(new THREE.CircleGeometry(0.42, 16));
  shadowGeo.rotateX(-Math.PI / 2);
  const contactShadow = new THREE.Mesh(shadowGeo, materials.shadowBlob);
  contactShadow.position.y = 0.018;
  root.add(contactShadow);

  const pw = def.proportions.torsoWidth;
  const ph = def.proportions.torsoHeight;
  const lw = def.proportions.limbWidth;

  // The spine joint sits just above the waist, so bending it folds the chest
  // over the hips the way the reference rig does.
  const SPINE_Y = 0.05;

  // Pelvis + sculpted torso. The hips sit in their own group so a trick can
  // tumble the body about its middle instead of about the feet.
  const hips = new THREE.Group();
  hips.position.y = 0.72;
  bodyPivot.add(hips);

  const torso = new THREE.Group();
  hips.add(torso);

  const torsoParts = new JointParts();
  const spineParts = new JointParts();
  const headParts = new JointParts();

  torsoParts.add(
    new THREE.BoxGeometry(pw * 0.88, 0.14, pw * 0.56),
    trimMat,
    localMatrix(0, 0.07, 0),
    true,
    false,
  );

  const spine = new THREE.Group();
  spine.position.y = SPINE_Y;
  torso.add(spine);

  spineParts.add(
    new THREE.BoxGeometry(pw, ph - 0.1, pw * 0.64),
    mainMat,
    localMatrix(0, ph * 0.55 - SPINE_Y, 0),
    true,
    true,
  );

  // Head
  const neck = new THREE.Group();
  neck.position.y = ph + 0.06 - SPINE_Y;
  spine.add(neck);

  const head = new THREE.Group();
  neck.add(head);

  const hs = def.proportions.headScale;
  if (def.archetype === 'knight') {
    // Great helm with beveled top dome, T-visor slit, tall tapered plume, shoulder pauldrons & tabard
    headParts.add(
      new THREE.CylinderGeometry(0.185 * hs, 0.2 * hs, 0.34 * hs, 8),
      mainMat,
      localMatrix(0, 0.17 * hs, 0),
      true,
      false,
    );
    headParts.add(
      new THREE.CylinderGeometry(0.12 * hs, 0.185 * hs, 0.07 * hs, 8),
      trimMat,
      localMatrix(0, 0.37 * hs, 0),
      false,
      false,
    );
    headParts.add(
      new THREE.BoxGeometry(0.24 * hs, 0.032, 0.05),
      darkMat,
      localMatrix(0, 0.2 * hs, 0.18 * hs),
      false,
      false,
    );
    headParts.add(
      new THREE.BoxGeometry(0.032, 0.16 * hs, 0.05),
      darkMat,
      localMatrix(0, 0.14 * hs, 0.18 * hs),
      false,
      false,
    );
    headParts.add(
      new THREE.ConeGeometry(0.068, 0.24, 6),
      accentMat,
      localMatrix(0, 0.5 * hs, -0.01),
      true,
      false,
    );

    for (const side of [-1, 1]) {
      spineParts.add(
        new THREE.BoxGeometry(0.2, 0.13, 0.26),
        mainMat,
        localMatrix(side * (pw * 0.5 + 0.06), ph - 0.03 - SPINE_Y, 0),
        true,
        false,
      );
      spineParts.add(
        new THREE.BoxGeometry(0.215, 0.042, 0.27),
        accentMat,
        localMatrix(side * (pw * 0.5 + 0.06), ph - 0.09 - SPINE_Y, 0),
        false,
        false,
      );
    }

    spineParts.add(
      new THREE.BoxGeometry(0.16, 0.16, 0.04),
      accentMat,
      localMatrix(0, ph * 0.62 - SPINE_Y, pw * 0.33),
      false,
      false,
    );
    spineParts.add(
      new THREE.BoxGeometry(0.25, 0.38, 0.04),
      accentMat,
      localMatrix(0, 0.1 - SPINE_Y, pw * 0.33),
      false,
      false,
    );
  } else if (def.archetype === 'astronaut') {
    headParts.add(
      new THREE.CylinderGeometry(0.21 * hs, 0.23 * hs, 0.07, 10),
      trimMat,
      localMatrix(0, 0.02, 0),
      false,
      false,
    );
    headParts.add(
      new THREE.IcosahedronGeometry(0.22 * hs, 1),
      mainMat,
      localMatrix(0, 0.2 * hs, 0),
      true,
      false,
    );
    headParts.add(
      new THREE.BoxGeometry(0.26 * hs, 0.14, 0.12),
      darkMat,
      localMatrix(0, 0.2 * hs, 0.14 * hs),
      false,
      false,
    );
    headParts.add(
      new THREE.BoxGeometry(0.29 * hs, 0.17, 0.04),
      accentMat,
      localMatrix(0, 0.2 * hs, 0.12 * hs),
      false,
      false,
    );

    spineParts.add(
      new THREE.BoxGeometry(0.36, 0.44, 0.22),
      trimMat,
      localMatrix(0, ph * 0.56 - SPINE_Y, -pw * 0.42),
      true,
      false,
    );
    spineParts.add(
      new THREE.BoxGeometry(0.24, 0.07, 0.23),
      accentMat,
      localMatrix(0, ph * 0.72 - SPINE_Y, -pw * 0.42),
      false,
      false,
    );
  } else if (def.archetype === 'robot') {
    headParts.add(
      new THREE.BoxGeometry(0.32 * hs, 0.28 * hs, 0.28 * hs),
      mainMat,
      localMatrix(0, 0.15 * hs, 0),
      true,
      false,
    );
    headParts.add(
      new THREE.CylinderGeometry(0.06, 0.06, 0.05, 8),
      accentMat,
      localMatrix(-0.18 * hs, 0.15 * hs, 0, 0, 0, Math.PI / 2),
      false,
      false,
    );
    headParts.add(
      new THREE.CylinderGeometry(0.06, 0.06, 0.05, 8),
      accentMat,
      localMatrix(0.18 * hs, 0.15 * hs, 0, 0, 0, Math.PI / 2),
      false,
      false,
    );
    headParts.add(
      new THREE.BoxGeometry(0.22 * hs, 0.06, 0.04),
      darkMat,
      localMatrix(0, 0.16 * hs, 0.14 * hs),
      false,
      false,
    );
    headParts.add(
      new THREE.CylinderGeometry(0.018, 0.018, 0.16, 6),
      accentMat,
      localMatrix(0, 0.36 * hs, 0),
      false,
      false,
    );

    spineParts.add(
      new THREE.CylinderGeometry(0.08, 0.08, 0.05, 8),
      accentMat,
      localMatrix(0, ph * 0.58 - SPINE_Y, pw * 0.32, Math.PI / 2, 0, 0),
      false,
      false,
    );
  } else {
    // Clay Runner: sleek hood + visor band + flowing accent scarf + belt
    headParts.add(
      new THREE.CylinderGeometry(0.16 * hs, 0.18 * hs, 0.3 * hs, 8),
      mainMat,
      localMatrix(0, 0.16 * hs, 0),
      true,
      false,
    );
    headParts.add(
      new THREE.BoxGeometry(0.2 * hs, 0.11 * hs, 0.04),
      darkMat,
      localMatrix(0, 0.17 * hs, 0.15 * hs),
      false,
      false,
    );

    spineParts.add(
      new THREE.BoxGeometry(0.36, 0.1, 0.34),
      accentMat,
      localMatrix(0, ph - 0.01 - SPINE_Y, 0),
      false,
      false,
    );
    spineParts.add(
      new THREE.BoxGeometry(0.12, 0.34, 0.05),
      accentMat,
      localMatrix(0.08, ph - 0.16 - SPINE_Y, -pw * 0.38, 0.28, 0, 0),
      false,
      false,
    );
  }

  // Arms with shoulder & gauntlet cuffs. The upper arm and the forearm are
  // separate pieces so the elbow can bend.
  const UPPER_ARM_LEN = 0.26;
  const makeArm = (side: number): { shoulder: THREE.Group; elbow: THREE.Group } => {
    const pivot = new THREE.Group();
    pivot.position.set(side * (pw * 0.5 + lw * 0.6), ph - 0.06 - SPINE_Y, 0);

    const shoulderParts = new JointParts();
    shoulderParts.add(
      new THREE.BoxGeometry(lw, UPPER_ARM_LEN, lw),
      mainMat,
      localMatrix(0, -UPPER_ARM_LEN * 0.5 + 0.01, 0),
      true,
      false,
    );

    const elbow = new THREE.Group();
    elbow.position.y = -UPPER_ARM_LEN;
    pivot.add(elbow);

    const elbowParts = new JointParts();
    elbowParts.add(
      new THREE.BoxGeometry(lw, 0.24, lw),
      mainMat,
      localMatrix(0, -0.11, 0),
      true,
      false,
    );
    elbowParts.add(
      new THREE.BoxGeometry(lw * 1.1, 0.13, lw * 1.1),
      trimMat,
      localMatrix(0, -0.18, 0),
      false,
      false,
    );

    shoulderParts.build(pivot, track);
    elbowParts.build(elbow, track);

    spine.add(pivot);
    return { shoulder: pivot, elbow };
  };

  const leftArmRig = makeArm(-1);
  const rightArmRig = makeArm(1);
  const leftArm = leftArmRig.shoulder;
  const rightArm = rightArmRig.shoulder;
  const leftElbow = leftArmRig.elbow;
  const rightElbow = rightArmRig.elbow;

  // The weapon hangs off the character's **right** hand.
  //
  // The rig names its arm groups by side, and because the character faces +Z
  // its `leftArm` is on the -X side, which is the character's right. The
  // weapon used to sit in the other hand, on the far side of the body from
  // the supporting arm, which put the handguard 0.7 m from the supporting
  // shoulder when the arms are only 0.5 m long: the support hand could not
  // reach it at all, so the weapon was only ever held one-handed.
  const weaponAnchor = new THREE.Group();
  weaponAnchor.position.set(0, -0.23, 0.1);
  leftElbow.add(weaponAnchor);

  // Legs with knee pad & boots. Thigh, shin and foot are separate so the
  // knee and the ankle can bend.
  const THIGH_LEN = 0.34;
  const makeLeg = (side: number): { hip: THREE.Group; knee: THREE.Group; ankle: THREE.Group } => {
    const pivot = new THREE.Group();
    pivot.position.set(side * (pw * 0.26), 0, 0);

    const hipParts = new JointParts();
    hipParts.add(
      new THREE.BoxGeometry(lw * 1.08, THIGH_LEN, lw * 1.08),
      mainMat,
      localMatrix(0, -THIGH_LEN * 0.5 + 0.01, 0),
      true,
      false,
    );

    const knee = new THREE.Group();
    knee.position.y = -THIGH_LEN;
    pivot.add(knee);

    const kneeParts = new JointParts();
    kneeParts.add(
      new THREE.BoxGeometry(lw * 1.08, 0.3, lw * 1.08),
      mainMat,
      localMatrix(0, -0.145, 0),
      true,
      false,
    );
    kneeParts.add(
      new THREE.BoxGeometry(lw * 1.16, 0.1, lw * 1.18),
      trimMat,
      localMatrix(0, 0.01, 0.01),
      false,
      false,
    );

    const ankle = new THREE.Group();
    ankle.position.y = -0.29;
    knee.add(ankle);

    const ankleParts = new JointParts();
    ankleParts.add(
      new THREE.BoxGeometry(lw * 1.2, 0.15, lw * 1.48),
      trimMat,
      localMatrix(0, -0.02, 0.04),
      true,
      false,
    );

    hipParts.build(pivot, track);
    kneeParts.build(knee, track);
    ankleParts.build(ankle, track);

    hips.add(pivot);
    return { hip: pivot, knee, ankle };
  };

  const leftLegRig = makeLeg(-1);
  const rightLegRig = makeLeg(1);
  const leftLeg = leftLegRig.hip;
  const rightLeg = rightLegRig.hip;
  const leftKnee = leftLegRig.knee;
  const rightKnee = rightLegRig.knee;
  const leftAnkle = leftLegRig.ankle;
  const rightAnkle = rightLegRig.ankle;

  torsoParts.build(torso, track);
  spineParts.build(spine, track);
  headParts.build(head, track);

  return {
    root,
    bodyPivot,
    torso,
    head,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    weaponAnchor,
    contactShadow,
    walkPhase: 0,
    hips,
    spine,
    neck,
    leftElbow,
    rightElbow,
    leftKnee,
    rightKnee,
    leftAnkle,
    rightAnkle,
    anim: makeAnimState(),
    dispose: () => {
      for (const g of geosToDispose) g.dispose();
    },
  };
}

/**
 * The joints a pose can drive, in the order the pose system lists them.
 *
 * The list is fixed for the life of a rig, so it is built once and kept:
 * rebuilding it every frame allocated thirteen objects per actor per frame.
 */
const jointLists = new WeakMap<CharacterRig, { name: JointName; obj: THREE.Group }[]>();

function jointList(rig: CharacterRig): { name: JointName; obj: THREE.Group }[] {
  const cached = jointLists.get(rig);
  if (cached) return cached;
  const list: { name: JointName; obj: THREE.Group }[] = [
    { name: 'spine', obj: rig.spine },
    { name: 'neck', obj: rig.neck },
    { name: 'shoulderL', obj: rig.leftArm },
    { name: 'elbowL', obj: rig.leftElbow },
    { name: 'shoulderR', obj: rig.rightArm },
    { name: 'elbowR', obj: rig.rightElbow },
    { name: 'hipL', obj: rig.leftLeg },
    { name: 'kneeL', obj: rig.leftKnee },
    { name: 'ankleL', obj: rig.leftAnkle },
    { name: 'hipR', obj: rig.rightLeg },
    { name: 'kneeR', obj: rig.rightKnee },
    { name: 'ankleR', obj: rig.rightAnkle },
  ];
  jointLists.set(rig, list);
  return list;
}

const AIM_JOINTS: JointName[] = ['spine', 'neck', 'shoulderL', 'elbowL', 'shoulderR', 'elbowR'];
const MELEE_JOINTS: JointName[] = ['spine', 'shoulderR', 'elbowR'];
const WAVE_JOINTS: JointName[] = ['shoulderR', 'elbowR'];

/**
 * The poses the weapon layer may play over. A climb or a hang owns both arms,
 * so the gun has to wait until the character is on its feet again.
 */
const AIMABLE: PoseName[] = ['idle', 'move', 'rise', 'fall', 'land'];

/**
 * The weapon layer. The right arm holds the gun at the aim pitch, with the
 * recoil and the reload tilt folded in, and the left arm comes up to support
 * the barrel while aiming down sights.
 */
const FORWARD = new THREE.Vector3(0, 0, 1);
const _aimDir = new THREE.Vector3();
const _rootQuat = new THREE.Quaternion();
const _targetQuat = new THREE.Quaternion();
const _parentQuat = new THREE.Quaternion();
const _localQuat = new THREE.Quaternion();

/**
 * Turns the weapon's anchor so the barrel points along the character's
 * forward, tilted by the aim pitch and kicked by the recoil.
 *
 * The anchor hangs off the forearm and the arm swings sideways as well as
 * forward, so the orientation is worked out against the arm's real world
 * rotation rather than by adding up the angles along the chain.
 */
function aimWeapon(
  rig: CharacterRig,
  actor: ActorState,
  step: number,
): void {
  const kick =
    (actor.fireCooldown > 0 ? Math.min(0.28, actor.fireCooldown * 1.4) : 0) -
    (actor.reloadingTimer > 0 ? 0.55 : 0);
  const pitch = actor.pitch + kick;

  // The direction the barrel should point, in the character's own frame.
  _aimDir.set(0, Math.sin(pitch), Math.cos(pitch));
  rig.root.updateMatrixWorld(true);
  rig.root.getWorldQuaternion(_rootQuat);
  _aimDir.applyQuaternion(_rootQuat);

  // A rotation that takes the barrel's own forward onto that direction.
  _targetQuat.setFromUnitVectors(FORWARD, _aimDir);

  // And the local rotation that puts it there, given where the arm is.
  const parent = rig.weaponAnchor.parent;
  if (!parent) return;
  parent.getWorldQuaternion(_parentQuat);
  _localQuat.copy(_parentQuat).invert().multiply(_targetQuat);

  rig.weaponAnchor.quaternion.slerp(_localQuat, 1 - Math.exp(-18 * step));
}

/**
 * The weapon layer: the right arm holds the grip and the left arm supports the
 * barrel under the handguard.
 *
 * The gun's origin is at the grip, with the barrel running forward along the
 * weapon's own +Z, and it hangs off the forearm. So raising the arm to aim
 * used to swing the barrel up with it, and the weapon ended up pointing over
 * the character's head. The anchor now cancels the arm's base swing and adds
 * the aim pitch instead, so the barrel points where the character is looking
 * while the arm does the work of bringing the weapon up.
 */
interface AimLayer {
  pose: Pose;
  /** The gun's local pitch, in the anchor's own frame. */
  anchorX: number;
}

const aimPoseScratch: Pose = createPose();

function buildAimLayer(actor: ActorState): AimLayer {
  const ads = actor.adsBlend ?? 0;
  const recoil = actor.fireCooldown > 0 ? Math.min(0.28, actor.fireCooldown * 1.4) : 0;
  const reload = actor.reloadingTimer > 0 ? 0.55 : 0;
  // A weapon that is merely carried is still held with both hands; aiming
  // down the sights only tightens the hold.
  const tight = ads > 0.2;

  // The arm's swing, and the swing it would have without the recoil and the
  // reload. The anchor cancels the base and leaves those two in, so the muzzle
  // kicks on a shot and dips during a reload.
  const armX = 1.22 - actor.pitch * 0.75 + ads * 0.24 - recoil + reload;
  const elbowX = 1.9 - ads * 0.3;
  const baseArmX = 1.22 - actor.pitch * 0.75 + ads * 0.24;
  const baseElbowX = 1.9 - ads * 0.3;

  // The pose angles are written negated, so the arm's actual rotations are
  // the negations of the pose values.
  const actualArmX = -armX;
  const actualElbowX = -elbowX;
  const baseActualArmX = -baseArmX;
  const baseActualElbowX = -baseElbowX;

  const anchorX =
    -actor.pitch -
    (baseActualArmX + baseActualElbowX) +
    (actualArmX - baseActualArmX);

  // The pose is written into a reusable buffer: a fresh object, and a fresh
  // array per joint, every frame for every actor.
  const pose = aimPoseScratch;
  const set = (joint: JointName, x: number, y: number, z: number) => {
    const a = pose[joint] as [number, number, number];
    a[0] = x;
    a[1] = y;
    a[2] = z;
  };
  set('spine', 0.12, 0.35 - ads * 0.2, 0);
  set('neck', 0, -0.3, 0);
  // The support arm is the character's left, on the +X side, so it reaches
  // across the body and under the barrel: a negative Z swings it inward.
  set('shoulderR', 1.9 - actor.pitch * 0.45, 0, -1.1);
  set('elbowR', 0, 0, 0);
  // The gun arm brings the weapon in toward the body's centre line, so the
  // support hand can reach as far as the handguard.
  set('shoulderL', armX, 0, 1.4);
  set('elbowL', elbowX, 0, 0);

  return { pose, anchorX };
}

function addAngle(pose: Pose, joint: JointName, x: number, y: number, z: number): void {
  const a = pose[joint] ?? [0, 0, 0];
  pose[joint] = [a[0] + x, a[1] + y, a[2] + z];
}

/**
 * Procedural animation: a pose cross-fade with the landing crouch, the
 * forward lean and the turn banking layered on top.
 *
 * `alpha` interpolates the actor between the previous and the current
 * simulation step so a 60 Hz world does not judder on a faster display.
 */
export function animateCharacterRig(
  rig: CharacterRig,
  actor: ActorState,
  dt: number,
  alpha = 1,
): void {
  // A long frame would make the springs explode, so the animation clock is
  // clamped the way the reference rig clamps its delta.
  const step = Math.min(dt, 1 / 20);
  const anim = rig.anim;

  // --- World transform --------------------------------------------------------
  const pos = lerpVec3(actor.prevPosition, actor.position, alpha);
  const yaw = lerpAngle(actor.prevYaw, actor.yaw, alpha);
  rig.root.position.set(pos.x, pos.y, pos.z);
  rig.root.rotation.y = yaw;
  rig.root.visible = actor.alive && !actor.vehicleId;
  if (!rig.root.visible) return;

  const hSpeed = Math.hypot(actor.velocity.x, actor.velocity.z);
  const speed01 = clamp(hSpeed / SPRINT_SPEED, 0, 1);
  anim.time += step;

  // --- Heading ----------------------------------------------------------------
  // The collider turns instantly; the body arcs into the turn.
  if (!anim.seeded) {
    anim.rigYaw = yaw;
    anim.seeded = true;
  }
  const yawBefore = anim.rigYaw;
  anim.rigYaw = lerpAngle(anim.rigYaw, yaw, 1 - Math.exp(-13 * step));
  const yawDelta = step > 0 ? wrapAngle(anim.rigYaw - yawBefore) / step : 0;
  anim.yawRate = lerp(anim.yawRate, yawDelta, 1 - Math.exp(-8 * step));

  // --- Run cycle --------------------------------------------------------------
  // The phase advances with the distance travelled, so the feet never skate.
  if (actor.grounded && actor.movePhase === 'free' && hSpeed > 0) {
    const stride = lerp(0.4, 0.95, speed01);
    rig.walkPhase = (rig.walkPhase + ((hSpeed * step) / stride) * Math.PI) % TAU;
  }
  anim.runPhase = rig.walkPhase;

  // --- Ladder cycle -----------------------------------------------------------
  // One rung is 0.5 m of climb, so the cadence follows the climb speed.
  if (actor.ladderTravel > 0) anim.ladderDist = actor.ladderTravel;
  else anim.ladderDist += Math.abs(actor.velocity.y) * step;
  const ladderTarget = (anim.ladderDist / 0.5) * TAU;
  anim.ladderPhase = lerp(anim.ladderPhase, ladderTarget, 1 - Math.exp(-20 * step));

  // --- Landing crouch spring --------------------------------------------------
  anim.crouchVel += (-170 * anim.crouch - 15 * anim.crouchVel) * step;
  anim.crouch += anim.crouchVel * step;

  const wasGrounded = anim.prevGrounded;
  const landed = actor.grounded && !wasGrounded;
  const jumped = !actor.grounded && wasGrounded;
  const impact = actor.landImpact;
  if (impact > anim.prevLandImpact + 1e-3 || (landed && anim.prevLandImpact <= 1e-3)) {
    const fall = actor.airPeak;
    if (fall > 0.35) {
      anim.crouchVel += clamp(fall * 1.1, 1.0, 6.0) * Math.max(impact, 0.35);
    }
  }
  if (jumped) {
    anim.lead = Math.sin(rig.walkPhase) >= 0 ? 1 : -1;
    anim.crouchVel -= 1.5;
  }
  anim.prevLandImpact = impact;
  anim.prevGrounded = actor.grounded;

  // --- Forward lean and turn banking -----------------------------------------
  const accel = step > 0 ? (hSpeed - anim.lastSpeed) / step : 0;
  anim.lastSpeed = hSpeed;
  const leanTarget = actor.grounded ? clamp(accel * 0.018, -0.22, 0.22) : 0;
  anim.lean = lerp(anim.lean, leanTarget, 1 - Math.exp(-6 * step));
  // The rig's yaw turns toward +X, so leaning into the turn is a negative roll.
  const bankTarget = actor.grounded
    ? clamp(-anim.yawRate * 0.06 * clamp(hSpeed / SPRINT_SPEED, 0, 1), -0.32, 0.32)
    : 0;
  anim.bank = lerp(anim.bank, bankTarget, 1 - Math.exp(-7 * step));

  anim.crouchAmt = lerp(anim.crouchAmt, actor.crouching ? 1 : 0, 1 - Math.exp(-12 * step));

  // --- Pose selection and cross-fade ------------------------------------------
  const active = selectPoseName({
    activeMoveId: actor.activeMoveId,
    movePhase: actor.movePhase,
    moveKind: actor.moveKind,
    climbing: actor.climbing,
    grounded: actor.grounded,
    landStun: actor.landStun,
    velocityY: actor.velocity.y,
    hSpeed,
  });

  // A scripted traversal snaps the body across faster than free locomotion.
  const rate = actor.movePhase === 'scripted' ? 16 : 11;
  const k = 1 - Math.exp(-rate * step);
  for (const name of POSE_NAMES) {
    const w = lerp(anim.poseWeights[name], name === active ? 1 : 0, k);
    anim.poseWeights[name] = w < 0.002 ? 0 : w;
  }

  // The traversal's progress is interpolated between the last two simulation
  // states, so a climb plays smoothly on a display that is faster than the
  // sixty hertz simulation. Without this the pose holds its value for a
  // frame and then jumps, which reads as the climb stuttering.
  const simDt = 1 / 60;
  const moveU =
    actor.moveTime > 0
      ? clamp((actor.moveT - simDt + alpha * simDt) / actor.moveTime, 0, 1)
      : 0;
  const ctx: PoseContext = {
    time: anim.time,
    runPhase: anim.runPhase,
    speed01,
    moveU,
    ladderPhase: anim.ladderPhase,
    lead: anim.lead,
  };

  const entries: WeightedPose[] = [];
  for (const name of POSE_NAMES) {
    const w = anim.poseWeights[name];
    if (w <= 0) continue;
    entries.push({ pose: POSES[name](ctx), weight: w });
  }
  let blended = blendPoses(entries);

  // --- Layers over the blended pose -------------------------------------------
  const hasWeapon = actor.gearIds.length > 0;
  const canAim = hasWeapon && AIMABLE.includes(active);
  anim.aimWeight = lerp(anim.aimWeight, canAim ? 1 : 0, 1 - Math.exp(-14 * step));
  const aim = buildAimLayer(actor);
  if (anim.aimWeight > 0.001) {
    blended = overlayPose(blended, aim.pose, anim.aimWeight, AIM_JOINTS);
  }
  // The gun's anchor turns the barrel to where the character is looking.
  //
  // It has to be computed against the arm's actual world orientation: the
  // arm swings sideways as well as forward, so the angles along the chain do
  // not simply add up, and working them out by hand sent the barrel over
  // the character's head.
  aimWeapon(rig, actor, step);

  if (actor.activeMoveId === 'melee_swing') {
    const t = clamp(1 - actor.activeMoveTimer / 0.38, 0, 1);
    blended = overlayPose(
      blended,
      {
        spine: [0, (t - 0.5) * 1.8, 0],
        shoulderR: [1.4, 0, (t - 0.5) * 1.5],
        elbowR: [0.2, 0, 0],
      },
      1,
      MELEE_JOINTS,
    );
  }

  if (actor.activeMoveId === 'emote_wave') {
    const wave = Math.sin(actor.activeMoveTimer * 16);
    blended = overlayPose(
      blended,
      {
        shoulderR: [2.6, 0, wave * 0.4],
        elbowR: [0.3 + wave * 0.25, 0, 0],
      },
      1,
      WAVE_JOINTS,
    );
  }

  // --- Additive layers --------------------------------------------------------
  const crouch = anim.crouch;
  const lean = anim.lean;
  const crouchAmt = anim.crouchAmt;
  addAngle(blended, 'spine', -0.35 * crouch - lean, 0, 0);
  addAngle(blended, 'neck', 0.2 * crouch + lean * 0.6, 0, 0);
  addAngle(blended, 'hipL', 0.75 * crouch + 0.6 * crouchAmt, 0, 0);
  addAngle(blended, 'hipR', 0.75 * crouch + 0.6 * crouchAmt, 0, 0);
  addAngle(blended, 'kneeL', -1.4 * crouch - 1.1 * crouchAmt, 0, 0);
  addAngle(blended, 'kneeR', -1.4 * crouch - 1.1 * crouchAmt, 0, 0);
  addAngle(blended, 'ankleL', 0.65 * crouch + 0.5 * crouchAmt, 0, 0);
  addAngle(blended, 'ankleR', 0.65 * crouch + 0.5 * crouchAmt, 0, 0);
  addAngle(blended, 'elbowL', 0.4 * crouch, 0, 0);
  addAngle(blended, 'elbowR', 0.4 * crouch, 0, 0);

  // --- Body spin for the trick moves ------------------------------------------
  let spinPitch = 0;
  const move = actor.activeMoveId;
  if (move === 'front_flip' || move === 'back_flip' || move === 'double_jump') {
    const duration = move === 'front_flip' ? 0.58 : move === 'back_flip' ? 0.56 : 0.42;
    const t = clamp(1 - actor.activeMoveTimer / duration, 0, 1);
    // A negative pitch is a forward rotation in the pose convention.
    spinPitch = (move === 'back_flip' ? 1 : -1) * TAU * ease(t);
  } else if (move === 'roll') {
    const t = clamp(1 - actor.activeMoveTimer / 0.44, 0, 1);
    spinPitch = -TAU * ease(t);
  }

  // --- Write the joints -------------------------------------------------------
  const rootAngle = poseAngle(blended, 'root');
  const hipsY = rootAngle[1];
  // The body pivot carries the heading lag and the bank; the hips carry the
  // lean and the trick spin, so a tumble turns about the middle of the body.
  rig.bodyPivot.rotation.set(0, wrapAngle(anim.rigYaw - yaw), rootAngle[2] + anim.bank);
  rig.hips.rotation.set(-(rootAngle[0] + spinPitch), 0, 0);
  rig.bodyPivot.position.set(0, hipsY - 0.15 * crouch - 0.2 * crouchAmt, 0);

  for (const joint of jointList(rig)) {
    const a = poseAngle(blended, joint.name);
    // The X angle is negated because this rig faces +Z and the pose numbers
    // come from a rig that faces -Z.
    joint.obj.rotation.set(-a[0], a[1], a[2]);
  }
}
