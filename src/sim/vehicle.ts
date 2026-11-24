import { clamp, wrapAngle } from '../core/math.ts';
import type { InputCommand, VehicleState } from '../core/types.ts';
import type { WorldState } from '../core/world.ts';
import { getSupportYAt, moveAndCollideXZ, resolvePropCollisionsXZ } from './physics.ts';

export function stepVehicle(
  world: WorldState,
  vehicle: VehicleState,
  cmd: InputCommand,
  dt: number,
): void {
  const def = world.registry.getVehicle(vehicle.vehicleDefId);
  if (!def || vehicle.health <= 0) return;

  if (vehicle.fireCooldown > 0) {
    vehicle.fireCooldown = Math.max(0, vehicle.fireCooldown - dt);
  }

  // Throttle & Brake (-cmd.moveZ is forward W)
  const throttle = -cmd.moveZ;
  const steerInput = -cmd.moveX;

  vehicle.boosting = cmd.sprintHeld && vehicle.boostFuel > 1 && Math.abs(throttle) > 0.1;
  if (vehicle.boosting) {
    vehicle.boostFuel = Math.max(0, vehicle.boostFuel - 28 * dt);
  } else {
    vehicle.boostFuel = Math.min(100, vehicle.boostFuel + 12 * dt);
  }

  const maxSpd = def.maxSpeed * (vehicle.boosting ? def.boostMultiplier : 1);
  if (Math.abs(throttle) > 0.05) {
    vehicle.speed += throttle * def.acceleration * (vehicle.boosting ? 1.45 : 1) * dt;
  } else {
    vehicle.speed *= Math.exp(-3.2 * dt);
  }
  vehicle.speed = clamp(vehicle.speed, -maxSpd * 0.45, maxSpd);

  // Steering: A (moveX=-1) turns left (+yaw), D (moveX=+1) turns right (-yaw)
  const steerFactor = def.kind === 'tank' ? 1 : clamp(Math.abs(vehicle.speed) / 3.5, 0.35, 1);
  const reverseSign = vehicle.speed < -0.5 ? -1 : 1;
  vehicle.yaw = wrapAngle(vehicle.yaw + steerInput * def.turnSpeed * steerFactor * reverseSign * dt);
  vehicle.steering = steerInput;

  // Turret aims toward camera yaw or pointer ray if tank
  if (def.hasTurret) {
    if (cmd.worldRayOrigin && cmd.worldRayDir && cmd.worldRayDir.y < -0.1) {
      // Aim tank turret toward ground cursor intersection in overview/isometric!
      const tGround = (vehicle.position.y + 1.0 - cmd.worldRayOrigin.y) / cmd.worldRayDir.y;
      if (tGround > 0 && tGround < 140) {
        const hitX = cmd.worldRayOrigin.x + cmd.worldRayDir.x * tGround;
        const hitZ = cmd.worldRayOrigin.z + cmd.worldRayDir.z * tGround;
        vehicle.turretYaw = Math.atan2(hitX - vehicle.position.x, hitZ - vehicle.position.z);
      } else {
        vehicle.turretYaw = cmd.cameraYaw;
      }
    } else {
      vehicle.turretYaw = cmd.cameraYaw;
    }
    if ((cmd.fireHeld || cmd.firePressed) && vehicle.fireCooldown <= 0) {
      const isEnemyTank = vehicle.aiRole === 'enemy_tank';
      const isRtsTank = vehicle.aiRole === 'rts_tank';
      vehicle.fireCooldown = isEnemyTank ? 1.85 : isRtsTank ? 1.35 : 0.72;
      const shellDamage = isEnemyTank ? 36 : isRtsTank ? 65 : 90;
      const sinT = Math.sin(vehicle.turretYaw);
      const cosT = Math.cos(vehicle.turretYaw);
      world.projectiles.push({
        id: world.genId('shell'),
        ownerId: vehicle.id,
        team: vehicle.team,
        position: {
          x: vehicle.position.x + sinT * 1.9,
          y: vehicle.position.y + 1.15,
          z: vehicle.position.z + cosT * 1.9,
        },
        velocity: { x: sinT * 24, y: 0, z: cosT * 24 },
        damage: shellDamage,
        ttl: 3.2,
        bouncesLeft: isRtsTank ? 0 : 1,
        splashRadius: 1.8,
      });
      world.events.emit('combat:fire', {
        actorId: vehicle.id,
        gearId: 'tank_cannon',
        origin: { ...vehicle.position },
      });
    }
  }

  const fwdX = Math.sin(vehicle.yaw);
  const fwdZ = Math.cos(vehicle.yaw);

  // Arcade drift blend between existing velocity and heading
  const targetVx = fwdX * vehicle.speed;
  const targetVz = fwdZ * vehicle.speed;
  const grip = clamp(def.driftGrip * 10 * dt, 0, 1);
  vehicle.velocity.x += (targetVx - vehicle.velocity.x) * grip;
  vehicle.velocity.z += (targetVz - vehicle.velocity.z) * grip;

  const radius = Math.max(def.dimensions.x, def.dimensions.z) * 0.36;
  const prevX = vehicle.position.x;
  const prevZ = vehicle.position.z;
  moveAndCollideXZ(
    world,
    vehicle.position,
    vehicle.velocity.x * dt,
    vehicle.velocity.z * dt,
    radius,
    def.dimensions.y,
    0.45,
  );
  resolvePropCollisionsXZ(world, vehicle.position, radius);

  // If collided hard with a wall, bleed speed
  const moved = Math.hypot(vehicle.position.x - prevX, vehicle.position.z - prevZ);
  const expected = Math.hypot(vehicle.velocity.x * dt, vehicle.velocity.z * dt);
  if (expected > 0.05 && moved < expected * 0.4) {
    vehicle.speed *= 0.45;
  }

  vehicle.position.y = getSupportYAt(world, vehicle.position.x, vehicle.position.z, vehicle.position.y + 0.5);

  // Sync driver actor position
  if (vehicle.driverActorId) {
    const driver = world.actors.find((a) => a.id === vehicle.driverActorId);
    if (driver) {
      driver.position = { ...vehicle.position };
      driver.yaw = vehicle.yaw;
    }
  }
}
