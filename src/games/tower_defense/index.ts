import { defaultRegistry } from '../../core/data_registry.ts';
import type { GameContext, GameMode } from '../../core/game_mode.ts';
import { distXZ } from '../../core/math.ts';
import type { EngineEvent, GameModeManifest, Vec2, Vec3 } from '../../core/types.ts';
import { stepAIActor } from '../../sim/ai.ts';
import { applyDamage, stepActorCombat } from '../../sim/combat.ts';
import { stepCharacterController } from '../../sim/controller.ts';
import { getNavGrid, NavGrid } from '../../sim/nav.ts';

function distPointToSegmentXZ(px: number, pz: number, a: Vec2, b: Vec2): number {
  const vx = b.x - a.x;
  const vz = b.y - a.y;
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-6) return Math.hypot(px - a.x, pz - a.y);
  const t = Math.max(0, Math.min(1, ((px - a.x) * vx + (pz - a.y) * vz) / lenSq));
  return Math.hypot(px - (a.x + t * vx), pz - (a.y + t * vz));
}

export class TowerDefenseGameMode implements GameMode {
  readonly manifest: GameModeManifest = defaultRegistry.getGame('tower_defense')!;

  private nav!: NavGrid;
  private gold = 160;
  private baseHealth = 20;
  private wave = 1;
  private totalWaves = 5;
  private creepsToSpawn = 0;
  private spawnTimer = 1.5;
  private waveBreakTimer = 0;
  private basePos: Vec3 = { x: 20, y: 0, z: 20 };
  private spawnPos: Vec3 = { x: 3, y: 0, z: 3 };
  private laneWaypoints: Vec2[] = [];
  private ended = false;

  init(ctx: GameContext): void {
    this.nav = getNavGrid(ctx.world);
    this.gold = 160;
    this.baseHealth = 20;
    this.wave = 1;
    this.creepsToSpawn = 5;
    this.spawnTimer = 1.5;
    this.waveBreakTimer = 0;
    this.ended = false;

    const eZone = ctx.world.zones.find((z) => z.kind === 'enemy_spawn') ?? { x: 3, y: 0, z: 3 };
    const bZone = ctx.world.zones.find((z) => z.kind === 'base') ?? { x: 20, y: 0, z: 20 };
    this.spawnPos = { x: eZone.x + 0.5, y: ctx.findSafeGroundY(eZone.x, eZone.z), z: eZone.z + 0.5 };
    this.basePos = { x: bZone.x + 0.5, y: ctx.findSafeGroundY(bZone.x, bZone.z), z: bZone.z + 0.5 };

    // A drawn path is the creep lane; otherwise the place's own path is used.
    const drawnLane = ctx.world.customPath;
    const rawPath = drawnLane && drawnLane.length >= 2
      ? drawnLane.map((p) => ({ x: p.x, y: p.z }))
      : ctx.world.paths[0] ?? [
      { x: eZone.x, y: eZone.z },
      { x: bZone.x, y: bZone.z },
    ];
    this.laneWaypoints = rawPath.map((p) => ({ x: p.x + 0.5, y: p.y + 0.5 }));
    this.laneWaypoints.push({ x: this.basePos.x, y: this.basePos.z });

    ctx.world.spawnActor({
      isPlayer: true,
      characterId: ctx.playerCharacterId,
      team: 'blue',
      aiRole: 'none',
      position: { x: this.basePos.x - 2, y: this.basePos.y, z: this.basePos.z - 2 },
      yaw: 2.38,
      gearIds: ['pistol'],
    });

    ctx.world.spawnProp({ kind: 'checkpoint', position: this.basePos });

    ctx.world.hud = {
      resources: this.gold,
      baseHealth: this.baseHealth,
      waveNumber: this.wave,
      totalWaves: this.totalWaves,
      subStatus: 'LMB Build Turret (50g) · F Fire Pistol',
    };
  }

  private isOnCreepLane(x: number, z: number): boolean {
    for (let i = 0; i < this.laneWaypoints.length - 1; i++) {
      if (distPointToSegmentXZ(x, z, this.laneWaypoints[i], this.laneWaypoints[i + 1]) < 1.25) {
        return true;
      }
    }
    return false;
  }

