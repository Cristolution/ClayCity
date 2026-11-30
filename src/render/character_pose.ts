import { clamp, lerp } from '../core/math.ts';
import type { MovePhase } from '../core/types.ts';

/**
 * Procedural pose system for the clay character rig.
 *
 * A pose maps a joint to a [x, y, z] euler triple in radians. There are no
 * animation clips anywhere in the project: every pose here is a pure function
 * of the character's state, so the renderer can cross-fade between any two of
 * them without a single baked key.
 *
 * Angle convention. The numbers are ported from the reference rig
 * (Clay_City/game/scripts/player_rig.gd), which faces -Z. This rig faces +Z,
 * so the renderer negates the X component of every angle it writes to a joint:
 * a limb that hangs below its joint swings forward on -X here, and a chest that
 * sits above its joint leans forward on +X, which is exactly the flip the
 * facing change implies. Y (twist) and Z (splay) keep their sign because the
 * limb joints sit on the same side of the body in both rigs.
 *
 * The 'root' entry is not a joint angle triple. It is
 * [bodyPitch, hipsHeightOffset, bodyRoll]:
 *  - bodyPitch follows the same convention as every other X angle,
 *  - hipsHeightOffset is in metres and moves the whole body up or down,
 *  - bodyRoll is a side tilt in the renderer's own convention (a positive
 *    value tilts the top of the body toward -X).
 */

export type JointName =
  | 'spine'
  | 'neck'
  | 'shoulderL'
  | 'elbowL'
  | 'shoulderR'
  | 'elbowR'
  | 'hipL'
  | 'kneeL'
  | 'ankleL'
  | 'hipR'
  | 'kneeR'
  | 'ankleR'
  | 'root';

export type Pose = Partial<Record<JointName, readonly [number, number, number]>>;

export type PoseName =
  | 'idle'
  | 'move'
  | 'rise'
  | 'fall'
  | 'hang'
  | 'ladder'
  | 'climb'
  | 'mantle'
  | 'roll'
  | 'tuck'
  | 'slide'
  | 'dive'
  | 'aim'
  | 'land';

/** Every joint a pose can address, in a stable order. */
export const JOINT_NAMES: readonly JointName[] = [
  'spine',
  'neck',
  'shoulderL',
  'elbowL',
  'shoulderR',
  'elbowR',
  'hipL',
  'kneeL',
  'ankleL',
  'hipR',
  'kneeR',
  'ankleR',
  'root',
];

/** Every pose the renderer can cross-fade between. */
export const POSE_NAMES: readonly PoseName[] = [
  'idle',
  'move',
  'rise',
  'fall',
  'hang',
  'ladder',
  'climb',
  'mantle',
  'roll',
  'tuck',
  'slide',
  'dive',
  'aim',
  'land',
];

/**
 * Everything a pose is allowed to look at. Keeping the clock and the phases
 * here means a pose stays a pure function and the rig owns all the state.
 */
export interface PoseContext {
  /** Seconds since the rig started animating; drives idle breathing and wobbles. */
  time: number;
  /** Run-cycle phase in radians, advanced by distance travelled. */
  runPhase: number;
  /** Horizontal speed normalised against the sprint speed, 0..1. */
  speed01: number;
  /** Progress through the current scripted traversal, 0..1. */
  moveU: number;
  /** Ladder cycle phase in radians; one full cycle is one rung (0.5 m). */
  ladderPhase: number;
  /** +1 when the left leg leads the next take-off, -1 otherwise. */
  lead: number;
}

