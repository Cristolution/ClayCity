import { distXZ, normalize3, wrapAngle } from '../core/math.ts';
import type { ActorState, InputCommand, PropState, TeamId, Vec3, VehicleState } from '../core/types.ts';
import { HASH_ACTOR, HASH_PROP, HASH_VEHICLE, type WorldState } from '../core/world.ts';
import { stepActorCombat } from './combat.ts';
import { stepCharacterController } from './controller.ts';
import { triggerActorMove } from './moves.ts';
import { findPathAStar, type NavGrid } from './nav.ts';
import { raycastTiles } from './physics.ts';
import { stepVehicle } from './vehicle.ts';

const EMPTY_CMD: InputCommand = {
  moveX: 0,
  moveZ: 0,
  lookDeltaX: 0,
  lookDeltaY: 0,
  cameraYaw: 0,
  cameraPitch: 0,
  jumpPressed: false,
  jumpHeld: false,
  sprintHeld: false,
  crouchHeld: false,
  firePressed: false,
  fireHeld: false,
  aimHeld: false,
  reloadPressed: false,
  interactPressed: false,
  moveAbilitySlot: 0,
  pointerNdcX: 0,
  pointerNdcY: 0,
  selectClick: false,
  commandClick: false,
};

/**
 * How far away an enemy can be and still be found through the spatial hash.
 *
 * A shooter fight keeps the enemies within a few metres of each other, so
 * this covers almost every search. Anything further off falls back to
 * walking every actor, which is what the search used to do anyway.
 */
const NEAR_ENEMY_RADIUS = 8;

/**
 * The closest enemy within `radius`, or nothing.
 *
 * The hash answers with everything near the actor, so only a handful of
 * actors are tested rather than the whole world.
 */
function findClosestEnemyNear(
  world: WorldState,
  x: number,
  z: number,
  team: TeamId,
  radius: number,
  playerOnly: boolean,
): ActorState | undefined {
  const hash = world.hash;
  const n = hash.query(x, z, radius);
  const radiusSq = radius * radius;
  let best: ActorState | undefined;
  let bestDistSq = Infinity;
  let bestIndex = -1;
  for (let i = 0; i < n; i++) {
    if (hash.resultKind[i] !== HASH_ACTOR) continue;
    const index = hash.resultIndex[i];
    const other = world.actors[index];
    if (!other.alive || other.team === team) continue;
    if (playerOnly && !other.isPlayer) continue;
    // The squared distance is compared rather than the distance itself:
    // every actor in the neighbourhood is measured, and the square root is
    // the expensive part.
    const dx = other.position.x - x;
    const dz = other.position.z - z;
    const dSq = dx * dx + dz * dz;
    // The scan this replaces kept the first actor with the smallest
    // distance, so the lowest index wins a tie.
    if (dSq < bestDistSq || (dSq === bestDistSq && index < bestIndex)) {
      bestDistSq = dSq;
      best = other;
      bestIndex = index;
    }
  }
  if (!best || bestDistSq >= radiusSq) return undefined;
  return best;
}

/**
 * The closest enemy, wherever it is.
 *
 * The hash finds the enemy while it is close by; a search that finds
 * nothing within reach walks every actor instead, so the same enemy is
 * picked either way.
 */
function findClosestEnemy(
  world: WorldState,
  x: number,
  z: number,
  team: TeamId,
  playerOnly: boolean,
): ActorState | undefined {
  const near = findClosestEnemyNear(world, x, z, team, NEAR_ENEMY_RADIUS, playerOnly);
  if (near) return near;

  let best: ActorState | undefined;
  let bestDistSq = Infinity;
  for (const other of world.actors) {
    if (!other.alive || other.team === team) continue;
    if (playerOnly && !other.isPlayer) continue;
    const dx = other.position.x - x;
    const dz = other.position.z - z;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = other;
    }
  }
  return best;
}

