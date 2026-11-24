import { clamp, damp, dampAngle, lerp } from '../core/math.ts';
import { tileKey } from '../core/serialization.ts';
import type { ActorState, InputCommand, Vec3 } from '../core/types.ts';
import type { WorldState } from '../core/world.ts';
import { triggerActorMove, updateActorMoveTimers } from './moves.ts';
import {
  findLadder,
  getSupportYAt,
  isCellBlocked,
  moveAndCollideXZ,
  resolvePropCollisionsXZ,
} from './physics.ts';

// --- Tuning -----------------------------------------------------------------
// The feel targets are ported from the Clay_City reference project, whose
// own rule is that "smoothness is the core value". Where this engine differs
// in scale (a 1.75 m actor in a 1 m cell grid, against a 1.05 m figure there)
// the *time constants* are matched rather than the raw numbers, because the
// time constant is what the player actually perceives.

const GRAVITY = 24.0;
/** Falling is faster than rising: the arc reads as snappy rather than floaty. */
const FALL_GRAVITY_MULT = 1.55;
/** Releasing jump early multiplies gravity, cutting the rise short. */
const JUMP_RELEASE_MULT = 2.4;
const TERMINAL_FALL = 35.0;

const JUMP_SPEED = 9.2;
const COYOTE_TIME = 0.16;
const JUMP_BUFFER = 0.16;

/**
 * Exponential approach rates. These are time constants, not accelerations:
 * ground 1/11 = 91 ms to reach 63% of the target speed, air 1/3.5 = 286 ms.
 * The previous implementation used a linear `clamp(rate * dt, 0, 1)` blend at
 * rate 42, which reached 70% of the target in a single frame and read as
 * twitchy rather than smooth.
 */
const GROUND_ACCEL = 11.0;
const GROUND_DECEL = 13.0;
const AIR_ACCEL = 3.5;

const ACTOR_RADIUS = 0.28;
const ACTOR_HEIGHT = 1.75;

const WALK_SPEED = 5.8;
const SPRINT_SPEED = 8.8;
const CROUCH_SPEED = 3.4;

/** A landing softer than this does not register as an impact. */
const LAND_IMPACT_FALL = 0.35;
/** Fall distance that maps to a full-strength landing impact. */
const LAND_IMPACT_SCALE = 2.5;
/** A fall this far converts into a roll instead of a hard stop. */
const ROLL_FALL = 3.2;
const LAND_STUN_TIME = 0.28;
/** Movement target multiplier while stunned by a bad landing. */
const STUN_SPEED_SCALE = 0.35;

/**
 * Highest ledge the actor can reach and pull themselves over.
 *
 * The reference project allows 0.85 m of mantle and 1.5 m of grab for its
 * 1.05 m figures. This engine's actors are 1.75 m tall in the same 1 m
 * grid, so both are scaled by roughly the same factor.
 */
const MANTLE_MAX_AIR = 1.3;
const GRAB_REACH = 2.2;
/** How far the actor's feet hang below the lip of a ledge while hanging. */
const HANG_OFFSET = 2.0;
const HANG_GAP = 0.03;
/** Speed of climbing a ladder. */
const CLIMB_SPEED = 3.4;
/** How far the body stands off the ladder face. */
const LADDER_GAP = 0.16;

const VELOCITY_EPS = 1e-5;

/** End velocity for the traversal a scripted move finishes with. */
const endVelocities = new WeakMap<ActorState, Vec3>();

/**
 * The ledge an actor is currently hanging from. Hanging is an indefinite
 * state rather than a timed move, so the details of the ledge live here
 * instead of in the move state.
 */
const hangInfo = new WeakMap<ActorState, Ledge>();

function ease(x: number): number {
  const c = clamp(x, 0, 1);
  return c * c * (3 - 2 * c);
}

function inverseLerp(a: number, b: number, x: number): number {
  if (Math.abs(b - a) < 1e-6) return x >= b ? 1 : 0;
  return (x - a) / (b - a);
}

