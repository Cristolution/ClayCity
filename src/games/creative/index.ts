import { defaultRegistry } from '../../core/data_registry.ts';
import type { GameContext, GameMode } from '../../core/game_mode.ts';
import type { EngineEvent, GameModeManifest, Vec3 } from '../../core/types.ts';
import { stepCharacterController } from '../../sim/controller.ts';

export class CreativeGameMode implements GameMode {
  readonly manifest: GameModeManifest = defaultRegistry.getGame('creative')!;

  selectedTileId = 'stairs';
  rotY = 0;
  ghostPos: Vec3 | null = null;
  private cooldown = 0;

  init(ctx: GameContext): void {
    const spawn = ctx.world.zones.find((z) => z.kind === 'spawn_a') ?? {
      x: ctx.world.grid.width * 0.5,
      y: 0,
      z: ctx.world.grid.depth * 0.5 + 1.5,
    };
    const sy = ctx.findSafeGroundY(spawn.x, spawn.z);
    ctx.world.spawnActor({
      isPlayer: true,
      characterId: ctx.playerCharacterId,
      team: 'blue',
      aiRole: 'none',
      position: { x: spawn.x, y: sy, z: spawn.z },
      yaw: 2.38,
    });
    ctx.world.hud = {
      statusBanner: null,
      subStatus: 'LMB Place · RMB / Del Remove · R Rotate · RMB Drag Orbit · 1-8 Tile',
    };
  }

  update(dt: number, ctx: GameContext): void {
    const player = ctx.world.getPlayerActor();
    if (!player) return;

    const cmd = ctx.getInput();
    stepCharacterController(ctx.world, player, cmd, dt, true);

    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);

    let target: Vec3 | null = null;
    let removeTarget: Vec3 | null = null;

    if (cmd.worldRayOrigin && cmd.worldRayDir) {
      const hit = ctx.raycastTile(cmd.worldRayOrigin, cmd.worldRayDir, 120);
      if (hit.hit && hit.placePos) {
        target = hit.placePos;
        if (hit.tile) {
          removeTarget = { x: hit.tile.x, y: hit.tile.y, z: hit.tile.z };
        }
      }
    }

    if (!target) {
      const px = Math.floor(player.position.x + Math.sin(player.yaw) * 1.6);
      const pz = Math.floor(player.position.z + Math.cos(player.yaw) * 1.6);
      const py = Math.floor(player.position.y);
      target = { x: px, y: py, z: pz };
    }

    this.ghostPos = target;

    if (cmd.selectClick && this.cooldown <= 0 && target) {
      ctx.world.setTile(target.x, target.y, target.z, this.selectedTileId, this.rotY);
      this.cooldown = 0.12;
    } else if (cmd.commandClick && this.cooldown <= 0 && removeTarget) {
      ctx.world.removeTile(removeTarget.x, removeTarget.y, removeTarget.z);
      this.cooldown = 0.12;
    }
  }

  onEvent(event: EngineEvent, _ctx: GameContext): void {
    if (event.type === 'creative:select_tile' && typeof event.payload?.tileId === 'string') {
      this.selectedTileId = event.payload.tileId;
    } else if (event.type === 'creative:rotate') {
      this.rotY = (this.rotY + 1) % 4;
    }
  }

  dispose(): void {
    this.ghostPos = null;
  }
}