/** The closest building within `radius`, or nothing. */
function findClosestPropNear(
  world: WorldState,
  x: number,
  z: number,
  team: TeamId,
  radius: number,
): PropState | undefined {
  const hash = world.hash;
  const n = hash.query(x, z, radius);
  const radiusSq = radius * radius;
  let best: PropState | undefined;
  let bestDistSq = Infinity;
  let bestIndex = -1;
  for (let i = 0; i < n; i++) {
    if (hash.resultKind[i] !== HASH_PROP) continue;
    const index = hash.resultIndex[i];
    const p = world.props[index];
    if (!p.active || !p.maxHealth || !p.team || p.team === team) continue;
    const dx = p.position.x - x;
    const dz = p.position.z - z;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq || (dSq === bestDistSq && index < bestIndex)) {
      bestDistSq = dSq;
      best = p;
      bestIndex = index;
    }
  }
  if (!best || bestDistSq >= radiusSq) return undefined;
  return best;
}

export function stepAIActor(
  world: WorldState,
  nav: NavGrid,
  actor: ActorState,
  dt: number,
): void {
  if (!actor.alive || actor.isPlayer || actor.aiRole === 'none') return;

  // Bring the spatial hash up to date before anything looks through it.
  world.hash.refresh(world, actor);

  actor.aiStateTimer -= dt;
  if (actor.aiSpawnGrace && actor.aiSpawnGrace > 0) {
    actor.aiSpawnGrace = Math.max(0, actor.aiSpawnGrace - dt);
  }

  // Human-like burst-fire cadence (+0.42s firing, -0.85s..1.45s tactical pause)
  //
  // The phase needs its own flag. The timer only ever counts down, so
  // encoding the phase in its sign meant the recovery branch could never
  // fire: every actor fired one burst at the start of its life and then
  // stayed silent for the rest of the round.
  if (actor.aiBurstTimer === undefined) {
    actor.aiBurstTimer = 0.4 + world.rng.next() * 0.4;
    actor.aiBurstFiring = true;
  } else {
    actor.aiBurstTimer -= dt;
    if (actor.aiBurstFiring) {
      if (actor.aiBurstTimer <= 0) {
        actor.aiBurstTimer = 0.85 + world.rng.next() * 0.6;
        actor.aiBurstFiring = false;
      }
    } else if (actor.aiBurstTimer <= 0) {
      actor.aiBurstTimer = 0.36 + world.rng.next() * 0.25;
      actor.aiBurstFiring = true;
    }
  }
  const canFireBurst =
    (actor.aiSpawnGrace ?? 0) <= 0 && (actor.aiBurstFiring ?? false) && (actor.aiBurstTimer ?? 0) > 0;

  const cmd: InputCommand = { ...EMPTY_CMD };

  let targetPos: Vec3 | undefined = actor.aiTargetPos;
  let enemyTarget: ActorState | undefined;
  let buildingTarget: PropState | undefined;

  if (
    actor.aiRole === 'police_chaser' ||
    actor.aiRole === 'attacker' ||
    actor.aiRole === 'defender' ||
    actor.aiRole === 'gladiator'
  ) {
    enemyTarget = findClosestEnemy(
      world,
      actor.position.x,
      actor.position.z,
      actor.team,
      actor.aiRole === 'police_chaser',
    );
    if (enemyTarget) targetPos = enemyTarget.position;
  } else if (actor.aiRole === 'rts_soldier') {
    enemyTarget = findClosestEnemyNear(
      world,
      actor.position.x,
      actor.position.z,
      actor.team,
      16,
      false,
    );
    if (!enemyTarget) {
      buildingTarget = findClosestPropNear(world, actor.position.x, actor.position.z, actor.team, 16);
    }
    if (actor.aiTargetPos && distXZ(actor.position, actor.aiTargetPos) < 1.65) {
      actor.aiTargetPos = undefined;
      actor.aiPath = undefined;
      targetPos = undefined;
    }
    if (!targetPos) {
      if (enemyTarget) targetPos = enemyTarget.position;
      else if (buildingTarget) targetPos = buildingTarget.position;
    }
  }

  // TD creeps follow explicit lane waypoints directly without overwriting via A*
  if (
    actor.aiRole !== 'td_creep' &&
    targetPos &&
    (actor.aiStateTimer <= 0 || !actor.aiPath || actor.aiPath.length === 0)
  ) {
    actor.aiStateTimer = 0.55 + world.rng.next() * 0.35;
    actor.aiPath = findPathAStar(nav, actor.position, targetPos, {
      allowClimb: actor.aiRole !== 'rts_worker' && actor.aiRole !== 'rts_soldier',
    });
  }

  let moveDirX = 0;
  let moveDirZ = 0;
  if (actor.aiPath && actor.aiPath.length > 0) {
    while (actor.aiPath.length > 1) {
      const wp = actor.aiPath[0];
      if (Math.hypot(wp.x - actor.position.x, wp.y - actor.position.z) < 0.85) {
        actor.aiPath.shift();
      } else {
        break;
      }
    }
    const wp = actor.aiPath[0];
    const dx = wp.x - actor.position.x;
    const dz = wp.y - actor.position.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.72) {
      actor.aiPath.shift();
      if (actor.aiPath.length > 0) {
        const nextWp = actor.aiPath[0];
        const ndx = nextWp.x - actor.position.x;
        const ndz = nextWp.y - actor.position.z;
        const nd = Math.hypot(ndx, ndz);
        if (nd > 0.05) {
          moveDirX = ndx / nd;
          moveDirZ = ndz / nd;
        }
      }
    } else if (d > 0.05) {
      moveDirX = dx / d;
      moveDirZ = dz / d;
    }
  }

  // Soft boids separation from nearby units & vehicles so squads never clump or jam
  let sepX = 0;
  let sepZ = 0;
  if (actor.aiRole !== 'td_creep') {
    const hash = world.hash;
    // The neighbours within a body length, and the vehicles within twice
    // that. The hash knows who is nearby, so only those are tested.
    let n = hash.query(actor.position.x, actor.position.z, 1.25);
    // The pushes are summed, so they have to be added up in the same order
    // the old scan went through the actor list.
    hash.sortResults();
    for (let i = 0; i < n; i++) {
      if (hash.resultKind[i] !== HASH_ACTOR) continue;
      const other = world.actors[hash.resultIndex[i]];
      if (other.id === actor.id || !other.alive) continue;
      const dx = actor.position.x - other.position.x;
      const dz = actor.position.z - other.position.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.01 && d < 1.25) {
        const weight = ((1.25 - d) / 1.25) * 0.85;
        sepX += (dx / d) * weight;
        sepZ += (dz / d) * weight;
      }
    }
    n = hash.query(actor.position.x, actor.position.z, 2.2);
    hash.sortResults();
    for (let i = 0; i < n; i++) {
      if (hash.resultKind[i] !== HASH_VEHICLE) continue;
      const veh = world.vehicles[hash.resultIndex[i]];
      if (veh.health <= 0) continue;
      const dx = actor.position.x - veh.position.x;
      const dz = actor.position.z - veh.position.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.01 && d < 2.2) {
        const weight = ((2.2 - d) / 2.2) * 1.15;
        sepX += (dx / d) * weight;
        sepZ += (dz / d) * weight;
      }
    }
  }

  // Stuck detection & automatic sidestep / repath recovery
  const wantsToMove = Math.hypot(moveDirX, moveDirZ) > 0.1;
  if (wantsToMove && actor.aiRole !== 'td_creep') {
    if (!actor.aiLastPos) {
      actor.aiLastPos = { ...actor.position };
      actor.aiStuckTimer = 0;
    } else {
      const moved = distXZ(actor.position, actor.aiLastPos);
      if (moved < 0.2) {
        actor.aiStuckTimer = (actor.aiStuckTimer ?? 0) + dt;
        if ((actor.aiStuckTimer ?? 0) > 0.55) {
          actor.aiSidestepDir =
            actor.aiSidestepDir === undefined
              ? (world.rng.chance(0.5) ? 1 : -1)
              : -actor.aiSidestepDir;
          actor.aiPath = targetPos
            ? findPathAStar(nav, actor.position, targetPos, {
                allowClimb: actor.aiRole !== 'rts_worker' && actor.aiRole !== 'rts_soldier',
              })
            : undefined;
          actor.aiStuckTimer = 0;
          actor.aiLastPos = { ...actor.position };
          if (actor.grounded && actor.aiRole !== 'rts_worker') {
            cmd.jumpPressed = true;
            cmd.jumpHeld = true;
          }
        }
      } else {
        actor.aiStuckTimer = 0;
        actor.aiLastPos = { ...actor.position };
      }
    }
    if ((actor.aiStuckTimer ?? 0) > 0.25) {
      const side = actor.aiSidestepDir ?? 1;
      sepX += -moveDirZ * side * 0.9;
      sepZ += moveDirX * side * 0.9;
    }
  } else {
    actor.aiStuckTimer = 0;
    actor.aiLastPos = { ...actor.position };
  }

  const combX = moveDirX + sepX;
  const combZ = moveDirZ + sepZ;
  const combLen = Math.hypot(combX, combZ);
  if (combLen > 0.08) {
    moveDirX = combX / Math.max(1, combLen);
    moveDirZ = combZ / Math.max(1, combLen);
  }

  const combatFocus = enemyTarget?.position ?? buildingTarget?.position;
  const distEnemy = combatFocus ? distXZ(actor.position, combatFocus) : Infinity;

  // Line-of-sight check so shooters navigate around walls before firing
  let hasLos = false;
  if (combatFocus && distEnemy <= 13.5) {
    const eye: Vec3 = { x: actor.position.x, y: actor.position.y + 1.35, z: actor.position.z };
    const toE = normalize3({
      x: combatFocus.x - actor.position.x,
      y: combatFocus.y - actor.position.y,
      z: combatFocus.z - actor.position.z,
    });
    const hit = raycastTiles(world, eye, toE, distEnemy);
    hasLos = !hit.hit || hit.dist >= distEnemy - 0.9;
  }

  if (actor.aiRole === 'td_creep') {
    cmd.moveX = moveDirX;
    cmd.moveZ = moveDirZ;
    cmd.sprintHeld = false;
  } else if (actor.aiRole === 'police_chaser' || actor.aiRole === 'gladiator') {
    const pace = actor.aiRole === 'police_chaser' ? 0.82 : 0.9;
    cmd.moveX = moveDirX * pace;
    cmd.moveZ = moveDirZ * pace;
    cmd.sprintHeld = distEnemy > 5.5 && distEnemy < 16;
    if (actor.aiRole === 'gladiator' && distEnemy < 3.4 && distEnemy > 1.8 && world.rng.chance(0.015)) {
      triggerActorMove(world, actor, 'roll');
    }
    if (distEnemy < 2.0 && actor.gearIds.length > 0 && (actor.aiSpawnGrace ?? 0) <= 0) {
      cmd.firePressed = true;
      cmd.fireHeld = true;
      actor.yaw = Math.atan2(
        combatFocus!.x - actor.position.x,
        combatFocus!.z - actor.position.z,
      );
    }
  } else if (
    actor.aiRole === 'attacker' ||
    actor.aiRole === 'defender' ||
    actor.aiRole === 'rts_soldier'
  ) {
    if (!hasLos || distEnemy > 11.5) {
      cmd.moveX = moveDirX;
      cmd.moveZ = moveDirZ;
      cmd.sprintHeld = distEnemy > 15;
    } else if (combatFocus) {
      actor.yaw = Math.atan2(
        combatFocus.x - actor.position.x,
        combatFocus.z - actor.position.z,
      );
      actor.pitch = -Math.atan2(
        combatFocus.y - actor.position.y,
        Math.max(0.5, distEnemy),
      );
      if (canFireBurst || actor.aiRole === 'rts_soldier') {
        cmd.fireHeld = true;
        cmd.firePressed = true;
      }
      // Subtle tactical strafe & spacing during firefights
      const strafeSign = (actor.id.charCodeAt(actor.id.length - 1) % 2 === 0 ? 1 : -1) *
        (Math.sin(world.elapsedTime * 1.4 + actor.id.length) >= 0 ? 1 : -1);
      const rightX = Math.cos(actor.yaw);
      const rightZ = -Math.sin(actor.yaw);
      if (distEnemy < 4.5) {
        cmd.moveX = -Math.sin(actor.yaw) * 0.5 + rightX * strafeSign * 0.35;
        cmd.moveZ = -Math.cos(actor.yaw) * 0.5 + rightZ * strafeSign * 0.35;
      } else if (actor.aiRole !== 'rts_soldier') {
        cmd.moveX = rightX * strafeSign * 0.42;
        cmd.moveZ = rightZ * strafeSign * 0.42;
      }
    }
  } else if (actor.aiRole === 'rts_worker' || actor.aiRole === 'patrol') {
    if (actor.aiTargetPos && distXZ(actor.position, actor.aiTargetPos) > 1.2) {
      cmd.moveX = moveDirX;
      cmd.moveZ = moveDirZ;
    }
  }

  // Jump if waypoint is above actor
  if (
    targetPos &&
    targetPos.y > actor.position.y + 0.7 &&
    actor.grounded &&
    world.rng.chance(0.06)
  ) {
    cmd.jumpPressed = true;
    cmd.jumpHeld = true;
  }

  stepCharacterController(world, actor, cmd, dt, false);
  stepActorCombat(world, actor, cmd, dt);
}

