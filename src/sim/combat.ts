import { clamp, dist3, normalize3 } from '../core/math.ts';
import { tileKey } from '../core/serialization.ts';
import type { ActorState, GearDefinition, InputCommand, TeamId, Vec3 } from '../core/types.ts';
import { HASH_ACTOR, HASH_VEHICLE, type WorldState } from '../core/world.ts';
import { triggerActorMove } from './moves.ts';
import { raycastTiles } from './physics.ts';

interface RayEntityHit {
  dist: number;
  point: Vec3;
  actor: ActorState | null;
  isHeadshot: boolean;
  vehicle: WorldState['vehicles'][number] | null;
  prop: WorldState['props'][number] | null;
}

/**
 * The actor that fired a projectile.
 *
 * The projectile only stores its owner's id, so every hit had to go looking
 * for the owner in the world's actor list. The owner is resolved once, when
 * the projectile is created, and kept here.
 */
const PROJECTILE_OWNERS = new WeakMap<WorldState['projectiles'][number], ActorState>();

/**
 * Computes closest point on a vertical line segment (x, [yMin..yMax], z) to a ray (origin, dir).
 * Returns projection distance along the ray, closest point on ray, and the squared radial distance
 * to the capsule axis.
 *
 * The radial distance is squared because the only thing the caller does with
 * it is compare it against a radius, and `Math.hypot` is expensive enough to
 * show up when every actor in the world is tested.
 */
function rayVerticalSegmentDist(
  origin: Vec3,
  dir: Vec3,
  segX: number,
  segYMin: number,
  segYMax: number,
  segZ: number,
  maxDist: number,
): { rayT: number; hitY: number; radialDistSq: number; point: Vec3 } | null {
  // Find best ray t using horizontal projection onto XZ, then clamp height to [segYMin, segYMax]
  const toX = segX - origin.x;
  const toZ = segZ - origin.z;
  const xzLenSq = dir.x * dir.x + dir.z * dir.z;
  let tApprox: number;
  if (xzLenSq > 1e-5) {
    tApprox = (toX * dir.x + toZ * dir.z) / xzLenSq;
  } else {
    tApprox = (segYMin + segYMax) * 0.5 - origin.y;
  }
  if (tApprox < 0 || tApprox > maxDist) return null;

  const rayPt: Vec3 = {
    x: origin.x + dir.x * tApprox,
    y: origin.y + dir.y * tApprox,
    z: origin.z + dir.z * tApprox,
  };
  const clampedY = clamp(rayPt.y, segYMin, segYMax);
  const dx = rayPt.x - segX;
  const dy = rayPt.y - clampedY;
  const dz = rayPt.z - segZ;
  const radialDistSq = dx * dx + dy * dy + dz * dz;
  return { rayT: tApprox, hitY: clampedY, radialDistSq, point: rayPt };
}