/**
 * Starts a scripted traversal.
 *
 * Vertical and horizontal travel are eased over *different windows* of the
 * same normalised time, so the body rises first and then steps forwards
 * instead of sliding along a diagonal. `arc` adds a parabolic bump that peaks
 * at the midpoint.
 */
function beginMove(
  actor: ActorState,
  kind: string,
  to: Vec3,
  duration: number,
  vRange: [number, number],
  hRange: [number, number],
  arc = 0,
  endVelocity: Vec3 = { x: 0, y: 0, z: 0 },
): void {
  actor.movePhase = 'scripted';
  actor.moveKind = kind;
  actor.moveT = 0;
  actor.moveTime = Math.max(0.01, duration);
  actor.moveFrom = { ...actor.position };
  actor.moveTo = { ...to };
  actor.moveVRange = vRange;
  actor.moveHRange = hRange;
  actor.moveArc = arc;
  actor.velocity.x = 0;
  actor.velocity.y = 0;
  actor.velocity.z = 0;
  endVelocities.set(actor, endVelocity);
}

/**
 * Advances a scripted traversal. Returns true while the actor is still under
 * the move system's control.
 */
function stepScriptedMove(actor: ActorState, dt: number): boolean {
  if (actor.movePhase !== 'scripted') return false;

  // Hanging is an indefinite state, not a timed move.
  if (actor.moveKind === 'hang') return true;

  actor.moveT += dt;
  const u = clamp(actor.moveT / actor.moveTime, 0, 1);
  const v = ease(inverseLerp(actor.moveVRange[0], actor.moveVRange[1], u));
  const h = ease(inverseLerp(actor.moveHRange[0], actor.moveHRange[1], u));

  actor.position.x = lerp(actor.moveFrom.x, actor.moveTo.x, h);
  actor.position.z = lerp(actor.moveFrom.z, actor.moveTo.z, h);
  actor.position.y =
    lerp(actor.moveFrom.y, actor.moveTo.y, v) + actor.moveArc * 4 * u * (1 - u);
  actor.velocity.x = 0;
  actor.velocity.y = 0;
  actor.velocity.z = 0;

  if (u >= 1) {
    const endVel = endVelocities.get(actor);
    const finished = actor.moveKind;
    actor.movePhase = 'free';
    actor.moveKind = '';
    actor.moveT = 0;
    actor.moveTime = 0;
    if (endVel) {
      actor.velocity.x = endVel.x;
      actor.velocity.y = endVel.y;
      actor.velocity.z = endVel.z;
    }
    // Mounting a ladder hands the body over to the ladder state.
    if (finished === 'to_ladder') actor.climbing = true;
    // Coyote time is refreshed the moment a traversal ends, so the player can
    // jump straight out of a mantle instead of waiting for a landing.
    actor.coyoteTimer = COYOTE_TIME;
    actor.airPeak = actor.position.y;
  }
  return true;
}

interface Ledge {
  /** Height of the walkable top surface. */
  topY: number;
  /** Where the actor stands once it has pulled itself up. */
  standX: number;
  standZ: number;
  /** Unit vector pointing away from the wall, towards the actor. */
  outX: number;
  outZ: number;
}

/**
 * Finds a ledge in front of the actor that it could pull itself onto.
 *
 * The world is a 1 m tile grid rather than free geometry, so this is the
 * grid equivalent of the reference's raycast probe: step forward into the
 * cell ahead, then walk up looking for a solid top with clear space above
 * it and room for the actor to stand.
 */
