import { defaultRegistry } from '../../core/data_registry.ts';
import type { GameContext, GameMode } from '../../core/game_mode.ts';
import type { EngineEvent, GameModeManifest } from '../../core/types.ts';
import { stepAIVehicle } from '../../sim/ai.ts';
import { stepProjectiles } from '../../sim/combat.ts';
import { getNavGrid, NavGrid } from '../../sim/nav.ts';
import { stepVehicle } from '../../sim/vehicle.ts';

export class TankGameMode implements GameMode {
  readonly manifest: GameModeManifest = defaultRegistry.getGame('tank')!;

  private nav!: NavGrid;
  private wave = 1;
  private totalWaves = 5;
  private ended = false;

  init(ctx: GameContext): void {
    this.nav = getNavGrid(ctx.world);
    this.wave = 1;
    this.ended = false;

    const spawn = ctx.world.zones.find((z) => z.kind === 'spawn_a') ?? {
      x: ctx.world.grid.width * 0.5,
      y: 0,
      z: ctx.world.grid.depth - 4,
    };
    const sy = ctx.findSafeGroundY(spawn.x, spawn.z);

    const player = ctx.world.spawnActor({
      isPlayer: true,
      characterId: ctx.playerCharacterId,
      team: 'blue',
      aiRole: 'none',
      position: { x: spawn.x, y: sy, z: spawn.z },
    });

    const tank = ctx.world.spawnVehicle({
      vehicleDefId: 'tank',
      position: { x: spawn.x, y: sy, z: spawn.z },
      yaw: Math.PI,
      team: 'blue',
    });
    tank.driverActorId = player.id;
    player.vehicleId = tank.id;

    this.spawnWave(ctx);

    ctx.world.hud = {
      waveNumber: this.wave,
      totalWaves: this.totalWaves,
      subStatus: 'WASD Drive · Aim & LMB Fire Ricochet Shells',
    };
  }

  private spawnWave(ctx: GameContext): void {
    const count = 1 + this.wave;
    for (let i = 0; i < count; i++) {
      const tx = 4 + (i * ((ctx.world.grid.width - 8) / Math.max(1, count - 1)));
      const tz = 4;
      ctx.world.spawnVehicle({
        vehicleDefId: 'tank',
        position: { x: tx, y: ctx.findSafeGroundY(tx, tz), z: tz },
        yaw: 0,
        team: 'red',
        aiRole: 'enemy_tank',
      });
    }
  }

  update(dt: number, ctx: GameContext): void {
    const cmd = ctx.getInput();
    const player = ctx.world.getPlayerActor();
    const playerTank = ctx.world.vehicles.find((v) => v.driverActorId === player?.id);

    if (playerTank && playerTank.health > 0) {
      stepVehicle(ctx.world, playerTank, cmd, dt);
      if (player) player.health = Math.round((playerTank.health / playerTank.maxHealth) * player.maxHealth);
    } else if (!this.ended) {
      this.ended = true;
      ctx.world.hud.statusBanner = 'Tank Destroyed';
    }

    for (const v of ctx.world.vehicles) {
      if (v.aiRole === 'enemy_tank' && v.health > 0) {
        stepAIVehicle(ctx.world, v, [], dt, this.nav);
      }
    }
    stepProjectiles(ctx.world, dt);

    if (!this.ended) {
      const aliveEnemies = ctx.world.vehicles.filter((v) => v.team === 'red' && v.health > 0).length;
      if (aliveEnemies === 0) {
        if (this.wave >= this.totalWaves) {
          this.ended = true;
          ctx.world.hud.statusBanner = 'All Armor Cleared · Victory';
        } else {
          this.wave++;
          this.spawnWave(ctx);
        }
      }
    }

    ctx.world.hud.waveNumber = this.wave;
    ctx.world.hud.totalWaves = this.totalWaves;
  }

  onEvent(_event: EngineEvent): void {}
  dispose(): void {}
}
