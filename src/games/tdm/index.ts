import { defaultRegistry } from '../../core/data_registry.ts';
import type { GameContext, GameMode } from '../../core/game_mode.ts';
import { distXZ } from '../../core/math.ts';
import type { EngineEvent, GameModeManifest, Vec3 } from '../../core/types.ts';
import { stepAIActor } from '../../sim/ai.ts';
import { stepActorCombat, stepProjectiles } from '../../sim/combat.ts';
import { stepCharacterController } from '../../sim/controller.ts';
import { getNavGrid, NavGrid } from '../../sim/nav.ts';

export class TdmGameMode implements GameMode {
  readonly manifest: GameModeManifest = defaultRegistry.getGame('tdm')!;

  private nav!: NavGrid;
  private spawnBlue: Vec3 = { x: 13, y: 0, z: 24 };
  private spawnRed: Vec3 = { x: 13, y: 5, z: 4 };
  private scoreBlue = 0;
  private scoreRed = 0;
  private timeLeft = 180;
  private targetScore = 15;
  private ended = false;

  init(ctx: GameContext): void {
    this.nav = getNavGrid(ctx.world);
    this.scoreBlue = 0;
    this.scoreRed = 0;
    this.timeLeft = 180;
    this.ended = false;

    const zA = ctx.world.zones.find((z) => z.kind === 'spawn_a') ?? { x: ctx.world.grid.width * 0.5, y: 0, z: ctx.world.grid.depth - 3 };
    const zB = ctx.world.zones.find((z) => z.kind === 'spawn_b') ?? { x: ctx.world.grid.width * 0.5, y: 0, z: 3 };
    this.spawnBlue = { x: zA.x, y: ctx.findSafeGroundY(zA.x, zA.z), z: zA.z };
    this.spawnRed = { x: zB.x, y: ctx.findSafeGroundY(zB.x, zB.z), z: zB.z };

    ctx.world.spawnActor({
      isPlayer: true,
      characterId: ctx.playerCharacterId,
      team: 'blue',
      aiRole: 'none',
      position: { ...this.spawnBlue },
      yaw: Math.PI,
      gearIds: ['ak_rifle', 'shotgun', 'sniper', 'pistol'],
    });

    const aiLoadouts = ['ak_rifle', 'shotgun', 'pistol'];
    for (let i = 0; i < 3; i++) {
      ctx.world.spawnActor({
        isPlayer: false,
        characterId: 'astronaut',
        team: 'blue',
        aiRole: 'attacker',
        position: { x: this.spawnBlue.x + (i - 1) * 1.6, y: this.spawnBlue.y, z: this.spawnBlue.z },
        gearIds: [aiLoadouts[i % aiLoadouts.length]],
      });
    }

    for (let i = 0; i < 4; i++) {
      ctx.world.spawnActor({
        isPlayer: false,
        characterId: 'clay_knight',
        team: 'red',
        aiRole: 'defender',
        position: { x: this.spawnRed.x + (i - 1.5) * 1.6, y: this.spawnRed.y, z: this.spawnRed.z },
        gearIds: [aiLoadouts[(i + 1) % aiLoadouts.length]],
      });
    }

    // Mid-arena supply & medkit crates
    const midX = ctx.world.grid.width * 0.5;
    const midZ = ctx.world.grid.depth * 0.5;
    const crateOffsets = [
      { dx: -4.5, dz: 0 },
      { dx: 4.5, dz: 0 },
      { dx: 0, dz: -4.5 },
      { dx: 0, dz: 4.5 },
    ];
    for (const off of crateOffsets) {
      const cx = Math.max(2, Math.min(ctx.world.grid.width - 2, midX + off.dx));
      const cz = Math.max(2, Math.min(ctx.world.grid.depth - 2, midZ + off.dz));
      ctx.world.spawnProp({
        kind: 'crate',
        position: { x: cx, y: ctx.findSafeGroundY(cx, cz), z: cz },
        value: 35,
        timer: 0,
      });
    }

    ctx.world.hud = {
      timerSeconds: this.timeLeft,
      scoreBlue: 0,
      scoreRed: 0,
      subStatus: 'First to 15 eliminations · 1–4 Weapons · Right-Click Aim · R Reload',
    };
  }

  update(dt: number, ctx: GameContext): void {
    const cmd = ctx.getInput();
    const player = ctx.world.getPlayerActor();
    if (player) {
      stepCharacterController(ctx.world, player, cmd, dt, true);
      stepActorCombat(ctx.world, player, cmd, dt);
    }

    // Supply crate healing, mag refill & respawn timers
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
        const activeGearId = player.gearIds[player.activeGearIndex % Math.max(1, player.gearIds.length)];
        const magSize = defaultRegistry.getGear(activeGearId)?.magSize ?? 30;
        player.ammoInMag = magSize;
        player.reloadingTimer = 0;
      }
    }

    for (const a of ctx.world.actors) {
      if (!a.alive) {
        a.respawnTimer -= dt;
        if (a.respawnTimer <= 0 && !this.ended) {
          const base = a.team === 'blue' ? this.spawnBlue : this.spawnRed;
          a.position = {
            x: base.x + (ctx.world.rng.next() - 0.5) * 2.5,
            y: base.y,
            z: base.z + (ctx.world.rng.next() - 0.5) * 2.5,
          };
          a.health = a.maxHealth;
          a.alive = true;
          a.reloadingTimer = 0;
          const gId = a.gearIds[a.activeGearIndex % Math.max(1, a.gearIds.length)];
          a.ammoInMag = defaultRegistry.getGear(gId)?.magSize ?? 30;
        }
        continue;
      }
      if (!a.isPlayer) stepAIActor(ctx.world, this.nav, a, dt);
    }
    stepProjectiles(ctx.world, dt);

    if (!this.ended) {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.scoreBlue >= this.targetScore || this.scoreRed >= this.targetScore || this.timeLeft === 0) {
        this.ended = true;
        ctx.world.hud.statusBanner = this.scoreBlue >= this.scoreRed ? 'Blue Team Wins' : 'Red Team Wins';
      }
    }

    ctx.world.hud.timerSeconds = this.timeLeft;
    ctx.world.hud.scoreBlue = this.scoreBlue;
    ctx.world.hud.scoreRed = this.scoreRed;
  }

  onEvent(event: EngineEvent, ctx: GameContext): void {
    if (event.type === 'actor:killed') {
      const targetId = event.payload?.targetId as string | undefined;
      const target = ctx.world.actors.find((a) => a.id === targetId);
      if (target) target.respawnTimer = 3.0;
      const targetTeam = event.payload?.targetTeam;
      if (targetTeam === 'red') this.scoreBlue++;
      else if (targetTeam === 'blue') this.scoreRed++;
    }
  }

  dispose(): void {}
}
