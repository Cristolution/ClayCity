import type { ActorState, MoveDefinition } from '../core/types.ts';
import type { WorldState } from '../core/world.ts';

/**
 * Triggers a data-driven character move (front_flip, back_flip, slide, roll, dive, parkour_vault, melee_swing, emote_wave).
 */
export function triggerActorMove(
  world: WorldState,
  actor: ActorState,
  moveId: string,
): boolean {
  if (!actor.alive || actor.vehicleId) return false;
  const cd = actor.moveCooldowns[moveId] ?? 0;
  if (cd > 0) return false;

  const move: MoveDefinition | undefined = world.registry.getMove(moveId);
  if (!move) return false;
  const canCancelDoubleJump = move.kind === 'air_dash' && actor.activeMoveId === 'double_jump';
  if (actor.activeMoveTimer > 0.08 && !canCancelDoubleJump) return false;

  actor.activeMoveId = move.id;
  actor.activeMoveTimer = move.duration;
  actor.moveCooldowns[moveId] = move.cooldown;

  const sinY = Math.sin(actor.yaw);
  const cosY = Math.cos(actor.yaw);

  if (move.forwardImpulse !== 0) {
    actor.velocity.x = sinY * move.forwardImpulse;
    actor.velocity.z = cosY * move.forwardImpulse;
  }
  const canAirLift = move.kind === 'double_jump' || move.kind === 'air_dash';
  if (move.upImpulse > 0 && (canAirLift || actor.grounded || actor.coyoteTimer > 0)) {
    actor.velocity.y = move.upImpulse;
    actor.grounded = false;
    actor.coyoteTimer = 0;
  }

  world.events.emit('actor:move', { actorId: actor.id, moveId: move.id });
  return true;
}

export function updateActorMoveTimers(actor: ActorState, dt: number): void {
  if (actor.activeMoveTimer > 0) {
    actor.activeMoveTimer = Math.max(0, actor.activeMoveTimer - dt);
    if (actor.activeMoveTimer === 0) {
      actor.activeMoveId = null;
    }
  }
  for (const k of Object.keys(actor.moveCooldowns)) {
    if (actor.moveCooldowns[k] > 0) {
      actor.moveCooldowns[k] = Math.max(0, actor.moveCooldowns[k] - dt);
    }
  }
}
