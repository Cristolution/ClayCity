import { defaultRegistry } from '../../core/data_registry.ts';
import type { GameContext, GameMode } from '../../core/game_mode.ts';
import type { EngineEvent, GameModeManifest } from '../../core/types.ts';
import { stepAIActor } from '../../sim/ai.ts';
import { stepActorCombat } from '../../sim/combat.ts';
import { stepCharacterController } from '../../sim/controller.ts';
import { getNavGrid, NavGrid } from '../../sim/nav.ts';

export class GladiatorGameMode implements GameMode {
  readonly manifest: GameModeManifest = defaultRegistry.getGame('gladiator')!;

  private nav!: NavGrid;
  private round = 1;
  private totalRounds = 5;
  private ended = false;

  init(ctx: GameContext): void {
    this.nav = getNavGrid(ctx.world);
    this.round = 1;
    this.ended = false;

    const spawn = ctx.world.zones.find((z) => z.kind === 'spawn_a') ?? {
      x: ctx.world.grid.width * 0.5,
      y: 0,
      z: ctx.world.grid.depth - 4,
    };
    const sy = ctx.findSafeGroundY(spawn.x, spawn.z);

    ctx.world.spawnActor({
      isPlayer: true,
      characterId: ctx.playerCharacterId,
      team: 'blue',
      aiRole: 'none',
      position: { x: spawn.x, y: sy, z: spawn.z },
      yaw: Math.PI,
      gearIds: ['sword'],
    });

    this.spawnGladiators(ctx);

    ctx.world.hud = {
      waveNumber: this.round,
      totalWaves: this.totalRounds,
      subStatus: 'LMB Sword Cleave · Z/X Roll & Flip · Q/E Rotate Cam',
    };
  }

  private spawnGladiators(ctx: GameContext): void {
    const opp = ctx.world.zones.find((z) => z.kind === 'spawn_b') ?? {
      x: ctx.world.grid.width * 0.5,
      y: 0,
      z: 4,
    };
    for (let i = 0; i < this.round; i++) {
      const gx = opp.x + (i - (this.round - 1) * 0.5) * 2.2;
      const gz = opp.z;
      ctx.world.spawnActor({
        isPlayer: false,
        characterId: 'clay_knight',
        team: 'red',
        aiRole: 'gladiator',
        position: { x: gx, y: ctx.findSafeGroundY(gx, gz), z: gz },
        gearIds: ['sword'],
      });
    }
  }

  update(dt: number, ctx: GameContext): void {
    const cmd = ctx.getInput();
    const player = ctx.world.getPlayerActor();
    if (player && player.alive) {
      stepCharacterController(ctx.world, player, cmd, dt, true);
      stepActorCombat(ctx.world, player, cmd, dt);
    } else if (!this.ended) {
      this.ended = true;
      ctx.world.hud.statusBanner = `Fallen in Round ${this.round}`;
    }

    for (const a of ctx.world.actors) {
      if (!a.isPlayer && a.alive) stepAIActor(ctx.world, this.nav, a, dt);
    }

    if (!this.ended) {
      const aliveEnemies = ctx.world.actors.filter((a) => !a.isPlayer && a.alive).length;
      if (aliveEnemies === 0) {
        if (this.round >= this.totalRounds) {
          this.ended = true;
          ctx.world.hud.statusBanner = 'Arena Champion';
        } else {
          this.round++;
          if (player) player.health = Math.min(player.maxHealth, player.health + 50);
          this.spawnGladiators(ctx);
        }
      }
    }

    ctx.world.hud.waveNumber = this.round;
    ctx.world.hud.totalWaves = this.totalRounds;
  }

  onEvent(_event: EngineEvent): void {}
  dispose(): void {}
}