function raycastEnemyEntities(
  world: WorldState,
  shooter: ActorState,
  origin: Vec3,
  dir: Vec3,
  maxDist: number,
  actorRadius = 0.50,
): RayEntityHit | null {
  let bestDist = maxDist;
  let bestHit: RayEntityHit | null = null;

  // The actors the ray could reach. The hash answers with everything near
  // the ray's path, which is a handful of actors rather than the whole
  // world.
  const hash = world.hash;
  const n = hash.queryRay(origin.x, origin.z, dir.x, dir.z, maxDist, actorRadius);
  // The index of the actor that won the ray, so a tie goes to the same one
  // the old scan would have picked.
  let bestIndex = -1;

  for (let i = 0; i < n; i++) {
    if (hash.resultKind[i] !== HASH_ACTOR) continue;
    const index = hash.resultIndex[i];
    const target = world.actors[index];
    if (!target.alive || target.id === shooter.id) continue;
    if (target.team !== 'neutral' && target.team === shooter.team) continue;

    const topY = target.crouching ? target.position.y + 1.25 : target.position.y + 1.82;
    const hit = rayVerticalSegmentDist(
      origin,
      dir,
      target.position.x,
      target.position.y + 0.12,
      topY,
      target.position.z,
      bestDist,
    );
    if (hit && hit.radialDistSq <= actorRadius * actorRadius) {
      // A hit at the same distance replaces the one already found, which is
      // what the old scan did when it kept going over the actor list.
      if (hit.rayT < bestDist || (hit.rayT === bestDist && index > bestIndex)) {
        bestDist = hit.rayT;
        bestIndex = index;
        const headThreshold = target.crouching ? target.position.y + 0.92 : target.position.y + 1.38;
        bestHit = {
          dist: hit.rayT,
          point: hit.point,
          actor: target,
          isHeadshot: hit.hitY >= headThreshold,
          vehicle: null,
          prop: null,
        };
      }
    }
  }

  for (const veh of world.vehicles) {
    if (veh.health <= 0 || (veh.team !== 'neutral' && veh.team === shooter.team)) continue;
    const center: Vec3 = { x: veh.position.x, y: veh.position.y + 0.72, z: veh.position.z };
    const toV = { x: center.x - origin.x, y: center.y - origin.y, z: center.z - origin.z };
    const proj = toV.x * dir.x + toV.y * dir.y + toV.z * dir.z;
    if (proj < 0 || proj > bestDist) continue;
    const closest: Vec3 = {
      x: origin.x + dir.x * proj,
      y: origin.y + dir.y * proj,
      z: origin.z + dir.z * proj,
    };
    if (dist3(closest, center) <= 1.38) {
      bestDist = proj;
      bestHit = {
        dist: proj,
        point: closest,
        actor: null,
        isHeadshot: false,
        vehicle: veh,
        prop: null,
      };
    }
  }

  for (const pr of world.props) {
    if (!pr.active || !pr.maxHealth || !pr.team || pr.team === shooter.team) continue;
    const center: Vec3 = { x: pr.position.x, y: pr.position.y + 1.1, z: pr.position.z };
    const toP = { x: center.x - origin.x, y: center.y - origin.y, z: center.z - origin.z };
    const proj = toP.x * dir.x + toP.y * dir.y + toP.z * dir.z;
    if (proj < 0 || proj > bestDist) continue;
    const closest: Vec3 = {
      x: origin.x + dir.x * proj,
      y: origin.y + dir.y * proj,
      z: origin.z + dir.z * proj,
    };
    if (dist3(closest, center) <= 1.95) {
      bestDist = proj;
      bestHit = {
        dist: proj,
        point: closest,
        actor: null,
        isHeadshot: false,
        vehicle: null,
        prop: pr,
      };
    }
  }

  return bestHit;
}

