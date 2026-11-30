import { defaultRegistry } from '../../core/data_registry.ts';
import type { GameContext, GameMode } from '../../core/game_mode.ts';
import { distXZ } from '../../core/math.ts';
import type { EngineEvent, GameModeManifest, Vec3 } from '../../core/types.ts';
import { stepAIActor } from '../../sim/ai.ts';
import { stepActorCombat, stepProjectiles } from '../../sim/combat.ts';
import { stepCharacterController } from '../../sim/controller.ts';
import { getNavGrid, NavGrid } from '../../sim/nav.ts';

export class BombGameMode implements GameMode {
  readonly manifest: GameModeManifest = defaultRegistry.getGame('bomb')!;

  private nav!: NavGrid;
  private zoneA: Vec3 = { x: 5, y: 3, z: 15 };
  private zoneB: Vec3 = { x: 21, y: 4, z: 9 };
  private spawnBlue: Vec3 = { x: 13, y: 0, z: 25 };
  private spawnRed: Vec3 = { x: 13, y: 5, z: 3 };
  private round = 1;
  private scoreBlue = 0;
  private scoreRed = 0;
  private roundTimer = 75;
  private bombPlanted = false;
  private bombTimer = 32;
  private bombPropId: string | null = null;
  private roundEndCooldown = 0;
  private matchEnded = false;

  init(ctx: GameContext): void {
    this.nav = getNavGrid(ctx.world);
    this.round = 1;
    this.scoreBlue = 0;
    this.scoreRed = 0;
    this.matchEnded = false;

    const sA = ctx.world.zones.find((z) => z.kind === 'spawn_a') ?? { x: 13, y: 0, z: 25 };
    const sB = ctx.world.zones.find((z) => z.kind === 'spawn_b') ?? { x: 13, y: 5, z: 3 };
    const zA = ctx.world.zones.find((z) => z.kind === 'zone_a') ?? { x: 5, y: 3, z: 15 };
    const zB = ctx.world.zones.find((z) => z.kind === 'zone_b') ?? { x: 21, y: 4, z: 9 };

    this.spawnBlue = { x: sA.x, y: ctx.findSafeGroundY(sA.x, sA.z), z: sA.z };
    this.spawnRed = { x: sB.x, y: ctx.findSafeGroundY(sB.x, sB.z), z: sB.z };
    this.zoneA = { x: zA.x, y: ctx.findSafeGroundY(zA.x, zA.z), z: zA.z };
    this.zoneB = { x: zB.x, y: ctx.findSafeGroundY(zB.x, zB.z), z: zB.z };

    this.startRound(ctx);
  }

  private startRound(ctx: GameContext): void {
    ctx.world.actors = [];
    ctx.world.props = [];
    ctx.world.projectiles = [];
    this.bombPlanted = false;
    this.bombTimer = 32;
    this.roundTimer = 75;
    this.bombPropId = null;
    this.roundEndCooldown = 0;

    ctx.world.spawnProp({ kind: 'checkpoint', position: this.zoneA });
    ctx.world.spawnProp({ kind: 'checkpoint', position: this.zoneB });

    ctx.world.spawnActor({
      isPlayer: true,
      characterId: ctx.playerCharacterId,
      team: 'blue',
      aiRole: 'none',
      position: { ...this.spawnBlue },
      yaw: Math.PI,
      gearIds: ['ak_rifle', 'sniper', 'pistol', 'grenade'],
    });

    for (let i = 0; i < 2; i++) {
      ctx.world.spawnActor({
        isPlayer: false,
        characterId: 'clay_runner',
        team: 'blue',
        aiRole: 'attacker',
        position: { x: this.spawnBlue.x + (i === 0 ? -1.8 : 1.8), y: this.spawnBlue.y, z: this.spawnBlue.z },
        gearIds: ['ak_rifle'],
      });
    }

    for (let i = 0; i < 3; i++) {
      const def = ctx.world.spawnActor({
        isPlayer: false,
        characterId: 'clay_knight',
        team: 'red',
        aiRole: 'defender',
        position: { x: this.spawnRed.x + (i - 1) * 2, y: this.spawnRed.y, z: this.spawnRed.z },
        gearIds: [i === 1 ? 'shotgun' : 'ak_rifle'],
      });
      def.aiTargetPos = i === 0 ? { ...this.zoneA } : { ...this.zoneB };
    }

    for (const site of [this.zoneA, this.zoneB]) {
      const cx = Math.max(2, Math.min(ctx.world.grid.width - 2, site.x + (site === this.zoneA ? 2 : -2)));
      ctx.world.spawnProp({
        kind: 'crate',
        position: { x: cx, y: ctx.findSafeGroundY(cx, site.z), z: site.z },
        value: 30,
      });
    }

    ctx.world.hud = {
      roundNumber: this.round,
      roundPhase: 'Plant at Site A or B (Press F)',
      scoreBlue: this.scoreBlue,
      scoreRed: this.scoreRed,
      timerSeconds: this.roundTimer,
      subStatus: 'Reach Site A or B and press F to plant · 1–4 Weapons',
      objective: { label: 'Site A', position: { ...this.zoneA, y: this.zoneA.y + 2.2 }, active: true },
      extraObjectives: [{ label: 'Site B', position: { ...this.zoneB, y: this.zoneB.y + 2.2 }, active: true }],
    };
  }