function findLedge(world: WorldState, actor: ActorState): Ledge | null {
  const probeX = Math.floor(actor.position.x + Math.sin(actor.yaw) * 0.62);
  const probeZ = Math.floor(actor.position.z + Math.cos(actor.yaw) * 0.62);
  const feetY = actor.position.y;
  const baseY = Math.floor(feetY);

  for (let dy = 1; dy <= 3; dy++) {
    const blockBelow = world.grid.tiles.get(tileKey(probeX, baseY + dy - 1, probeZ));
    const spaceAbove = !world.grid.tiles.get(tileKey(probeX, baseY + dy, probeZ));
    const headClear = !world.grid.tiles.get(tileKey(probeX, baseY + dy + 1, probeZ));
    if (!blockBelow || !spaceAbove || !headClear) continue;

    const topY = baseY + dy;
    const rel = topY - feetY;
    if (rel < 0.4 || rel > GRAB_REACH) continue;

    // The actor has to fit where it is going to land.
    if (isCellBlocked(world, probeX, topY, probeZ)) continue;
    if (isCellBlocked(world, probeX, topY + 1, probeZ)) continue;

    const cx = probeX + 0.5;
    const cz = probeZ + 0.5;
    let outX = actor.position.x - cx;
    let outZ = actor.position.z - cz;
    const len = Math.hypot(outX, outZ);
    if (len < VELOCITY_EPS) {
      outX = -Math.sin(actor.yaw);
      outZ = -Math.cos(actor.yaw);
    } else {
      outX /= len;
      outZ /= len;
    }

    return { topY, standX: cx, standZ: cz, outX, outZ };
  }
  return null;
}

function findAdjacentWallNormal(
  world: WorldState,
  x: number,
  y: number,
  z: number,
): { nx: number; nz: number } | null {
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  const probeY = Math.floor(y + 0.75);
  for (const [dx, dz] of dirs) {
    const gx = Math.floor(x + dx * 0.48);
    const gz = Math.floor(z + dz * 0.48);
    const t = world.grid.tiles.get(tileKey(gx, probeY, gz));
    if (!t) continue;
    const def = world.registry.getTile(t.tileId);
    if (def && def.collision !== 'none' && def.collision !== 'ladder') {
      return { nx: -dx, nz: -dz };
    }
  }
  return null;
}

/**
 * Shared GTA-style third-person character controller used by BOTH player and AI actors.
 * Forward vector convention: (sin(yaw), 0, cos(yaw)) matching Three.js local +Z.
 * Camera-relative basis: camFwd = (sin(camYaw), cos(camYaw)), camRight = (-cos(camYaw), sin(camYaw)).
 */