export function stepActorCombat(
  world: WorldState,
  actor: ActorState,
  cmd: InputCommand,
  dt: number,
): void {
  if (!actor.alive || actor.vehicleId) return;

  // Bring the spatial hash up to date before anything looks through it.
  world.hash.refresh(world);

  if (actor.isPlayer) {
    if (world.hud.hitmarkerTimer && world.hud.hitmarkerTimer > 0) {
      world.hud.hitmarkerTimer = Math.max(0, world.hud.hitmarkerTimer - dt);
    }
    if (world.hud.damageIndicatorTimer && world.hud.damageIndicatorTimer > 0) {
      world.hud.damageIndicatorTimer = Math.max(0, world.hud.damageIndicatorTimer - dt);
    }
    if (world.hud.killFeedTimer && world.hud.killFeedTimer > 0) {
      world.hud.killFeedTimer = Math.max(0, world.hud.killFeedTimer - dt);
      if (world.hud.killFeedTimer === 0) world.hud.killFeedText = null;
    }

    const wantAds = cmd.aimHeld && actor.reloadingTimer <= 0 ? 1 : 0;
    const adsAlpha = clamp(14 * dt, 0, 1);
    actor.adsBlend = (actor.adsBlend ?? 0) + (wantAds - (actor.adsBlend ?? 0)) * adsAlpha;
    const recDecay = Math.exp(-12 * dt);
    actor.recoilPitch = (actor.recoilPitch ?? 0) * recDecay;
    actor.recoilYaw = (actor.recoilYaw ?? 0) * recDecay;
  }

  if (actor.fireCooldown > 0) actor.fireCooldown = Math.max(0, actor.fireCooldown - dt);

  // Weapon switching via number keys (1..4) or gamepad RB (9)
  const requestedSlot = cmd.weaponSlot ?? 0;
  if (actor.gearIds.length > 1 && requestedSlot > 0) {
    const nextIdx =
      requestedSlot === 9
        ? (actor.activeGearIndex + 1) % actor.gearIds.length
        : requestedSlot <= actor.gearIds.length
          ? requestedSlot - 1
          : actor.activeGearIndex;
    if (nextIdx !== actor.activeGearIndex) {
      actor.activeGearIndex = nextIdx;
      const nextGear = getActiveGear(world, actor);
      actor.ammoInMag = nextGear?.magSize ?? 0;
      actor.reloadingTimer = 0;
      world.events.emit('combat:weapon_switch', {
        actorId: actor.id,
        gearId: nextGear?.id ?? null,
      });
    }
  }

  const gear = getActiveGear(world, actor);
  if (!gear) return;

  // Update dynamic crosshair spread indicator for player HUD
  if (actor.isPlayer) {
    const hSpeed = Math.hypot(actor.velocity.x, actor.velocity.z);
    const ads = actor.adsBlend ?? 0;
    const airBonus = actor.grounded ? 0 : 0.025;
    const moveBonus = Math.min(0.03, hSpeed * 0.003);
    const recoilBonus = Math.abs(actor.recoilPitch ?? 0) * 0.45;
    world.hud.crosshairSpread =
      gear.spread * (1 - 0.65 * ads) + moveBonus + airBonus + recoilBonus;
  }

  if (actor.reloadingTimer > 0) {
    actor.reloadingTimer = Math.max(0, actor.reloadingTimer - dt);
    if (actor.reloadingTimer === 0) {
      actor.ammoInMag = gear.magSize;
    }
    return;
  }

  if (cmd.reloadPressed && actor.ammoInMag < gear.magSize && gear.reloadTime > 0) {
    actor.reloadingTimer = gear.reloadTime;
    world.events.emit('combat:reload', { actorId: actor.id, gearId: gear.id });
    return;
  }

  const wantsFire = gear.behaviour === 'hitscan' ? cmd.fireHeld : cmd.firePressed;
  if (!wantsFire || actor.fireCooldown > 0) return;

  if (gear.behaviour === 'melee') {
    actor.fireCooldown = !actor.isPlayer ? Math.max(1.1, 1 / gear.fireRate) : 1 / gear.fireRate;
    triggerActorMove(world, actor, 'melee_swing');
    performMeleeStrike(world, actor, gear);
    return;
  }

  if (actor.ammoInMag <= 0) {
    if (gear.reloadTime > 0) {
      actor.reloadingTimer = gear.reloadTime;
      world.events.emit('combat:reload', { actorId: actor.id, gearId: gear.id });
    }
    return;
  }

  actor.ammoInMag--;
  actor.fireCooldown = 1 / gear.fireRate;

  const muzzlePos: Vec3 = {
    x: actor.position.x + Math.sin(actor.yaw) * 0.45,
    y: actor.position.y + (actor.crouching ? 1.02 : 1.35),
    z: actor.position.z + Math.cos(actor.yaw) * 0.45,
  };

  let aimDir: Vec3;
  if (cmd.worldRayOrigin && cmd.worldRayDir && actor.isPlayer) {
    const isElevated = cmd.worldRayOrigin.y > actor.position.y + 3.8 && cmd.worldRayDir.y < -0.22;
    if (isElevated) {
      // Check if cursor ray directly intersects an enemy entity first; otherwise use chest plane
      const directHit = raycastEnemyEntities(world, actor, cmd.worldRayOrigin, cmd.worldRayDir, 90, 0.72);
      if (directHit) {
        aimDir = normalize3({
          x: directHit.point.x - muzzlePos.x,
          y: directHit.point.y - muzzlePos.y,
          z: directHit.point.z - muzzlePos.z,
        });
      } else {
        const tPlane = (muzzlePos.y - cmd.worldRayOrigin.y) / cmd.worldRayDir.y;
        const targetX = cmd.worldRayOrigin.x + cmd.worldRayDir.x * Math.max(1, tPlane);
        const targetZ = cmd.worldRayOrigin.z + cmd.worldRayDir.z * Math.max(1, tPlane);
        aimDir = normalize3({ x: targetX - muzzlePos.x, y: 0, z: targetZ - muzzlePos.z });
      }
    } else {
      // Third/first person: converge from muzzle directly onto exact world hit under crosshair
      const camTileHit = raycastTiles(world, cmd.worldRayOrigin, cmd.worldRayDir, Math.max(80, gear.range));
      const tileDist = camTileHit.hit ? camTileHit.dist : Math.max(80, gear.range);
      const camEntHit = raycastEnemyEntities(world, actor, cmd.worldRayOrigin, cmd.worldRayDir, tileDist, 0.54);
      const aimDist = camEntHit ? camEntHit.dist : camTileHit.hit ? Math.max(1.8, camTileHit.dist) : 75;
      const aimPt: Vec3 = camEntHit
        ? camEntHit.point
        : {
            x: cmd.worldRayOrigin.x + cmd.worldRayDir.x * aimDist,
            y: cmd.worldRayOrigin.y + cmd.worldRayDir.y * aimDist,
            z: cmd.worldRayOrigin.z + cmd.worldRayDir.z * aimDist,
          };
      aimDir = normalize3({
        x: aimPt.x - muzzlePos.x,
        y: aimPt.y - muzzlePos.y,
        z: aimPt.z - muzzlePos.z,
      });

      // Gentle magnetic aim assist cone when ADSing and no direct entity hit
      if (!camEntHit && (actor.adsBlend ?? 0) > 0.25) {
        let bestDot = 0.996; // ~5 deg cone
        let assistDir: Vec3 | null = null;
        for (const target of world.actors) {
          if (!target.alive || target.id === actor.id) continue;
          if (target.team !== 'neutral' && target.team === actor.team) continue;
          const chest: Vec3 = { x: target.position.x, y: target.position.y + 1.15, z: target.position.z };
          const d = dist3(muzzlePos, chest);
          if (d > gear.range) continue;
          const candDir = normalize3({
            x: chest.x - muzzlePos.x,
            y: chest.y - muzzlePos.y,
            z: chest.z - muzzlePos.z,
          });
          const dot = candDir.x * aimDir.x + candDir.y * aimDir.y + candDir.z * aimDir.z;
          if (dot > bestDot) {
            const los = raycastTiles(world, muzzlePos, candDir, d);
            if (!los.hit || los.dist >= d - 0.3) {
              bestDot = dot;
              assistDir = candDir;
            }
          }
        }
        if (assistDir) aimDir = assistDir;
      }
    }
    actor.yaw = Math.atan2(aimDir.x, aimDir.z);
    actor.pitch = clamp(-Math.asin(clamp(aimDir.y, -0.95, 0.95)), -0.85, 0.85);
  } else {
    const cosP = Math.cos(actor.pitch);
    aimDir = normalize3({
      x: Math.sin(actor.yaw) * cosP,
      y: -Math.sin(actor.pitch),
      z: Math.cos(actor.yaw) * cosP,
    });
  }

  if (gear.behaviour === 'thrown_bomb') {
    const bomb: WorldState['projectiles'][number] = {
      id: world.genId('proj'),
      ownerId: actor.id,
      team: actor.team,
      position: muzzlePos,
      velocity: {
        x: aimDir.x * gear.projectileSpeed,
        y: aimDir.y * gear.projectileSpeed + 5.5,
        z: aimDir.z * gear.projectileSpeed,
      },
      damage: gear.damage,
      ttl: 1.8,
      bouncesLeft: 1,
      splashRadius: gear.splashRadius ?? 4.2,
      isBomb: true,
    };
    world.projectiles.push(bomb);
    PROJECTILE_OWNERS.set(bomb, actor);
    world.events.emit('combat:fire', {
      actorId: actor.id,
      gearId: gear.id,
      origin: muzzlePos,
      recoilPitch: 0.015,
      recoilYaw: 0,
    });
    return;
  }

  // Spread scales smoothly with ADS, movement, crouching, and active recoil
  const ads = actor.isPlayer ? (actor.adsBlend ?? 0) : 0;
  const hSpeed = Math.hypot(actor.velocity.x, actor.velocity.z);
  const moveBloom = actor.isPlayer
    ? Math.min(0.024, hSpeed * 0.0024) + (actor.grounded ? 0 : 0.018)
    : 0;
  const crouchMult = actor.crouching ? 0.78 : 1.0;
  const aiSpreadExtra = actor.isPlayer ? 0 : 0.085;
  const effectiveSpread =
    (gear.spread * (1 - 0.65 * ads) + moveBloom) * crouchMult + aiSpreadExtra;

  let anyHitActor = false;
  let anyCrit = false;
  let anyKill = false;
  let anyHitVehicleOrProp = false;

  for (let p = 0; p < gear.pellets; p++) {
    const spreadX = (world.rng.next() - 0.5) * 2 * effectiveSpread;
    const spreadY = (world.rng.next() - 0.5) * 2 * effectiveSpread;
    const spreadZ = (world.rng.next() - 0.5) * 2 * effectiveSpread;
    const dir = normalize3({
      x: aimDir.x + spreadX,
      y: aimDir.y + spreadY,
      z: aimDir.z + spreadZ,
    });

    const tileHit = raycastTiles(world, muzzlePos, dir, gear.range);
    const maxTileDist = tileHit.hit ? tileHit.dist : gear.range;
    const entHit = raycastEnemyEntities(world, actor, muzzlePos, dir, maxTileDist, 0.50);
    const maxDist = entHit ? entHit.dist : maxTileDist;

    const endPoint: Vec3 = entHit
      ? entHit.point
      : {
          x: muzzlePos.x + dir.x * maxDist,
          y: muzzlePos.y + dir.y * maxDist,
          z: muzzlePos.z + dir.z * maxDist,
        };

    const isCrit = Boolean(actor.isPlayer && entHit?.actor && entHit.isHeadshot);
    const hitKind = entHit?.actor
      ? 'actor'
      : entHit?.vehicle
        ? 'vehicle'
        : entHit?.prop
          ? 'building'
          : tileHit.hit
            ? 'tile'
            : 'none';

    world.events.emit('combat:tracer', {
      from: muzzlePos,
      to: endPoint,
      gearId: gear.id,
      actorId: actor.id,
      hitActorId: entHit?.actor?.id,
      hitCrit: isCrit,
      hitKind,
    });

    if (entHit?.actor) {
      anyHitActor = true;
      if (isCrit) anyCrit = true;
      const baseDmg = isCrit ? Math.round(gear.damage * 1.6) : gear.damage;
      const dmg =
        !actor.isPlayer && entHit.actor.isPlayer
          ? Math.max(4, Math.round(gear.damage * 0.52))
          : baseDmg;
      const wasAlive = entHit.actor.alive;
      applyDamage(world, entHit.actor, dmg, actor.id, actor.team, actor);
      if (wasAlive && !entHit.actor.alive) anyKill = true;
    } else if (entHit?.vehicle) {
      anyHitVehicleOrProp = true;
      entHit.vehicle.health = Math.max(
        0,
        entHit.vehicle.health - Math.round(gear.damage * 0.55),
      );
      world.events.emit('vehicle:damaged', {
        vehicleId: entHit.vehicle.id,
        ownerId: actor.id,
        amount: gear.damage,
      });
    } else if (entHit?.prop) {
      anyHitVehicleOrProp = true;
      entHit.prop.value = Math.max(0, entHit.prop.value - Math.round(gear.damage * 0.8));
      if (entHit.prop.value <= 0) {
        entHit.prop.active = false;
        world.events.emit('combat:explosion', {
          position: { ...entHit.prop.position },
          radius: 3.5,
        });
      }
    }
  }

  if (actor.isPlayer) {
    if (anyHitActor || anyHitVehicleOrProp) {
      world.hud.hitmarkerTimer = 0.17;
      world.hud.hitmarkerCrit = anyCrit || anyKill;
      world.events.emit('combat:hitmarker', { crit: anyCrit || anyKill, kill: anyKill });
    }
    if (anyKill) {
      world.hud.killFeedText = anyCrit ? 'HEADSHOT ELIMINATION' : 'ELIMINATED TARGET';
      world.hud.killFeedTimer = 1.9;
    }

    const recoilAmt =
      gear.id === 'sniper'
        ? 0.055
        : gear.id === 'shotgun'
          ? 0.045
          : gear.id === 'ak_rifle'
            ? 0.017
            : 0.014;
    const yawKick = (world.rng.next() - 0.5) * recoilAmt * 0.55;
    const pitchKick = recoilAmt * (1 - 0.35 * ads);
    actor.recoilPitch = clamp((actor.recoilPitch ?? 0) + pitchKick, 0, 0.22);
    actor.recoilYaw = clamp((actor.recoilYaw ?? 0) + yawKick, -0.1, 0.1);

    world.events.emit('combat:fire', {
      actorId: actor.id,
      gearId: gear.id,
      origin: muzzlePos,
      recoilPitch: pitchKick,
      recoilYaw: yawKick,
    });
  } else {
    world.events.emit('combat:fire', { actorId: actor.id, gearId: gear.id, origin: muzzlePos });
  }
}