  private finishRound(ctx: GameContext, blueWon: boolean, msg: string): void {
    if (blueWon) this.scoreBlue++;
    else this.scoreRed++;
    ctx.world.hud.scoreBlue = this.scoreBlue;
    ctx.world.hud.scoreRed = this.scoreRed;
    if (this.scoreBlue >= 3 || this.scoreRed >= 3) {
      this.matchEnded = true;
      ctx.world.hud.statusBanner = this.scoreBlue >= 3 ? 'Match Victory · Attackers Win' : 'Match Defeat · Defenders Win';
      ctx.world.hud.subStatus = `${msg} (${this.scoreBlue} - ${this.scoreRed})`;
    } else {
      ctx.world.hud.statusBanner = msg;
      this.roundEndCooldown = 2.8;
    }
  }

  update(dt: number, ctx: GameContext): void {
    if (this.matchEnded) return;

    if (this.roundEndCooldown > 0) {
      this.roundEndCooldown -= dt;
      if (this.roundEndCooldown <= 0) {
        this.round++;
        this.startRound(ctx);
      }
      return;
    }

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
          player.ammoInMag = defaultRegistry.getGear(gId)?.magSize ?? 30;
          player.reloadingTimer = 0;
        }
      }

      const atA = distXZ(player.position, this.zoneA) < 3.0;
      const atB = distXZ(player.position, this.zoneB) < 3.0;
      if (!this.bombPlanted) {
        if (atA || atB) {
          ctx.world.hud.subStatus = `Inside ${atA ? 'Site A' : 'Site B'} · Press F to Plant!`;
        }
        if (cmd.interactPressed && (atA || atB)) {
          this.bombPlanted = true;
          const pos = atA ? this.zoneA : this.zoneB;
          this.bombPropId = ctx.world.spawnProp({ kind: 'bomb_planted', position: { ...pos } }).id;
          ctx.world.hud.roundPhase = 'Bomb Planted · Protect Site';
          ctx.world.hud.subStatus = 'Defend planted charge until detonation!';
          for (const a of ctx.world.actors) {
            if (a.team === 'red' && a.alive) {
              a.aiTargetPos = { ...pos };
              a.aiPath = undefined;
            }
          }
        }
      }
    }

    for (const a of ctx.world.actors) {
      if (!a.isPlayer && a.alive) stepAIActor(ctx.world, this.nav, a, dt);
    }
    stepProjectiles(ctx.world, dt);

    const blueAlive = ctx.world.actors.filter((a) => a.team === 'blue' && a.alive).length;
    const redAlive = ctx.world.actors.filter((a) => a.team === 'red' && a.alive).length;
    if (!this.bombPlanted && player && distXZ(player.position, this.zoneA) >= 3 && distXZ(player.position, this.zoneB) >= 3) {
      ctx.world.hud.subStatus = `Round ${this.round} · Blue ${blueAlive} vs Red ${redAlive} · Plant at Site A/B (F)`;
    }

    if (this.bombPlanted) {
      this.bombTimer -= dt;
      ctx.world.hud.timerSeconds = Math.max(0, this.bombTimer);
      if (this.bombTimer <= 0) {
        this.finishRound(ctx, true, 'Site Detonated · Blue Wins Round');
        return;
      }
    } else {
      this.roundTimer -= dt;
      ctx.world.hud.timerSeconds = Math.max(0, this.roundTimer);
      if (this.roundTimer <= 0) {
        this.finishRound(ctx, false, 'Time Expired · Red Wins Round');
        return;
      }
    }

    if (redAlive === 0) {
      this.finishRound(ctx, true, 'Defenders Eliminated · Blue Wins Round');
    } else if (blueAlive === 0 && !this.bombPlanted) {
      this.finishRound(ctx, false, 'Attackers Eliminated · Red Wins Round');
    }

    if (this.bombPropId) {
      const bp = ctx.world.props.find((p) => p.id === this.bombPropId);
      if (bp) {
        ctx.world.hud.objective = {
          label: 'Planted Bomb',
          position: { ...bp.position, y: bp.position.y + 1.8 },
          active: true,
        };
      }
    }
  }

  onEvent(_event: EngineEvent): void {}
  dispose(): void {}
}
