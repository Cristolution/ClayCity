import { defaultRegistry } from '../../core/data_registry.ts';
import type { GameContext, GameMode } from '../../core/game_mode.ts';
import { distXZ } from '../../core/math.ts';
import type { EngineEvent, GameModeManifest, Vec3 } from '../../core/types.ts';
import { stepAIActor } from '../../sim/ai.ts';
import { stepActorCombat, stepProjectiles } from '../../sim/combat.ts';
import { stepCharacterController } from '../../sim/controller.ts';
import { getNavGrid, NavGrid } from '../../sim/nav.ts';

export class CtfGameMode implements GameMode {
  readonly manifest: GameModeManifest = defaultRegistry.getGame('ctf')!;

  private nav!: NavGrid;
  private blueBase: Vec3 = { x: 4, y: 0, z: 14 };
  private redBase: Vec3 = { x: 23, y: 0, z: 14 };
  private blueFlagId = '';
  private redFlagId = '';
  private scoreBlue = 0;
  private scoreRed = 0;
  private timeLeft = 240;
  private ended = false;

  init(ctx: GameContext): void {
    this.nav = getNavGrid(ctx.world);
    this.scoreBlue = 0;
    this.scoreRed = 0;
    this.timeLeft = 240;
    this.ended = false;

    const zA = ctx.world.zones.find((z) => z.kind === 'flag_a' || z.kind === 'spawn_a') ?? { x: 4, y: 0, z: 14 };
    const zB = ctx.world.zones.find((z) => z.kind === 'flag_b' || z.kind === 'spawn_b') ?? { x: ctx.world.grid.width - 4, y: 0, z: 14 };
    this.blueBase = { x: zA.x, y: ctx.findSafeGroundY(zA.x, zA.z), z: zA.z };
    this.redBase = { x: zB.x, y: ctx.findSafeGroundY(zB.x, zB.z), z: zB.z };

    this.blueFlagId = ctx.world.spawnProp({ kind: 'flag', position: { ...this.blueBase }, team: 'blue' }).id;
    this.redFlagId = ctx.world.spawnProp({ kind: 'flag', position: { ...this.redBase }, team: 'red' }).id;

    ctx.world.spawnActor({
      isPlayer: true,
      characterId: ctx.playerCharacterId,
      team: 'blue',
      aiRole: 'none',
      position: { x: this.blueBase.x + 1.2, y: this.blueBase.y, z: this.blueBase.z },
      gearIds: ['shotgun', 'ak_rifle', 'pistol', 'grenade'],
    });

    for (let i = 0; i < 2; i++) {
      const ally = ctx.world.spawnActor({
        isPlayer: false,
        characterId: 'clay_runner',
        team: 'blue',
        aiRole: 'attacker',
        position: { x: this.blueBase.x + 1, y: this.blueBase.y, z: this.blueBase.z + (i === 0 ? -2 : 2) },
        gearIds: ['ak_rifle'],
      });
      ally.aiTargetPos = { ...this.redBase };
    }

    for (let i = 0; i < 3; i++) {
      const enemy = ctx.world.spawnActor({
        isPlayer: false,
        characterId: 'clay_knight',
        team: 'red',
        aiRole: 'defender',
        position: { x: this.redBase.x - 1, y: this.redBase.y, z: this.redBase.z + (i - 1) * 2 },
        gearIds: [i === 1 ? 'shotgun' : 'ak_rifle'],
      });
      enemy.aiTargetPos = { ...this.blueBase };
    }

    const midX = (this.blueBase.x + this.redBase.x) * 0.5;
    const midZ = (this.blueBase.z + this.redBase.z) * 0.5;
    for (const dz of [-3.5, 3.5]) {
      const cz = Math.max(2, Math.min(ctx.world.grid.depth - 2, midZ + dz));
      ctx.world.spawnProp({
        kind: 'crate',
        position: { x: midX, y: ctx.findSafeGroundY(midX, cz), z: cz },
        value: 35,
        timer: 0,
      });
    }

    ctx.world.hud = {
      timerSeconds: this.timeLeft,
      scoreBlue: 0,
      scoreRed: 0,
      subStatus: 'Capture Red Flag 3 times · 1–4 Weapons · Right-Click Aim',
      objective: { label: 'Red Flag', position: { ...this.redBase, y: this.redBase.y + 2.4 }, active: true },
    };
  }