function performMeleeStrike(world: WorldState, actor: ActorState, gear: GearDefinition): void {
  const fwdX = Math.sin(actor.yaw);
  const fwdZ = Math.cos(actor.yaw);
  let hitAny = false;
  let killedAny = false;
  const hash = world.hash;
  const n = hash.query(actor.position.x, actor.position.z, gear.range);
  for (let i = 0; i < n; i++) {
    if (hash.resultKind[i] !== HASH_ACTOR) continue;
    const target = world.actors[hash.resultIndex[i]];
    if (!target.alive || target.id === actor.id) continue;
    if (target.team !== 'neutral' && target.team === actor.team) continue;
    const dx = target.position.x - actor.position.x;
    const dz = target.position.z - actor.position.z;
    const d = Math.hypot(dx, dz);
    if (d <= gear.range && Math.abs(target.position.y - actor.position.y) <= 1.6) {
      const dot = d > 0.01 ? (dx * fwdX + dz * fwdZ) / d : 1;
      if (dot > 0.15) {
        const dmg = !actor.isPlayer && target.isPlayer ? Math.round(gear.damage * 0.45) : gear.damage;
        const wasAlive = target.alive;
        applyDamage(world, target, dmg, actor.id, actor.team, actor);
        if (wasAlive && !target.alive) killedAny = true;
        hitAny = true;
        target.velocity.x += fwdX * 4.5;
        target.velocity.z += fwdZ * 4.5;
      }
    }
  }
  if (actor.isPlayer && hitAny) {
    world.hud.hitmarkerTimer = 0.17;
    world.hud.hitmarkerCrit = killedAny;
    world.events.emit('combat:hitmarker', { crit: killedAny, kill: killedAny });
  }
}