export function stepCharacterController(
  world: WorldState,
  actor: ActorState,
  cmd: InputCommand,
  dt: number,
  cameraRelative = true,
): void {
  if (!actor.alive) return;
  if (actor.vehicleId) return;

  updateActorMoveTimers(actor, dt);

  const charDef = world.registry.getCharacter(actor.characterId);
  const speedScale = charDef?.speedScale ?? 1.0;
  const jumpScale = charDef?.jumpScale ?? 1.0;

  // Landing impact and stagger both decay; the camera and the rig read them.
  actor.landImpact = Math.max(0, actor.landImpact - dt * 4);
  if (actor.landStun > 0) actor.landStun = Math.max(0, actor.landStun - dt);

  // --- Hanging from a ledge -------------------------------------------------
  if (actor.movePhase === 'scripted' && actor.moveKind === 'hang') {
    const ledge = hangInfo.get(actor);
    if (!ledge) {
      actor.movePhase = 'free';
      actor.moveKind = '';
      return;
    }
    // "Toward" is how hard the actor is pushing into the wall.
    const toward = -ledge.outX * cmd.moveX - ledge.outZ * cmd.moveZ;
    if (cmd.jumpPressed && toward < -0.4) {
      // Jump away from the wall.
      actor.movePhase = 'free';
      actor.moveKind = '';
      actor.grounded = false;
      actor.velocity.y = 5.6;
      actor.velocity.x = ledge.outX * 4.2;
      actor.velocity.z = ledge.outZ * 4.2;
      actor.yaw = Math.atan2(ledge.outX, ledge.outZ);
      world.events.emit('actor:jump', { actorId: actor.id, kind: 'wall_kick' });
      return;
    }
    if (cmd.crouchHeld) {
      // Let go.
      actor.movePhase = 'free';
      actor.moveKind = '';
      actor.grounded = false;
      actor.velocity.x = ledge.outX * 1.2;
      actor.velocity.z = ledge.outZ * 1.2;
      return;
    }
    if (cmd.jumpPressed || toward > 0.5) {
      // Push into the wall to pull yourself up.
      actor.activeMoveId = 'parkour_vault';
      actor.activeMoveTimer = 0.34;
      beginMove(
        actor,
        'climb_up',
        { x: ledge.standX, y: ledge.topY, z: ledge.standZ },
        0.62,
        [0, 0.7],
        [0.45, 1],
        0,
      );
      return;
    }
    return;
  }

  // --- Scripted traversals ---------------------------------------------------
  if (stepScriptedMove(actor, dt)) return;

  // Compute desired world movement direction.
  // Note: moveZ = -1 when pressing W (forward), moveX = +1 when pressing D (right).
  let dirX = 0;
  let dirZ = 0;
  const inputMag = Math.hypot(cmd.moveX, cmd.moveZ);
  if (inputMag > 0.05) {
    const fwdInput = -cmd.moveZ / Math.max(1, inputMag); // +1 = W (forward)
    const rightInput = cmd.moveX / Math.max(1, inputMag); // +1 = D (right)
    if (cameraRelative) {
      const sinC = Math.sin(cmd.cameraYaw);
      const cosC = Math.cos(cmd.cameraYaw);
      // camFwd = (sinC, cosC), camRight = (-cosC, sinC)
      dirX = fwdInput * sinC + rightInput * -cosC;
      dirZ = fwdInput * cosC + rightInput * sinC;
    } else {
      dirX = rightInput;
      dirZ = -fwdInput;
    }
  }

  // --- Ladder ---------------------------------------------------------------
  if (actor.climbing) {
    const ladder = findLadder(world, actor.position.x, actor.position.y, actor.position.z);
    if (!ladder) {
      actor.climbing = false;
    } else {
      // The actor faces the wall while climbing, so pushing forward is what
      // takes them up it.
      const climb = dirX * ladder.wallX + dirZ * ladder.wallZ;
      if (cmd.jumpPressed) {
        // Leap off the ladder.
        actor.climbing = false;
        actor.grounded = false;
        actor.velocity.x = -ladder.wallX * 3.6;
        actor.velocity.z = -ladder.wallZ * 3.6;
        actor.velocity.y = 5.2;
        actor.yaw = Math.atan2(-ladder.wallX, -ladder.wallZ);
        world.events.emit('actor:jump', { actorId: actor.id, kind: 'wall_kick' });
        return;
      }
      if (cmd.crouchHeld) {
        actor.climbing = false;
        actor.velocity.x = -ladder.wallX * 0.6;
        actor.velocity.z = -ladder.wallZ * 0.6;
        return;
      }

      const speed = CLIMB_SPEED * speedScale;
      const step = climb * speed * dt;
      actor.ladderTravel += Math.abs(step);
      actor.position.y += step;
      actor.velocity.y = step / Math.max(dt, 1e-5);
      actor.velocity.x = ladder.wallX * 0.4;
      actor.velocity.z = ladder.wallZ * 0.4;
      // The actor faces the wall the ladder is fixed to.
      actor.yaw = Math.atan2(ladder.wallX, ladder.wallZ);
      actor.grounded = false;

      const topY = ladder.topY - 1.0;
      if (climb > 0 && actor.position.y >= topY) {
        actor.position.y = topY;
        // Step over onto the top of the wall the ladder is fixed to.
        beginMove(
          actor,
          'ladder_top_off',
          { x: ladder.topStandX, y: ladder.topY, z: ladder.topStandZ },
          0.55,
          [0, 0.7],
          [0.4, 1],
          0,
        );
        actor.climbing = false;
        return;
      }
      if (climb < 0 && actor.position.y <= ladder.bottomY) {
        actor.position.y = ladder.bottomY;
        actor.climbing = false;
        actor.velocity.x = -ladder.wallX * 1.0;
        actor.velocity.z = -ladder.wallZ * 1.0;
        return;
      }
      return;
    }
  }

  // Mounting a ladder: walking into the climbable volume grabs it.
  const ladder = findLadder(world, actor.position.x, actor.position.y, actor.position.z);
  if (ladder && inputMag > 0.1) {
    // The actor has to be moving towards the wall the ladder is fixed to.
    const into = dirX * ladder.wallX + dirZ * ladder.wallZ;
    if (into > 0.5) {
      const grabY = clamp(actor.position.y, ladder.bottomY, ladder.topY - 1.0);
      beginMove(
        actor,
        'to_ladder',
        {
          x: ladder.faceX - ladder.wallX * (ACTOR_RADIUS + LADDER_GAP),
          y: grabY,
          z: ladder.faceZ - ladder.wallZ * (ACTOR_RADIUS + LADDER_GAP),
        },
        0.18,
        [0, 1],
        [0, 1],
        0,
      );
      actor.yaw = Math.atan2(ladder.wallX, ladder.wallZ);
      return;
    }
  }

  // Trigger move abilities: slots 1..2 via Z/X, slot 3 via G (Clay Air Dash)
  if (cmd.moveAbilitySlot >= 1 && cmd.moveAbilitySlot <= 3) {
    const moves = charDef?.defaultMoves ?? ['front_flip', 'roll', 'parkour_vault'];
    if (cmd.moveAbilitySlot === 3) {
      const moveId = moves[3] ?? 'air_dash';
      triggerActorMove(world, actor, moveId);
    } else {
      const moveId = moves[cmd.moveAbilitySlot - 1];
      if (moveId) triggerActorMove(world, actor, moveId);
    }
  }

  // Slide on crouch while sprinting
  if (cmd.crouchHeld && actor.sprinting && actor.grounded && !actor.activeMoveId) {
    triggerActorMove(world, actor, 'slide');
  }

  actor.crouching = cmd.crouchHeld || actor.activeMoveId === 'slide';
  actor.sprinting = cmd.sprintHeld && !actor.crouching;

  const targetSpeed =
    (actor.crouching ? CROUCH_SPEED : actor.sprinting ? SPRINT_SPEED : WALK_SPEED) * speedScale;

  if (
    actor.activeMoveId !== 'slide' &&
    actor.activeMoveId !== 'dive' &&
    actor.activeMoveId !== 'air_dash'
  ) {
    const hv = Math.hypot(actor.velocity.x, actor.velocity.z);
    const targetLen = inputMag > 0.05 ? targetSpeed : 0;
    // Accelerating and decelerating use different rates, chosen by comparing
    // the target speed with the current speed rather than by input alone.
    const rate = actor.grounded
      ? targetLen > hv
        ? GROUND_ACCEL
        : GROUND_DECEL
      : AIR_ACCEL;
    const targetVx = dirX * targetSpeed;
    const targetVz = dirZ * targetSpeed;
    const k = 1 - Math.exp(-rate * dt);
    actor.velocity.x += (targetVx - actor.velocity.x) * k;
    actor.velocity.z += (targetVz - actor.velocity.z) * k;
  } else {
    const drag = Math.exp(-3.0 * dt);
    actor.velocity.x *= drag;
    actor.velocity.z *= drag;
  }

  // A bad landing staggers the actor: the movement target is scaled down so
  // they stumble for a moment instead of stopping dead.
  if (actor.landStun > 0) {
    actor.velocity.x *= STUN_SPEED_SCALE;
    actor.velocity.z *= STUN_SPEED_SCALE;
  }

  // Face aim direction when aiming, or movement direction otherwise
  if (cmd.aimHeld && actor.isPlayer) {
    actor.yaw = dampAngle(actor.yaw, cmd.cameraYaw, 20, dt);
    actor.pitch = cmd.cameraPitch;
  } else if (inputMag > 0.08) {
    const targetYaw = Math.atan2(dirX, dirZ);
    actor.yaw = dampAngle(actor.yaw, targetYaw, actor.grounded ? 16 : 9, dt);
    actor.pitch = cmd.cameraPitch;
  }

  // Coyote time & jump input buffering
  if (actor.grounded) {
    actor.coyoteTimer = COYOTE_TIME;
    actor.doubleJumpUsed = false;
    actor.airPeak = actor.position.y;
  } else {
    actor.coyoteTimer = Math.max(0, actor.coyoteTimer - dt);
    actor.airPeak = Math.max(actor.airPeak, actor.position.y);
  }

  if (cmd.jumpPressed) {
    actor.jumpBufferTimer = JUMP_BUFFER;
  } else {
    actor.jumpBufferTimer = Math.max(0, actor.jumpBufferTimer - dt);
  }

  // Primary jump (ground + coyote) OR mid-air wall-kick / double jump for player
  if (actor.jumpBufferTimer > 0 && actor.coyoteTimer > 0) {
    actor.velocity.y = JUMP_SPEED * jumpScale;
    actor.grounded = false;
    actor.coyoteTimer = 0;
    actor.jumpBufferTimer = 0;
    actor.airPeak = actor.position.y;
    world.events.emit('actor:jump', { actorId: actor.id, kind: 'ground' });
  } else if (cmd.jumpPressed && !actor.grounded && actor.coyoteTimer <= 0 && actor.isPlayer) {
    const wall = findAdjacentWallNormal(world, actor.position.x, actor.position.y, actor.position.z);
    if (wall) {
      // Wall-kick upward & away from wall
      actor.velocity.y = JUMP_SPEED * 0.98 * jumpScale;
      actor.velocity.x = wall.nx * 6.4 + dirX * 2.2;
      actor.velocity.z = wall.nz * 6.4 + dirZ * 2.2;
      actor.yaw = Math.atan2(actor.velocity.x, actor.velocity.z);
      actor.jumpBufferTimer = 0;
      actor.activeMoveId = 'parkour_vault';
      actor.activeMoveTimer = 0.28;
      world.events.emit('actor:jump', { actorId: actor.id, kind: 'wall_kick' });
    } else if (!actor.doubleJumpUsed) {
      actor.doubleJumpUsed = true;
      actor.jumpBufferTimer = 0;
      const djTriggered = triggerActorMove(world, actor, 'double_jump');
      if (!djTriggered) {
        actor.velocity.y = 8.4 * jumpScale;
      } else {
        actor.velocity.y = Math.max(actor.velocity.y, 8.4 * jumpScale);
      }
      if (inputMag > 0.1) {
        actor.velocity.x = dirX * targetSpeed;
        actor.velocity.z = dirZ * targetSpeed;
      }
      world.events.emit('actor:jump', { actorId: actor.id, kind: 'double' });
    }
  }

  // Automatic ledge grab: mantle a low ledge, hang from a high one.
  if (inputMag > 0.2 && actor.velocity.y > -5 && !actor.activeMoveId) {
    const ledge = findLedge(world, actor);
    if (ledge) {
      const rel = ledge.topY - actor.position.y;
      if (rel <= MANTLE_MAX_AIR && (cmd.jumpHeld || !actor.grounded)) {
        actor.activeMoveId = 'parkour_vault';
        actor.activeMoveTimer = 0.34;
        actor.velocity.y = 0;
        actor.doubleJumpUsed = false;
        beginMove(
          actor,
          'mantle',
          { x: ledge.standX, y: ledge.topY, z: ledge.standZ },
          clamp(0.28 + rel * 0.22, 0.3, 0.5),
          [0, 0.75],
          [0.3, 1],
          0,
        );
        return;
      }
      if (rel > MANTLE_MAX_AIR && rel <= GRAB_REACH && !actor.grounded) {
        // Catch the lip and hang from it.
        actor.movePhase = 'scripted';
        actor.moveKind = 'hang';
        actor.moveT = 0;
        actor.moveTime = 1;
        actor.moveFrom = { ...actor.position };
        actor.moveTo = { ...actor.position };
        actor.moveVRange = [0, 1];
        actor.moveHRange = [0, 1];
        actor.moveArc = 0;
        hangInfo.set(actor, ledge);
        actor.position.x = ledge.standX - ledge.outX * (ACTOR_RADIUS + HANG_GAP);
        actor.position.z = ledge.standZ - ledge.outZ * (ACTOR_RADIUS + HANG_GAP);
        actor.position.y = ledge.topY - HANG_OFFSET;
        actor.velocity.x = 0;
        actor.velocity.y = 0;
        actor.velocity.z = 0;
        actor.grounded = false;
        actor.yaw = Math.atan2(-ledge.outX, -ledge.outZ);
        return;
      }
    }
  }

  // Gravity. Falling is faster than rising, and releasing the jump early
  // multiplies gravity so a tap gives a short hop and a hold gives a full arc.
  let g = GRAVITY;
  if (!actor.grounded) {
    if (actor.velocity.y <= 0) {
      g *= FALL_GRAVITY_MULT;
    } else if (!cmd.jumpHeld && !actor.activeMoveId) {
      g *= JUMP_RELEASE_MULT;
    }
  }
  actor.velocity.y -= g * dt;
  if (actor.velocity.y < -TERMINAL_FALL) actor.velocity.y = -TERMINAL_FALL;

  const prevY = actor.position.y;
  const wasGrounded = actor.grounded;
  moveAndCollideXZ(
    world,
    actor.position,
    actor.velocity.x * dt,
    actor.velocity.z * dt,
    ACTOR_RADIUS,
    actor.crouching ? 1.15 : ACTOR_HEIGHT,
    0.58,
  );
  resolvePropCollisionsXZ(world, actor.position, ACTOR_RADIUS);

  // Move Y and stick smoothly when walking down stairs/slopes
  actor.position.y += actor.velocity.y * dt;
  const supportY = getSupportYAt(
    world,
    actor.position.x,
    actor.position.z,
    Math.max(prevY, actor.position.y),
  );
  if (actor.position.y <= supportY + 0.02 && actor.velocity.y <= 0) {
    const fall = actor.airPeak - actor.position.y;
    actor.position.y = supportY;
    actor.velocity.y = 0;
    actor.grounded = true;
    actor.doubleJumpUsed = false;
    onLanded(world, actor, fall, inputMag);
  } else if (wasGrounded && actor.velocity.y <= 0 && actor.position.y - supportY <= 0.32) {
    // Smooth stair descent without airborne jitter
    actor.position.y = supportY;
    actor.velocity.y = 0;
    actor.grounded = true;
    actor.doubleJumpUsed = false;
  } else {
    actor.grounded = false;
  }
}

/**
 * Applies the consequences of touching down: an impact for the camera and
 * the rig, a roll for a long fall, a stagger for a dead-stop landing.
 */
function onLanded(world: WorldState, actor: ActorState, fall: number, inputMag: number): void {
  if (fall <= LAND_IMPACT_FALL) {
    actor.airPeak = actor.position.y;
    return;
  }

  actor.landImpact = clamp(fall / LAND_IMPACT_SCALE, 0, 1);

  if (fall > ROLL_FALL && !actor.activeMoveId) {
    // A long fall rolls out instead of stopping dead.
    triggerActorMove(world, actor, 'roll');
  } else {
    const speed = Math.hypot(actor.velocity.x, actor.velocity.z);
    if (speed < 2.0 && inputMag < 0.5) {
      actor.landStun = LAND_STUN_TIME;
    }
  }
  actor.airPeak = actor.position.y;
}