  update(dt: number, ctx: GameContext): void {
    const cmd = ctx.getInput();
    const player = ctx.world.getPlayerActor();
    if (player) {
      stepCharacterController(ctx.world, player, cmd, dt, true);
      stepActorCombat(ctx.world, player, cmd, dt);
    }

    for (const p of ctx.world.props) {
      if (p.kind !== 'crate') continue;
      if (!p.active) {
        p.timer = Math.max(0, (p.timer ?? 0) - dt);
        if (p.timer === 0) p.active = true;
        continue;
      }
      if (player && player.alive && distXZ(player.position, p.position) < 1.35) {
        p.active = false;
        p.timer = 12;
        player.health = Math.min(player.maxHealth, player.health + p.value);
        const gId = player.gearIds[player.activeGearIndex % Math.max(1, player.gearIds.length)];
        player.ammoInMag = defaultRegistry.getGear(gId)?.magSize ?? 6;
        player.reloadingTimer = 0;
      }
    }

    const blueFlag = ctx.world.props.find((p) => p.id === this.blueFlagId)!;
    const redFlag = ctx.world.props.find((p) => p.id === this.redFlagId)!;

    for (const a of ctx.world.actors) {
      if (!a.alive) {
        a.respawnTimer -= dt;
        if (a.respawnTimer <= 0 && !this.ended) {
          const base = a.team === 'blue' ? this.blueBase : this.redBase;
          a.position = { x: base.x, y: base.y, z: base.z };
          a.health = a.maxHealth;
          a.alive = true;
          a.reloadingTimer = 0;
          const gId = a.gearIds[a.activeGearIndex % Math.max(1, a.gearIds.length)];
          a.ammoInMag = defaultRegistry.getGear(gId)?.magSize ?? 30;
        }
        continue;
      }
      if (!a.isPlayer) stepAIActor(ctx.world, this.nav, a, dt);

      // Carry & return logic
      if (a.team === 'blue') {
        if (!a.hasFlagTeam && redFlag.active && distXZ(a.position, redFlag.position) < 1.8) {
          a.hasFlagTeam = 'red';
          redFlag.active = false;
        }
        if (a.hasFlagTeam === 'red' && distXZ(a.position, this.blueBase) < 2.2) {
          a.hasFlagTeam = null;
          redFlag.position = { ...this.redBase };
          redFlag.active = true;
          this.scoreBlue++;
        }
      } else if (a.team === 'red') {
        if (!a.hasFlagTeam && blueFlag.active && distXZ(a.position, blueFlag.position) < 1.8) {
          a.hasFlagTeam = 'blue';
          blueFlag.active = false;
        }
        if (a.hasFlagTeam === 'blue' && distXZ(a.position, this.redBase) < 2.2) {
          a.hasFlagTeam = null;
          blueFlag.position = { ...this.blueBase };
          blueFlag.active = true;
          this.scoreRed++;
        }
      }
    }

    stepProjectiles(ctx.world, dt);

    if (!this.ended) {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.scoreBlue >= 3 || this.scoreRed >= 3 || this.timeLeft === 0) {
        this.ended = true;
        ctx.world.hud.statusBanner = this.scoreBlue >= this.scoreRed ? 'Blue Captures Victory' : 'Red Wins Match';
      }
    }

    const carrying = player?.hasFlagTeam === 'red';
    ctx.world.hud.timerSeconds = this.timeLeft;
    ctx.world.hud.scoreBlue = this.scoreBlue;
    ctx.world.hud.scoreRed = this.scoreRed;
    ctx.world.hud.objective = carrying
      ? { label: 'Return Flag', position: { ...this.blueBase, y: this.blueBase.y + 2.4 }, active: true }
      : { label: 'Red Flag', position: { ...redFlag.position, y: redFlag.position.y + 2.4 }, active: true };
  }

  onEvent(event: EngineEvent, ctx: GameContext): void {
    if (event.type === 'actor:killed') {
      const target = ctx.world.actors.find((a) => a.id === event.payload?.targetId);
      if (target) {
        target.respawnTimer = 3.5;
        if (target.hasFlagTeam) {
          const flag = ctx.world.props.find((p) => p.kind === 'flag' && p.team === target.hasFlagTeam);
          if (flag) {
            flag.position = target.hasFlagTeam === 'blue' ? { ...this.blueBase } : { ...this.redBase };
            flag.active = true;
          }
          target.hasFlagTeam = null;
        }
      }
    }
  }

  dispose(): void {}
}