export function applyDamage(
  world: WorldState,
  target: ActorState,
  amount: number,
  attackerId: string,
  attackerTeam: TeamId,
  /** The attacker, when the caller already has it in hand. */
  knownAttacker?: ActorState,
): void {
  if (!target.alive) return;
  if (target.activeMoveId === 'roll' || target.activeMoveId === 'back_flip') {
    const moveDef = world.registry.getMove(target.activeMoveId);
    if (moveDef?.invulnerable) return;
  }

  target.health = Math.max(0, target.health - amount);
  const attacker = knownAttacker ?? world.actors.find((a) => a.id === attackerId);
  if (target.isPlayer && attacker) {
    world.hud.damageIndicatorTimer = 0.75;
    world.hud.damageDirAngle = Math.atan2(
      attacker.position.x - target.position.x,
      attacker.position.z - target.position.z,
    );
  }

  world.events.emit('actor:damaged', {
    targetId: target.id,
    attackerId,
    amount,
    position: { ...target.position },
  });

  if (target.health <= 0) {
    target.alive = false;
    target.deaths++;
    if (attacker && attacker.team !== target.team) attacker.kills++;
    world.events.emit('actor:killed', {
      targetId: target.id,
      targetTeam: target.team,
      attackerId,
      attackerTeam,
      position: { ...target.position },
    });
  }
}

