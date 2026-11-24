import { defaultRegistry } from '../../core/data_registry.ts';
import type { GameContext, GameMode } from '../../core/game_mode.ts';
import { dist3 } from '../../core/math.ts';
import type { EngineEvent, GameModeManifest, Vec3 } from '../../core/types.ts';
import { stepCharacterController } from '../../sim/controller.ts';

export class ParkourGameMode implements GameMode {
  readonly manifest: GameModeManifest = defaultRegistry.getGame('parkour')!;

  private checkpoints: Vec3[] = [];
  private spawnPos: Vec3 = { x: 4, y: 0, z: 24 };
  private startYaw = 2.38;
  private currentIdx = 0;
  private timerRunning = false;
  private elapsed = 0;
  private finished = false;
  private bestKey = 'parkour_summit_climb';

  init(ctx: GameContext): void {
    this.bestKey = `parkour_${ctx.world.placeId}`;
    this.checkpoints = [];
    this.currentIdx = 0;
    this.elapsed = 0;
    this.timerRunning = false;
    this.finished = false;

    const spawn = ctx.world.zones.find((z) => z.kind === 'spawn_a') ?? {
      x: 4,
      y: 0,
      z: ctx.world.grid.depth - 4,
    };
    const sy = ctx.findSafeGroundY(spawn.x, spawn.z);
    this.spawnPos = { x: spawn.x, y: sy, z: spawn.z };

    const cps = ctx.world.zones.filter((z) => z.kind === 'checkpoint');
    for (const cp of cps) {
      const cy = ctx.findSafeGroundY(cp.x, cp.z);
      this.checkpoints.push({ x: cp.x, y: cy, z: cp.z });
    }

    const summitZone = ctx.world.zones.find((z) => z.kind === 'summit');
    if (summitZone) {
      const topY = ctx.findSafeGroundY(summitZone.x, summitZone.z);
      this.checkpoints.push({ x: summitZone.x, y: topY, z: summitZone.z });
    } else {
      let bestTileY = 0;
      let bestPos: Vec3 = { x: ctx.world.grid.width * 0.5, y: 0, z: 4 };
      for (const t of ctx.world.grid.tiles.values()) {
        if (t.y + 1 > bestTileY) {
          bestTileY = t.y + 1;
          bestPos = { x: t.x + 0.5, y: t.y + 1, z: t.z + 0.5 };
        }
      }
      this.checkpoints.push(bestPos);
    }

    for (const cp of this.checkpoints) {
      ctx.world.spawnProp({ kind: 'checkpoint', position: cp });
    }

    const firstTarget = this.checkpoints[0];
    this.startYaw = firstTarget
      ? Math.atan2(firstTarget.x - this.spawnPos.x, firstTarget.z - this.spawnPos.z)
      : Math.PI;

    ctx.world.spawnActor({
      isPlayer: true,
      characterId: ctx.playerCharacterId,
      team: 'blue',
      aiRole: 'none',
      position: { ...this.spawnPos },
      yaw: this.startYaw,
    });

    ctx.world.hud = {
      timerSeconds: 0,
      bestTimeSeconds: ctx.getBestTime(this.bestKey),
      objective: firstTarget
        ? { label: 'Summit', position: { ...firstTarget, y: firstTarget.y + 1.8 }, active: true }
        : null,
      subStatus: 'Space Jump/Vault · Shift Sprint · R Quick Restart',
    };
  }

  update(dt: number, ctx: GameContext): void {
    const player = ctx.world.getPlayerActor();
    if (!player) return;

    const cmd = ctx.getInput();

    // Quick restart run with R
    if (cmd.reloadPressed) {
      player.position = { ...this.spawnPos };
      player.velocity = { x: 0, y: 0, z: 0 };
      player.yaw = this.startYaw;
      this.currentIdx = 0;
      this.elapsed = 0;
      this.timerRunning = false;
      this.finished = false;
      ctx.world.hud.statusBanner = null;
      ctx.world.hud.subStatus = 'Run reset · Go!';
    }

    stepCharacterController(ctx.world, player, cmd, dt, true);

    if (!this.finished) {
      if (!this.timerRunning && (Math.abs(cmd.moveX) > 0.1 || Math.abs(cmd.moveZ) > 0.1 || cmd.jumpPressed)) {
        this.timerRunning = true;
      }
      if (this.timerRunning) {
        this.elapsed += dt;
      }

      const target = this.checkpoints[this.currentIdx];
      if (target && dist3(player.position, target) < 2.3) {
        if (this.currentIdx < this.checkpoints.length - 1) {
          this.currentIdx++;
          ctx.world.events.emit('checkpoint:reached', { index: this.currentIdx });
          ctx.world.hud.subStatus = `Checkpoint ${this.currentIdx}/${this.checkpoints.length - 1} reached`;
        } else {
          this.finished = true;
          this.timerRunning = false;
          const prevBest = ctx.getBestTime(this.bestKey);
          const isNewBest = prevBest === null || this.elapsed < prevBest;
          if (isNewBest) {
            ctx.saveBestTime(this.bestKey, this.elapsed);
          }
          ctx.world.hud.statusBanner = `Summit Reached · ${this.elapsed.toFixed(2)}s`;
          ctx.world.hud.subStatus = isNewBest ? 'New Personal Best!' : `Best: ${prevBest?.toFixed(2)}s`;
        }
      }
    }

    const nextTarget = this.checkpoints[this.currentIdx];
    ctx.world.hud.timerSeconds = this.elapsed;
    ctx.world.hud.bestTimeSeconds = ctx.getBestTime(this.bestKey);
    ctx.world.hud.objective = nextTarget && !this.finished
      ? {
          label: this.currentIdx === this.checkpoints.length - 1 ? 'Summit' : `CP ${this.currentIdx + 1}`,
          position: { x: nextTarget.x, y: nextTarget.y + 1.8, z: nextTarget.z },
          active: true,
        }
      : null;
  }

  onEvent(_event: EngineEvent): void {}
  dispose(): void {}
}