  update(dt: number, ctx: GameContext): void {
    const cmd = ctx.getInput();
    const player = ctx.world.getPlayerActor();
    if (player) {
      stepCharacterController(ctx.world, player, cmd, dt, true);
      // Allow firing pistol with F (interact) so LMB stays dedicated to turret building
      const fireCmd = { ...cmd, firePressed: cmd.interactPressed, fireHeld: cmd.interactPressed };
      stepActorCombat(ctx.world, player, fireCmd, dt);
    }

    // Place tower on LMB click
    if (cmd.selectClick && !this.ended && cmd.worldRayOrigin && cmd.worldRayDir) {
      if (this.gold < 50) {
        ctx.world.hud.subStatus = 'Need 50g to build a turret';
      } else {
        const hit = ctx.raycastTile(cmd.worldRayOrigin, cmd.worldRayDir, 120);
        if (hit.hit && hit.point) {
          const tx = Math.floor(hit.point.x) + 0.5;
          const tz = Math.floor(hit.point.z) + 0.5;
          const ty = ctx.findSafeGroundY(tx, tz);
          const already = ctx.world.props.some(
            (p) => p.kind === 'tower' && distXZ(p.position, { x: tx, y: ty, z: tz }) < 1.15,
          );
          if (this.isOnCreepLane(tx, tz)) {
            ctx.world.hud.subStatus = 'Cannot block the creep canal path';
          } else if (already) {
            ctx.world.hud.subStatus = 'Turret already placed here';
          } else {
            this.gold -= 50;
            ctx.world.spawnProp({ kind: 'tower', position: { x: tx, y: ty, z: tz }, team: 'blue', value: 1 });
            ctx.world.hud.subStatus = 'Turret built! (-50g)';
          }
        }
      }
    }

    if (!this.ended) {
      if (this.creepsToSpawn > 0) {
        this.spawnTimer -= dt;
        if (this.spawnTimer <= 0) {
          this.spawnTimer = 1.2;
          this.creepsToSpawn--;
          const creep = ctx.world.spawnActor({
            isPlayer: false,
            characterId: 'tin_robot',
            team: 'creeps',
            aiRole: 'td_creep',
            position: { ...this.spawnPos },
          });
          creep.maxHealth = 60 + this.wave * 25;
          creep.health = creep.maxHealth;
          creep.aiTargetPos = { ...this.basePos };
          creep.aiPath = this.laneWaypoints.map((w) => ({ ...w }));
        }
      } else {
        const aliveCreeps = ctx.world.actors.filter((a) => a.team === 'creeps' && a.alive);
        if (aliveCreeps.length === 0) {
          if (this.wave >= this.totalWaves) {
            this.ended = true;
            ctx.world.hud.statusBanner = 'Canal Defended · Victory';
          } else {
            this.waveBreakTimer += dt;
            if (this.waveBreakTimer >= 3.0) {
              this.waveBreakTimer = 0;
              this.wave++;
              this.creepsToSpawn = 4 + this.wave * 2;
              ctx.world.hud.subStatus = `Wave ${this.wave} incoming!`;
            }
          }
        }
      }
    }

    for (const actor of ctx.world.actors) {
      if (actor.team === 'creeps' && actor.alive) {
        stepAIActor(ctx.world, this.nav, actor, dt);
        if (distXZ(actor.position, this.basePos) < 1.8) {
          actor.alive = false;
          this.baseHealth = Math.max(0, this.baseHealth - 1);
          if (this.baseHealth <= 0 && !this.ended) {
            this.ended = true;
            ctx.world.hud.statusBanner = 'Cistern Breached · Defeat';
          }
        }
      }
    }

    for (const prop of ctx.world.props) {
      if (prop.kind !== 'tower' || !prop.active) continue;
      prop.cooldown = Math.max(0, (prop.cooldown ?? 0) - dt);

      // The head tracks the nearest creep whether or not the tower is ready
      // to fire, so it is seen to line up on its target instead of freezing
      // between shots.
      let bestTarget = null;
      let bestDist = 12.0;
      for (const a of ctx.world.actors) {
        if (!a.alive || a.team !== 'creeps') continue;
        const d = distXZ(prop.position, a.position);
        if (d < bestDist) {
          bestDist = d;
          bestTarget = a;
        }
      }
      if (bestTarget) {
        prop.aimYaw = Math.atan2(
          bestTarget.position.x - prop.position.x,
          bestTarget.position.z - prop.position.z,
        );
      }
      if (prop.cooldown > 0) continue;

      if (bestTarget) {
        prop.cooldown = 0.6;
        ctx.world.events.emit('combat:tracer', {
          from: { x: prop.position.x, y: prop.position.y + 0.9, z: prop.position.z },
          to: { x: bestTarget.position.x, y: bestTarget.position.y + 0.9, z: bestTarget.position.z },
        });
        applyDamage(ctx.world, bestTarget, 32, prop.id, 'blue');
        if (!bestTarget.alive) {
          this.gold += 18;
        }
      }
    }

    ctx.world.hud.resources = this.gold;
    ctx.world.hud.baseHealth = this.baseHealth;
    ctx.world.hud.waveNumber = this.wave;
    ctx.world.hud.totalWaves = this.totalWaves;
  }

  onEvent(_event: EngineEvent): void {}
  dispose(): void {}
}