export function stepProjectiles(world: WorldState, dt: number): void {
  world.hash.refresh(world);
  for (let i = world.projectiles.length - 1; i >= 0; i--) {
    const p = world.projectiles[i];
    p.ttl -= dt;
    if (p.isBomb) {
      p.velocity.y -= 18 * dt;
    }

    const nextX = p.position.x + p.velocity.x * dt;
    const nextY = p.position.y + p.velocity.y * dt;
    const nextZ = p.position.z + p.velocity.z * dt;

    // Ground bounce
    if (nextY <= 0.15) {
      if (p.bouncesLeft > 0) {
        p.bouncesLeft--;
        p.velocity.y = Math.abs(p.velocity.y) * 0.55;
        p.velocity.x *= 0.72;
        p.velocity.z *= 0.72;
        p.position.y = 0.16;
      } else if (!p.isBomb) {
        detonateProjectile(world, p, i);
        continue;
      }
    }

    // Tile bounce / hit
    const gx = Math.floor(nextX);
    const gy = Math.floor(Math.max(0, nextY));
    const gz = Math.floor(nextZ);
    const hitTile = world.grid.tiles.get(tileKey(gx, gy, gz));
    if (hitTile) {
      const def = world.registry.getTile(hitTile.tileId);
      if (def && def.collision !== 'none' && def.collision !== 'ladder') {
        if (p.bouncesLeft > 0) {
          p.bouncesLeft--;
          const prevGx = Math.floor(p.position.x);
          if (prevGx !== gx) p.velocity.x = -p.velocity.x;
          else p.velocity.z = -p.velocity.z;
        } else {
          detonateProjectile(world, p, i);
          continue;
        }
      }
    }

    p.position.x = nextX;
    p.position.y = Math.max(0.15, nextY);
    p.position.z = nextZ;

    // Direct hit on actors or vehicles
    if (!p.isBomb) {
      let hit = false;
      const hash = world.hash;
      const owner = PROJECTILE_OWNERS.get(p);
      // Everything the projectile could reach. The first actor, vehicle or
      // prop in the world's order is the one it hits.
      const n = hash.query(p.position.x, p.position.z, 2.2);
      let actorIndex = -1;
      let vehicleIndex = -1;
      let propIndex = -1;
      for (let i2 = 0; i2 < n; i2++) {
        const kind = hash.resultKind[i2];
        const index = hash.resultIndex[i2];
        if (kind === HASH_ACTOR) {
          const a = world.actors[index];
          if (!a.alive || a.id === p.ownerId) continue;
          if (a.team !== 'neutral' && a.team === p.team) continue;
          if (
            Math.hypot(a.position.x - p.position.x, a.position.z - p.position.z) < 0.75 &&
            Math.abs(a.position.y + 0.9 - p.position.y) < 1.1
          ) {
            if (actorIndex < 0 || index < actorIndex) actorIndex = index;
          }
        } else if (kind === HASH_VEHICLE) {
          const v = world.vehicles[index];
          if (v.health <= 0 || v.id === p.ownerId || (v.team !== 'neutral' && v.team === p.team)) continue;
          if (Math.hypot(v.position.x - p.position.x, v.position.z - p.position.z) < 1.65) {
            if (vehicleIndex < 0 || index < vehicleIndex) vehicleIndex = index;
          }
        } else {
          const b = world.props[index];
          if (!b.active || !b.maxHealth || !b.team || b.team === p.team) continue;
          const hitRad = b.kind === 'hq' || b.kind === 'war_factory' ? 2.2 : 1.7;
          if (Math.hypot(b.position.x - p.position.x, b.position.z - p.position.z) < hitRad) {
            if (propIndex < 0 || index < propIndex) propIndex = index;
          }
        }
      }

      if (actorIndex >= 0) {
        applyDamage(world, world.actors[actorIndex], p.damage, p.ownerId, p.team, owner);
        hit = true;
      } else if (vehicleIndex >= 0) {
        const v = world.vehicles[vehicleIndex];
        v.health = Math.max(0, v.health - p.damage);
        world.events.emit('vehicle:damaged', {
          vehicleId: v.id,
          ownerId: p.ownerId,
          amount: p.damage,
        });
        if (v.health <= 0) {
          world.events.emit('vehicle:destroyed', { vehicleId: v.id, attackerId: p.ownerId });
        }
        hit = true;
      } else if (propIndex >= 0) {
        const b = world.props[propIndex];
        b.value = Math.max(0, b.value - p.damage);
        if (b.value <= 0) {
          b.active = false;
          world.events.emit('combat:explosion', { position: { ...b.position }, radius: 4.0 });
        }
        hit = true;
      }

      if (hit) {
        detonateProjectile(world, p, i);
        continue;
      }
    }

    if (p.ttl <= 0) {
      detonateProjectile(world, p, i);
    }
  }
}

