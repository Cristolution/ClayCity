import { defaultRegistry } from '../../core/data_registry.ts';
import type { GameContext, GameMode } from '../../core/game_mode.ts';
import { distXZ } from '../../core/math.ts';
import type { EngineEvent, GameModeManifest } from '../../core/types.ts';
import { stepAIActor } from '../../sim/ai.ts';
import { stepActorCombat, stepProjectiles } from '../../sim/combat.ts';
import { stepCharacterController } from '../../sim/controller.ts';
import { getNavGrid, NavGrid } from '../../sim/nav.ts';

export class SurvivalGameMode implements GameMode {
  readonly manifest: GameModeManifest = defaultRegistry.getGame('survival')!;

  private nav!: NavGrid;
  private wave = 1;
  private elapsed = 0;
  private crateTimer = 6;
  private ended = false;

  init(ctx: GameContext): void {
    this.nav = getNavGrid(ctx.world);
    this.wave = 1;
    this.elapsed = 0;
    this.crateTimer = 6;
    this.ended = false;

    const spawn = ctx.world.zones.find((z) => z.kind === 'spawn_a') ?? {
      x: ctx.world.grid.width * 0.5,
      y: 0,
      z: ctx.world.grid.depth * 0.5,
    };
    const sy = ctx.findSafeGroundY(spawn.x, spawn.z);

    ctx.world.spawnActor({
      isPlayer: true,
      characterId: ctx.playerCharacterId,
      team: 'blue',
      aiRole: 'none',
      position: { x: spawn.x, y: sy, z: spawn.z },
      gearIds: ['shotgun', 'ak_rifle', 'pistol', 'grenade'],
    });

    this.spawnSupplyCrates(ctx, 5);
    this.spawnWave(ctx, 2);

    ctx.world.hud = {
      timerSeconds: 0,
      waveNumber: 1,
      totalWaves: 10,
      subStatus: 'Collect orange crates to heal & resupply · 1–4 Weapons · Right-Click Aim',
    };
  }

  private spawnSupplyCrates(ctx: GameContext, count: number): void {
    for (let i = 0; i < count; i++) {
      const x = 3 + ctx.world.rng.range(0, ctx.world.grid.width - 6);
      const z = 3 + ctx.world.rng.range(0, ctx.world.grid.depth - 6);
      ctx.world.spawnProp({ kind: 'crate', position: { x, y: ctx.findSafeGroundY(x, z), z }, value: 40 });
    }
  }

  private spawnWave(ctx: GameContext, count: number): void {
    for (let i = 0; i < count; i++) {
      const edge = i % 4;
      const x = edge === 0 ? 3 : edge === 1 ? ctx.world.grid.width - 3 : ctx.world.rng.range(3, ctx.world.grid.width - 3);
      const z = edge === 2 ? 3 : edge === 3 ? ctx.world.grid.depth - 3 : ctx.world.rng.range(3, ctx.world.grid.depth - 3);
      const ranged = this.wave >= 3 && i % 3 === 0;
      ctx.world.spawnActor({
        isPlayer: false,
        characterId: ranged ? 'clay_knight' : 'tin_robot',
        team: 'red',
        aiRole: ranged ? 'attacker' : 'gladiator',
        position: { x, y: ctx.findSafeGroundY(x, z), z },
        gearIds: [ranged ? 'pistol' : 'sword'],
      });
    }
  }

  update(dt: number, ctx: GameContext): void {
    const cmd = ctx.getInput();
    const player = ctx.world.getPlayerActor();
    if (player && player.alive) {
      stepCharacterController(ctx.world, player, cmd, dt, true);
      stepActorCombat(ctx.world, player, cmd, dt);

      for (const p of ctx.world.props) {
        if (p.kind === 'crate' && p.active && distXZ(player.position, p.position) < 1.35) {
          p.active = false;
          player.health = Math.min(player.maxHealth, player.health + p.value);
          const gId = player.gearIds[player.activeGearIndex % Math.max(1, player.gearIds.length)];
          player.ammoInMag = defaultRegistry.getGear(gId)?.magSize ?? 6;
          player.reloadingTimer = 0;
        }
      }
    } else if (!this.ended) {
      this.ended = true;
      ctx.world.hud.statusBanner = `Survived ${this.elapsed.toFixed(1)}s · Wave ${this.wave}`;
    }

    for (const a of ctx.world.actors) {
      if (!a.isPlayer && a.alive) stepAIActor(ctx.world, this.nav, a, dt);
    }
    stepProjectiles(ctx.world, dt);

    if (!this.ended) {
      this.elapsed += dt;
      this.crateTimer -= dt;
      if (this.crateTimer <= 0) {
        this.crateTimer = 8;
        this.spawnSupplyCrates(ctx, 2);
      }
      const aliveEnemies = ctx.world.actors.filter((a) => !a.isPlayer && a.alive).length;
      if (aliveEnemies === 0) {
        this.wave++;
        this.spawnWave(ctx, 2 + this.wave);
      }
    }

    ctx.world.hud.timerSeconds = this.elapsed;
    ctx.world.hud.waveNumber = this.wave;
  }

  onEvent(_event: EngineEvent): void {}
  dispose(): void {}
}
