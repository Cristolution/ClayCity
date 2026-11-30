import { defaultRegistry } from '../../core/data_registry.ts';
import type { GameContext, GameMode } from '../../core/game_mode.ts';
import { distXZ } from '../../core/math.ts';
import type { EngineEvent, GameModeManifest, Vec3 } from '../../core/types.ts';
import { stepAIActor } from '../../sim/ai.ts';
import { stepActorCombat, stepProjectiles } from '../../sim/combat.ts';
import { stepCharacterController } from '../../sim/controller.ts';
import { getNavGrid, NavGrid } from '../../sim/nav.ts';
import { stepVehicle } from '../../sim/vehicle.ts';

export class EscapeGameMode implements GameMode {
  readonly manifest: GameModeManifest = defaultRegistry.getGame('escape')!;

  private nav!: NavGrid;
  private escapePos: Vec3 = { x: 4, y: 0, z: 4 };
  private wantedLevel = 1;
  private spawnTimer = 6;
  private elapsed = 0;
  private ended = false;

  init(ctx: GameContext): void {
    this.nav = getNavGrid(ctx.world);
    this.wantedLevel = 1;
    this.spawnTimer = 6;
    this.elapsed = 0;
    this.ended = false;

    const spawn = ctx.world.zones.find((z) => z.kind === 'spawn_a') ?? {
      x: ctx.world.grid.width * 0.5,
      y: 0,
      z: ctx.world.grid.depth * 0.5,
    };
    const sy = ctx.findSafeGroundY(spawn.x, spawn.z);

    const esc = ctx.world.zones.find((z) => z.kind === 'escape') ?? {
      x: 3,
      y: 0,
      z: 3,
    };
    this.escapePos = { x: esc.x, y: ctx.findSafeGroundY(esc.x, esc.z), z: esc.z };

    const faceEscYaw = Math.atan2(this.escapePos.x - spawn.x, this.escapePos.z - spawn.z);

    ctx.world.spawnActor({
      isPlayer: true,
      characterId: ctx.playerCharacterId,
      team: 'blue',
      aiRole: 'none',
      position: { x: spawn.x, y: sy, z: spawn.z },
      yaw: faceEscYaw,
      gearIds: ['pistol'],
    });

    ctx.world.spawnVehicle({
      vehicleDefId: 'car',
      position: { x: spawn.x + 2.4, y: sy, z: spawn.z },
      yaw: faceEscYaw,
      team: 'blue',
    });
    ctx.world.spawnVehicle({
      vehicleDefId: 'motorcycle',
      position: { x: spawn.x - 2.4, y: sy, z: spawn.z },
      yaw: faceEscYaw,
      team: 'blue',
    });

    ctx.world.spawnProp({ kind: 'checkpoint', position: this.escapePos });

    for (let i = 0; i < 2; i++) {
      this.spawnPolice(ctx, { x: spawn.x, y: sy, z: spawn.z });
    }

    ctx.world.hud = {
      timerSeconds: 0,
      wantedLevel: 1,
      objective: { label: 'Escape Gate', position: { ...this.escapePos, y: this.escapePos.y + 2 }, active: true },
      subStatus: 'Reach Escape Gate · Press F (or X) near car/bike to drive',
    };
  }

  private spawnPolice(ctx: GameContext, avoidPos: Vec3): void {
    let px = 3;
    let pz = 3;
    for (let tries = 0; tries < 14; tries++) {
      px = 2 + ctx.world.rng.range(0, ctx.world.grid.width - 4);
      pz = 2 + ctx.world.rng.range(0, ctx.world.grid.depth - 4);
      if (distXZ({ x: px, y: 0, z: pz }, avoidPos) >= 16) break;
    }
    const py = ctx.findSafeGroundY(px, pz);
    ctx.world.spawnActor({
      isPlayer: false,
      characterId: 'tin_robot',
      team: 'police',
      aiRole: 'police_chaser',
      position: { x: px, y: py, z: pz },
      gearIds: ['sword'],
    });
  }

  update(dt: number, ctx: GameContext): void {
    const player = ctx.world.getPlayerActor();
    if (!player) return;

    const cmd = ctx.getInput();

    if (cmd.interactPressed && player.alive) {
      if (player.vehicleId) {
        const veh = ctx.world.vehicles.find((v) => v.id === player.vehicleId);
        if (veh) veh.driverActorId = null;
        player.vehicleId = null;
        player.position.x += 1.6;
        ctx.world.hud.subStatus = 'On foot · Reach Escape Gate';
      } else {
        const near = ctx.world.vehicles.find((v) => distXZ(v.position, player.position) < 3.4);
        if (near) {
          near.driverActorId = player.id;
          player.vehicleId = near.id;
          ctx.world.hud.subStatus = 'Driving · W/S Accelerate · A/D Steer · Shift Boost · F Exit';
        }
      }
    }

    if (player.vehicleId) {
      const veh = ctx.world.vehicles.find((v) => v.id === player.vehicleId);
      if (veh) stepVehicle(ctx.world, veh, cmd, dt);
    } else {
      stepCharacterController(ctx.world, player, cmd, dt, true);
      stepActorCombat(ctx.world, player, cmd, dt);
    }

    for (const actor of ctx.world.actors) {
      if (!actor.isPlayer) stepAIActor(ctx.world, this.nav, actor, dt);
    }
    stepProjectiles(ctx.world, dt);

    if (this.ended) return;
    this.elapsed += dt;
    this.wantedLevel = Math.min(3, 1 + Math.floor(this.elapsed / 18));

    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0 && ctx.world.actors.length < 10) {
      this.spawnTimer = 8;
      this.spawnPolice(ctx, player.position);
    }

    if (!player.alive) {
      this.ended = true;
      ctx.world.hud.statusBanner = 'Busted';
      ctx.world.hud.subStatus = 'Police caught you before reaching the gate';
    } else if (distXZ(player.position, this.escapePos) < 3.2) {
      this.ended = true;
      ctx.world.hud.statusBanner = `Escaped · ${this.elapsed.toFixed(1)}s`;
      ctx.world.hud.subStatus = 'You cleared the perimeter';
    }

    ctx.world.hud.timerSeconds = this.elapsed;
    ctx.world.hud.wantedLevel = this.wantedLevel;
  }

  onEvent(_event: EngineEvent): void {}
  dispose(): void {}
}