function detonateProjectile(
  world: WorldState,
  p: WorldState['projectiles'][number],
  index: number,
): void {
  if (p.splashRadius > 0) {
    let hitEnemy = false;
    let killedEnemy = false;
    const owner = PROJECTILE_OWNERS.get(p) ?? world.actors.find((a) => a.id === p.ownerId);
    const hash = world.hash;
    const n = hash.query(p.position.x, p.position.z, p.splashRadius);
    // The splash reaches the actors around it, in the world's order.
    hash.sortResults();
    for (let i = 0; i < n; i++) {
      if (hash.resultKind[i] !== HASH_ACTOR) continue;
      const a = world.actors[hash.resultIndex[i]];
      if (!a.alive) continue;
      if (a.team !== 'neutral' && a.team === p.team) continue;
      const d = dist3(a.position, p.position);
      if (d <= p.splashRadius) {
        const falloff = 1 - (d / p.splashRadius) * 0.55;
        const wasAlive = a.alive;
        applyDamage(world, a, Math.round(p.damage * falloff), p.ownerId, p.team, owner);
        hitEnemy = true;
        if (wasAlive && !a.alive) killedEnemy = true;
      }
    }
    if (owner?.isPlayer && hitEnemy) {
      world.hud.hitmarkerTimer = 0.2;
      world.hud.hitmarkerCrit = killedEnemy;
      world.events.emit('combat:hitmarker', { crit: killedEnemy, kill: killedEnemy });
    }
    world.events.emit('combat:explosion', { position: { ...p.position }, radius: p.splashRadius });
  }
  world.projectiles.splice(index, 1);
}

export function getActiveGear(world: WorldState, actor: ActorState): GearDefinition | undefined {
  if (actor.gearIds.length === 0) return undefined;
  const id = actor.gearIds[actor.activeGearIndex % actor.gearIds.length];
  return world.registry.getGear(id);
}