/** Smoothstep, the easing the reference rig uses for every scripted move. */
export function ease(x: number): number {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

export type PoseFn = (ctx: PoseContext) => Pose;

function poseIdle(ctx: PoseContext): Pose {
  // A slow breath so a standing character is never completely frozen.
  const b = Math.sin(ctx.time * 1.9);
  return {
    spine: [-0.04 + 0.02 * b, 0, 0],
    neck: [0.04 - 0.015 * b, 0, 0],
    shoulderL: [0.06, 0, -0.1 - 0.02 * b],
    shoulderR: [0.06, 0, 0.1 + 0.02 * b],
    elbowL: [0.18, 0, 0],
    elbowR: [0.18, 0, 0],
    hipL: [0.04, 0, -0.04],
    hipR: [-0.02, 0, 0.04],
    kneeL: [-0.08, 0, 0],
    kneeR: [-0.05, 0, 0],
    ankleL: [0.04, 0, 0],
    ankleR: [0.07, 0, 0],
    root: [0, -0.012 - 0.006 * b, 0],
  };
}

function poseMove(ctx: PoseContext): Pose {
  const sp = Math.sin(ctx.runPhase);
  const cp = Math.cos(ctx.runPhase);
  const s = ctx.speed01;
  const swing = lerp(0.42, 1.0, s);
  const kneeLift = lerp(0.75, 1.75, s);
  const hipL = swing * sp;
  const hipR = -swing * sp;
  // A knee folds while its leg swings forward and stays nearly straight in stance.
  const kneeL = -(0.12 + kneeLift * Math.max(0, cp));
  const kneeR = -(0.12 + kneeLift * Math.max(0, -cp));
  const arm = swing * 0.85;
  const elbow = lerp(0.35, 1.45, s);
  const forward = -(0.06 + 0.24 * s);
  return {
    spine: [forward, 0.16 * s * sp, 0],
    neck: [-forward * 0.7, -0.16 * s * sp, 0],
    shoulderL: [-arm * sp, 0, -0.12],
    shoulderR: [arm * sp, 0, 0.12],
    elbowL: [elbow, 0, 0],
    elbowR: [elbow, 0, 0],
    hipL: [hipL, 0, -0.03],
    hipR: [hipR, 0, 0.03],
    kneeL: [kneeL, 0, 0],
    kneeR: [kneeR, 0, 0],
    ankleL: [-(hipL + kneeL) * 0.5, 0, 0],
    ankleR: [-(hipR + kneeR) * 0.5, 0, 0],
    root: [0, -0.015 - 0.05 * s * Math.abs(cp), 0],
  };
}

/**
 * Swaps the left and right limbs and flips their twist and splay.
 *
 * The reference rig does this so a take-off always leads with the same leg:
 * the pose is written once and mirrored when the other leg leads.
 */
export function mirrorPose(pose: Pose): Pose {
  const out: Pose = {};
  const pairs: [JointName, JointName][] = [
    ['shoulderL', 'shoulderR'],
    ['elbowL', 'elbowR'],
    ['hipL', 'hipR'],
    ['kneeL', 'kneeR'],
    ['ankleL', 'ankleR'],
  ];
  for (const joint of JOINT_NAMES) {
    if (joint === 'spine' || joint === 'neck' || joint === 'root') {
      out[joint] = pose[joint];
      continue;
    }
    const swap = pairs.find((p) => p[0] === joint);
    const source = swap ? pose[swap[1]] : pose[joint];
    out[joint] = source ? [source[0], -source[1], -source[2]] : undefined;
  }
  return out;
}

function poseRise(ctx: PoseContext): Pose {
  // The leading leg is tucked up as the character leaves the ground.
  const base: Pose = {
    spine: [-0.15, 0, 0],
    neck: [0.1, 0, 0],
    shoulderL: [1.5, 0, -0.2],
    shoulderR: [0.5, 0, 0.35],
    elbowL: [0.7, 0, 0],
    elbowR: [0.9, 0, 0],
    hipL: [1.15, 0, -0.04],
    kneeL: [-1.5, 0, 0],
    ankleL: [0.35, 0, 0],
    hipR: [-0.2, 0, 0.04],
    kneeR: [-0.55, 0, 0],
    ankleR: [0.45, 0, 0],
    root: [0, 0, 0],
  };
  return ctx.lead >= 0 ? base : mirrorPose(base);
}

function poseFall(ctx: PoseContext): Pose {
  const f = Math.sin(ctx.time * 7.0);
  const g = Math.sin(ctx.time * 5.3 + 1.0);
  return {
    spine: [0.05, 0, 0],
    neck: [-0.05, 0, 0],
    shoulderL: [0.35 + 0.15 * f, 0, -1.05 - 0.12 * g],
    shoulderR: [0.35 - 0.15 * f, 0, 1.05 + 0.12 * g],
    elbowL: [0.45, 0, 0],
    elbowR: [0.45, 0, 0],
    hipL: [0.55 + 0.12 * g, 0, -0.06],
    kneeL: [-0.8, 0, 0],
    ankleL: [0.2, 0, 0],
    hipR: [-0.1 - 0.12 * g, 0, 0.06],
    kneeR: [-0.45, 0, 0],
    ankleR: [0.25, 0, 0],
    root: [0, 0, 0],
  };
}

function poseHang(ctx: PoseContext): Pose {
  // Arms straight up on the lip, the body hanging below it with a slight
  // lean into the wall and the legs bent and dangling.
  const sw = Math.sin(ctx.time * 1.6);
  return {
    spine: [-0.05, 0, 0],
    neck: [-0.3, 0, 0],
    shoulderL: [2.75, 0, 0],
    shoulderR: [2.75, 0, 0],
    elbowL: [0.12, 0, 0],
    elbowR: [0.12, 0, 0],
    hipL: [0.18 + 0.06 * sw, 0, -0.05],
    kneeL: [-0.35, 0, 0],
    ankleL: [0.3, 0, 0],
    hipR: [-0.02 - 0.06 * sw, 0, 0.05],
    kneeR: [-0.5, 0, 0],
    ankleR: [0.35, 0, 0],
    root: [0, 0, 0],
  };
}

function poseLadder(ctx: PoseContext): Pose {
  // One cycle is one rung; the phase comes from the distance climbed, so the
  // cadence always matches the climb speed.
  const sq = Math.sin(ctx.ladderPhase);
  const liftL = 0.5 - 0.5 * sq;
  const liftR = 0.5 + 0.5 * sq;
  return {
    spine: [-0.08, 0, 0],
    neck: [-0.15, 0, 0],
    shoulderL: [2.35 + 0.4 * sq, 0, 0.05],
    shoulderR: [2.35 - 0.4 * sq, 0, -0.05],
    elbowL: [1.0 - 0.5 * sq, 0, 0],
    elbowR: [1.0 + 0.5 * sq, 0, 0],
    hipL: [0.3 + 0.9 * liftL, 0, -0.04],
    kneeL: [-0.35 - 1.2 * liftL, 0, 0],
    ankleL: [0.25 * liftL, 0, 0],
    hipR: [0.3 + 0.9 * liftR, 0, 0.04],
    kneeR: [-0.35 - 1.2 * liftR, 0, 0],
    ankleR: [0.25 * liftR, 0, 0],
    root: [0, 0, 0],
  };
}

function poseMantle(ctx: PoseContext): Pose {
  // Hands on the lip, knee up on the ledge, body folding over it.
  const e = ease(ctx.moveU * 1.4);
  const pose: Pose = {
    spine: [-0.55 + 0.3 * e, 0, 0],
    neck: [0.35, 0, 0],
    shoulderL: [lerp(1.6, 0.4, e), 0, -0.25],
    shoulderR: [lerp(1.6, 0.4, e), 0, 0.25],
    elbowL: [0.25, 0, 0],
    elbowR: [0.25, 0, 0],
    hipL: [1.55, 0, -0.1],
    kneeL: [-1.9, 0, 0],
    ankleL: [0.4, 0, 0],
    hipR: [lerp(0.2, 0.9, e), 0, 0.15],
    kneeR: [-lerp(0.4, 1.4, e), 0, 0],
    ankleR: [0.3, 0, 0],
    root: [0, -0.05, 0],
  };
  return ctx.lead >= 0 ? pose : mirrorPose(pose);
}

/**
 * The headline traversal: reach and pull up first, then step over onto the top.
 * `a` runs over the first 55% of the move (the pull), `b` over the second half
 * (the step over) and `arc` bows the spine through the middle of the move.
 */
function poseClimb(ctx: PoseContext): Pose {
  const u = clamp(ctx.moveU, 0, 1);
  const a = ease(u / 0.55);
  const b = ease((u - 0.5) / 0.5);
  const arc = Math.sin(Math.PI * u);
  const elbow = 1.7 * Math.sin(Math.PI * a) * (1 - b) + 0.2;
  return {
    spine: [-0.55 * arc, 0, 0],
    neck: [0.25 * arc, 0, 0],
    shoulderL: [lerp(2.75, 0.25, a), 0, -0.15 * a],
    shoulderR: [lerp(2.75, 0.25, a), 0, 0.15 * a],
    elbowL: [elbow, 0, 0],
    elbowR: [elbow, 0, 0],
    hipL: [lerp(lerp(0.15, 1.7, a), 0.1, b), 0, -0.05],
    kneeL: [-lerp(lerp(0.3, 2.1, a), 0.15, b), 0, 0],
    ankleL: [0.3, 0, 0],
    hipR: [lerp(lerp(-0.05, 0.6, a), 0.05, b), 0, 0.05],
    kneeR: [-lerp(lerp(0.4, 1.0, a), 0.1, b), 0, 0],
    ankleR: [0.25, 0, 0],
    root: [0, -0.08 * arc, 0],
  };
}

function poseRoll(): Pose {
  return {
    spine: [-0.95, 0, 0],
    neck: [-0.45, 0, 0],
    shoulderL: [1.3, 0, -0.35],
    shoulderR: [1.3, 0, 0.35],
    elbowL: [1.7, 0, 0],
    elbowR: [1.7, 0, 0],
    hipL: [1.85, 0, -0.08],
    kneeL: [-2.3, 0, 0],
    ankleL: [0.5, 0, 0],
    hipR: [1.7, 0, 0.08],
    kneeR: [-2.2, 0, 0],
    ankleR: [0.5, 0, 0],
    root: [0, -0.18, 0],
  };
}

function poseTuck(): Pose {
  // Tight tuck for the front, back and double flips.
  return {
    spine: [-0.7, 0, 0],
    neck: [-0.35, 0, 0],
    shoulderL: [1.0, 0, -0.3],
    shoulderR: [1.0, 0, 0.3],
    elbowL: [1.8, 0, 0],
    elbowR: [1.8, 0, 0],
    hipL: [1.95, 0, -0.1],
    kneeL: [-2.35, 0, 0],
    ankleL: [0.5, 0, 0],
    hipR: [1.85, 0, 0.1],
    kneeR: [-2.3, 0, 0],
    ankleR: [0.5, 0, 0],
    root: [0, 0.05, 0],
  };
}

function poseSlide(): Pose {
  // Leaning back on the slide, lead leg out front, one hand trailing.
  return {
    spine: [0.7, 0, 0.1],
    neck: [-0.6, 0, 0],
    shoulderL: [-0.5, 0, -0.6],
    shoulderR: [0.9, 0, 0.35],
    elbowL: [0.2, 0, 0],
    elbowR: [1.2, 0, 0],
    hipL: [1.45, 0, -0.05],
    kneeL: [-0.15, 0, 0],
    ankleL: [-0.2, 0, 0],
    hipR: [0.6, 0, 0.15],
    kneeR: [-1.5, 0, 0],
    ankleR: [0.3, 0, 0],
    root: [0.85, -0.33, 0],
  };
}

function poseDive(): Pose {
  // Flat out, arms trailing behind, the body tipped over.
  return {
    spine: [-0.3, 0, 0],
    neck: [0.2, 0, 0],
    shoulderL: [1.4, 0, -0.15],
    shoulderR: [1.4, 0, 0.15],
    elbowL: [0.3, 0, 0],
    elbowR: [0.3, 0, 0],
    hipL: [0.4, 0, -0.05],
    kneeL: [-0.6, 0, 0],
    ankleL: [0.25, 0, 0],
    hipR: [0.3, 0, 0.05],
    kneeR: [-0.4, 0, 0],
    ankleR: [0.25, 0, 0],
    root: [-1.25, 0.35, 0],
  };
}

/**
 * Weapon-ready upper body. The renderer rebuilds this every frame because the
 * arm angle has to follow the aim pitch, the recoil and the reload tilt.
 */
function poseAim(): Pose {
  return {
    spine: [0.12, 0.35, 0],
    neck: [0, -0.3, 0],
    shoulderL: [1.4, 0, -0.1],
    elbowL: [0.2, 0, 0],
    shoulderR: [2.6, 0, 0.2],
    elbowR: [1.9, 0, 0],
  };
}

/**
 * Landing reaction: the arms come out for balance. The compression of the
 * legs is the additive crouch layer, not this pose.
 */
function poseLand(): Pose {
  return {
    spine: [0.12, 0, 0],
    neck: [0.1, 0, 0],
    shoulderL: [0.4, 0, -0.6],
    shoulderR: [0.4, 0, 0.6],
    elbowL: [0.5, 0, 0],
    elbowR: [0.5, 0, 0],
  };
}

/** The pose registry. Every pose is a pure function of the pose context. */
export const POSES: Record<PoseName, PoseFn> = {
  idle: poseIdle,
  move: poseMove,
  rise: poseRise,
  fall: poseFall,
  hang: poseHang,
  ladder: poseLadder,
  climb: poseClimb,
  mantle: poseMantle,
  roll: poseRoll,
  tuck: poseTuck,
  slide: poseSlide,
  dive: poseDive,
  aim: poseAim,
  land: poseLand,
};

export interface WeightedPose {
  pose: Pose;
  weight: number;
}

/**
 * Weight-normalised angle average of a set of poses.
 *
 * The weights are a cross-fade, not a sum: the total weight is divided out so
 * that a pose at weight 1 and a pose at weight 1 average to the midpoint
 * rather than doubling every angle. A joint a pose does not mention counts as
 * zero, which is what makes a partial pose (the aim layer) safe to blend.
 */
/**
 * The blending scratch.
 *
 * Every actor blends a pose every frame, and a fresh map, thirteen arrays
 * and an object per joint added up to hundreds of short-lived objects per
 * actor per frame. The buffers below are reused instead. They are safe to
 * reuse because the blended pose is written to the joints and then discarded
 * before the next frame, and because the two overlay buffers alternate so an
 * overlay never writes over the pose it is reading.
 */
const accScratch = new Float64Array(JOINT_NAMES.length * 3);
const presentScratch = new Uint8Array(JOINT_NAMES.length);
const blendOut = createPose();
const overlayOutA = createPose();
const overlayOutB = createPose();

/** A pose with every joint present and zeroed, ready to be written into. */
export function createPose(): Pose {
  const pose: Pose = {};
  for (const joint of JOINT_NAMES) {
    pose[joint] = [0, 0, 0];
  }
  return pose;
}

/** Writes a pose's angles into an existing pose, reusing its arrays. */
export function copyPoseInto(out: Pose, src: Pose): Pose {
  for (const joint of JOINT_NAMES) {
    const target = out[joint] as [number, number, number] | undefined;
    const source = src[joint];
    if (target) {
      target[0] = source ? source[0] : 0;
      target[1] = source ? source[1] : 0;
      target[2] = source ? source[2] : 0;
    }
  }
  return out;
}

export function blendPoses(entries: readonly WeightedPose[]): Pose {
  accScratch.fill(0);
  presentScratch.fill(0);
  let total = 0;
  for (const entry of entries) {
    if (entry.weight <= 0) continue;
    total += entry.weight;
    for (let i = 0; i < JOINT_NAMES.length; i++) {
      const joint = JOINT_NAMES[i];
      const angle = entry.pose[joint];
      if (!angle) continue;
      const base = i * 3;
      accScratch[base] += angle[0] * entry.weight;
      accScratch[base + 1] += angle[1] * entry.weight;
      accScratch[base + 2] += angle[2] * entry.weight;
      presentScratch[i] = 1;
    }
  }
  const inv = total > 1e-6 ? 1 / total : 0;
  for (let i = 0; i < JOINT_NAMES.length; i++) {
    const joint = JOINT_NAMES[i];
    const out = blendOut[joint] as [number, number, number];
    const base = i * 3;
    if (presentScratch[i]) {
      out[0] = accScratch[base] * inv;
      out[1] = accScratch[base + 1] * inv;
      out[2] = accScratch[base + 2] * inv;
    } else {
      out[0] = 0;
      out[1] = 0;
      out[2] = 0;
    }
  }
  return blendOut;
}

/**
 * Blend a layer pose over the top of a base pose.
 *
 * Unlike a cross-fade this only overrides the joints it names, so an aiming
 * layer can take over the arms while the legs keep running underneath.
 */
export function overlayPose(
  base: Pose,
  layer: Pose,
  weight: number,
  joints?: readonly JointName[],
): Pose {
  const w = clamp(weight, 0, 1);
  if (w <= 0) return base;
  // The two buffers alternate, so an overlay never writes over the pose it is
  // reading.
  const out = base === overlayOutA ? overlayOutB : overlayOutA;
  for (const joint of JOINT_NAMES) {
    const target = out[joint] as [number, number, number];
    const b = base[joint] ?? [0, 0, 0];
    const l = joints && !joints.includes(joint) ? undefined : layer[joint];
    if (l) {
      target[0] = lerp(b[0], l[0], w);
      target[1] = lerp(b[1], l[1], w);
      target[2] = lerp(b[2], l[2], w);
    } else {
      target[0] = b[0];
      target[1] = b[1];
      target[2] = b[2];
    }
  }
  return out;
}

/** Read one joint's angles out of a pose, defaulting to zero. */
export function poseAngle(pose: Pose, joint: JointName): readonly [number, number, number] {
  return pose[joint] ?? [0, 0, 0];
}

/** The state the pose selector needs from the actor. */
export interface PoseSelection {
  activeMoveId: string | null;
  movePhase: MovePhase;
  moveKind: string;
  climbing: boolean;
  grounded: boolean;
  landStun: number;
  velocityY: number;
  hSpeed: number;
}

/**
 * Picks the single active pose.
 *
 * The order matters: a scripted traversal owns the body while it runs, then
 * the locomotion states, and the airborne states last. Only one pose is ever
 * active; the renderer cross-fades towards it.
 */
export function selectPoseName(s: PoseSelection): PoseName {
  // A scripted traversal is more specific than the generic move id. A
  // climb-up shares its move id with a vault, so without this the climb
  // would play the vault pose and the pull-up would never be seen.
  const scripted = s.movePhase === 'scripted';

  // Tricks own the body while they play out.
  switch (s.activeMoveId) {
    case 'front_flip':
    case 'back_flip':
    case 'double_jump':
    case 'air_dash':
      return 'tuck';
    case 'slide':
      return 'slide';
    case 'dive':
      return 'dive';
    case 'parkour_vault':
      // The same move id covers both a vault and a climb-up; the scripted
      // traversal below decides which one this is.
      if (!scripted) return 'mantle';
      break;
    default:
      break;
  }

  if (scripted) {
    switch (s.moveKind) {
      case 'climb_up':
      case 'ladder_top_off':
        return 'climb';
      case 'to_hang':
      case 'drop_to_hang':
      case 'hang':
        return 'hang';
      case 'to_ladder':
      case 'ladder_down_on':
        return 'ladder';
      case 'mantle':
        return 'mantle';
      default:
        return 'hang';
    }
  }

  if (s.climbing) return 'ladder';
  if (s.activeMoveId === 'roll') return 'roll';
  if (s.grounded) {
    if (s.hSpeed > 0.3) return 'move';
    // A landing stagger keeps the arms out for balance until it wears off.
    return s.landStun > 0 ? 'land' : 'idle';
  }
  return s.velocityY > 0.5 ? 'rise' : 'fall';
}