export function stepAIVehicle(
  world: WorldState,
  vehicle: VehicleState,
  waypoints: Vec3[],
  dt: number,
  nav?: NavGrid,
): void {
  if (vehicle.health <= 0 || vehicle.driverActorId) return;
  world.hash.refresh(world, undefined, vehicle);
  if (vehicle.aiFireGrace && vehicle.aiFireGrace > 0) {
    vehicle.aiFireGrace = Math.max(0, vehicle.aiFireGrace - dt);
  }
  const cmd: InputCommand = { ...EMPTY_CMD };

  // Check for stuck state on vehicles (negative aiStuckTimer = active reverse-turn recovery)
  const updateStuckRecovery = (wantsMove: boolean): boolean => {
    if ((vehicle.aiStuckTimer ?? 0) < 0) {
      vehicle.aiStuckTimer = Math.min(0, (vehicle.aiStuckTimer ?? 0) + dt);
      cmd.moveZ = 0.75; // Reverse
      cmd.moveX = vehicle.id.charCodeAt(vehicle.id.length - 1) % 2 === 0 ? 1 : -1;
      return true;
    }
    if (!wantsMove) {
      vehicle.aiStuckTimer = 0;
      vehicle.aiLastPos = { ...vehicle.position };
      return false;
    }
    if (!vehicle.aiLastPos) {
      vehicle.aiLastPos = { ...vehicle.position };
      vehicle.aiStuckTimer = 0;
    } else {
      const moved = distXZ(vehicle.position, vehicle.aiLastPos);
      if (moved < 0.28) {
        vehicle.aiStuckTimer = (vehicle.aiStuckTimer ?? 0) + dt;
        if ((vehicle.aiStuckTimer ?? 0) > 0.7) {
          vehicle.aiStuckTimer = -0.6; // Reverse and turn for 0.6s
          vehicle.aiPath = undefined;
          vehicle.aiLastPos = { ...vehicle.position };
          return true;
        }
      } else {
        vehicle.aiStuckTimer = 0;
        vehicle.aiLastPos = { ...vehicle.position };
      }
    }
    return false;
  };

  if (vehicle.aiRole === 'racer' && waypoints.length > 0) {
    const wp = waypoints[vehicle.aiWaypointIndex % waypoints.length];
    const dx = wp.x - vehicle.position.x;
    const dz = wp.z - vehicle.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 4.8) {
      vehicle.aiWaypointIndex = (vehicle.aiWaypointIndex + 1) % waypoints.length;
    }
    if (!updateStuckRecovery(true)) {
      const desiredYaw = Math.atan2(dx, dz);
      const diff = wrapAngle(desiredYaw - vehicle.yaw);
      const sharpTurn = Math.abs(diff) > 0.55;
      cmd.moveZ = sharpTurn ? -0.48 : -0.92;
      cmd.moveX = diff > 0.12 ? -1 : diff < -0.12 ? 1 : 0;
    }
  } else if (vehicle.aiRole === 'enemy_tank') {
    const playerVeh = world.vehicles.find((v) => v.driverActorId !== null);
    if (playerVeh) {
      const dist = distXZ(vehicle.position, playerVeh.position);
      let steerTarget = playerVeh.position;
      if (nav && dist > 10) {
        vehicle.aiStateTimer = (vehicle.aiStateTimer ?? 0) - dt;
        if (vehicle.aiStateTimer <= 0 || !vehicle.aiPath || vehicle.aiPath.length === 0) {
          vehicle.aiStateTimer = 0.7;
          vehicle.aiPath = findPathAStar(nav, vehicle.position, playerVeh.position, {
            allowClimb: false,
            wideVehicle: true,
          });
        }
        if (vehicle.aiPath.length > 0) {
          const wp = vehicle.aiPath[0];
          if (Math.hypot(wp.x - vehicle.position.x, wp.y - vehicle.position.z) < 2.2) {
            vehicle.aiPath.shift();
          }
          if (vehicle.aiPath.length > 0) {
            steerTarget = { x: vehicle.aiPath[0].x, y: 0, z: vehicle.aiPath[0].y };
          }
        }
      }
      const dx = steerTarget.x - vehicle.position.x;
      const dz = steerTarget.z - vehicle.position.z;
      const desiredMoveYaw = Math.atan2(dx, dz);
      const diff = wrapAngle(desiredMoveYaw - vehicle.yaw);

      if (!updateStuckRecovery(dist > 10)) {
        cmd.moveZ = dist > 10 ? -0.75 : dist < 6 ? 0.45 : 0;
        cmd.moveX = diff > 0.15 ? -0.85 : diff < -0.15 ? 0.85 : 0;
      }

      cmd.cameraYaw = Math.atan2(
        playerVeh.position.x - vehicle.position.x,
        playerVeh.position.z - vehicle.position.z,
      );
      if (dist < 24 && (vehicle.aiFireGrace ?? 0) <= 0) {
        cmd.firePressed = true;
        cmd.fireHeld = true;
      }
    }
  } else if (vehicle.aiRole === 'rts_tank') {
    // Seek nearest hostile vehicle, infantry, or RTS building
    let targetPos: Vec3 | null = null;
    let bestD = 20;
    let bestSq = 20 * 20;
    const hash = world.hash;
    const vx = vehicle.position.x;
    const vz = vehicle.position.z;
    // The vehicles, then the infantry, then the buildings. The hash knows
    // what is nearby, so only those are measured.
    let n = hash.query(vx, vz, 20);
    let bestIndex = -1;
    for (let i = 0; i < n; i++) {
      if (hash.resultKind[i] !== HASH_VEHICLE) continue;
      const index = hash.resultIndex[i];
      const v = world.vehicles[index];
      if (v.health <= 0 || v.team === vehicle.team) continue;
      const dx = v.position.x - vx;
      const dz = v.position.z - vz;
      const dSq = dx * dx + dz * dz;
      // The scan this replaces kept the first vehicle with the smallest
      // distance, so the lowest index wins a tie.
      if (dSq < bestSq || (dSq === bestSq && index < bestIndex)) {
        bestSq = dSq;
        bestIndex = index;
        targetPos = v.position;
      }
    }
    if (!targetPos) {
      n = hash.query(vx, vz, 20);
      bestIndex = -1;
      for (let i = 0; i < n; i++) {
        if (hash.resultKind[i] !== HASH_ACTOR) continue;
        const index = hash.resultIndex[i];
        const a = world.actors[index];
        if (!a.alive || a.team === vehicle.team) continue;
        const dx = a.position.x - vx;
        const dz = a.position.z - vz;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestSq || (dSq === bestSq && index < bestIndex)) {
          bestSq = dSq;
          bestIndex = index;
          targetPos = a.position;
        }
      }
    }
    if (!targetPos) {
      n = hash.query(vx, vz, 20);
      bestIndex = -1;
      for (let i = 0; i < n; i++) {
        if (hash.resultKind[i] !== HASH_PROP) continue;
        const index = hash.resultIndex[i];
        const b = world.props[index];
        if (!b.active || !b.maxHealth || !b.team || b.team === vehicle.team) continue;
        const dx = b.position.x - vx;
        const dz = b.position.z - vz;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestSq || (dSq === bestSq && index < bestIndex)) {
          bestSq = dSq;
          bestIndex = index;
          targetPos = b.position;
        }
      }
    }
    bestD = Math.sqrt(bestSq);

    if (vehicle.aiTargetPos && distXZ(vehicle.position, vehicle.aiTargetPos) < 2.6) {
      vehicle.aiTargetPos = undefined;
      vehicle.aiPath = undefined;
    }

    const moveDest = targetPos && bestD > 11.5 ? targetPos : vehicle.aiTargetPos;
    const distToDest = moveDest ? distXZ(vehicle.position, moveDest) : 0;
    const wantsMove = Boolean(moveDest && distToDest > 2.4);

    if (!updateStuckRecovery(wantsMove) && wantsMove && moveDest) {
      let steerTarget = moveDest;
      if (nav) {
        vehicle.aiStateTimer = (vehicle.aiStateTimer ?? 0) - dt;
        if (vehicle.aiStateTimer <= 0 || !vehicle.aiPath || vehicle.aiPath.length === 0) {
          vehicle.aiStateTimer = 0.75 + world.rng.next() * 0.3;
          vehicle.aiPath = findPathAStar(nav, vehicle.position, moveDest, {
            allowClimb: false,
            wideVehicle: true,
          });
        }
        while (vehicle.aiPath && vehicle.aiPath.length > 0) {
          const wp = vehicle.aiPath[0];
          if (Math.hypot(wp.x - vehicle.position.x, wp.y - vehicle.position.z) < 2.1) {
            vehicle.aiPath.shift();
          } else {
            break;
          }
        }
        if (vehicle.aiPath && vehicle.aiPath.length > 0) {
          steerTarget = { x: vehicle.aiPath[0].x, y: 0, z: vehicle.aiPath[0].y };
        }
      }

      // Add subtle tank-to-tank separation
      let sepX = 0;
      let sepZ = 0;
      for (const other of world.vehicles) {
        if (other.id === vehicle.id || other.health <= 0) continue;
        const dx = vehicle.position.x - other.position.x;
        const dz = vehicle.position.z - other.position.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.01 && d < 3.4) {
          sepX += (dx / d) * 1.6;
          sepZ += (dz / d) * 1.6;
        }
      }

      const dx = steerTarget.x - vehicle.position.x + sepX;
      const dz = steerTarget.z - vehicle.position.z + sepZ;
      const desiredYaw = Math.atan2(dx, dz);
      const diff = wrapAngle(desiredYaw - vehicle.yaw);
      cmd.moveZ = Math.abs(diff) > 0.9 ? -0.35 : -0.88;
      cmd.moveX = diff > 0.14 ? -0.95 : diff < -0.14 ? 0.95 : 0;
    }

    if (targetPos && bestD <= 17.5) {
      cmd.cameraYaw = Math.atan2(targetPos.x - vehicle.position.x, targetPos.z - vehicle.position.z);
      cmd.firePressed = true;
      cmd.fireHeld = true;
    } else {
      cmd.cameraYaw = vehicle.yaw;
    }
  }

  stepVehicle(world, vehicle, cmd, dt);
}
