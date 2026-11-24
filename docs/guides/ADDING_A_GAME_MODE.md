# How to Add a New Game Mode

Every game in Clay Engine is a thin rules module (`src/games/<mode_id>/index.ts`) implementing `GameMode` plus a JSON manifest entry in `/data/games/games.json`.

---

## Step 1: Register the Mode ID & Manifest in `/data/games/games.json`

Add a new object to `/data/games/games.json`:

```json
{
  "id": "conquest",
  "name": "Conquest",
  "category": "Shooter",
  "summary": "Capture and hold three clay control points against Red squads.",
  "defaultPlaceId": "market_steps",
  "defaultCharacterId": "clay_knight",
  "defaultGearIds": ["ak_rifle", "pistol", "grenade"],
  "defaultCamera": "isometric",
  "allowedCameras": ["isometric", "third_person", "first_person", "overview"],
  "inputProfile": "shooter",
  "hudWidgets": [
    "health",
    "ammo",
    "scoreboard",
    "minimap",
    "objective_marker",
    "crosshair"
  ]
}
```

### Available `hudWidgets`
Declare only what your mode uses (see `HudWidgetId` in `src/core/types.ts`):
- `timer` — Top-center stopwatch + `bestTimeSeconds`
- `scoreboard` — Blue vs Red score card (`hud.scoreBlue`, `hud.scoreRed`)
- `minimap` — Top-right rotating circular radar
- `objective_marker` — 3D projected chevron + meter distance (`hud.objective`)
- `health` — Bottom HP badge
- `ammo` — Active weapon name & ammo count / reloading
- `wave_counter` — Wave/round counter (`hud.waveNumber`, `hud.totalWaves`)
- `resources` — Supply `$` (`hud.resources`), `baseHealth`, or `blueHqHp`/`enemyHqHp`
- `wanted_level` — Star rating (`hud.wantedLevel`)
- `lap_counter` — Lap, race rank, and boost % (`hud.lap`, `hud.positionRank`, `hud.boostPct`)
- `crosshair` — Center reticle
- `moves_bar` — Controls hint strip for parkour/action moves
- `rts_panel` — Generals unit/building command bar
- `build_palette` — Creative tile hotbar

### Available `inputProfile`s (`/data/input/profiles.json`)
- `parkour` — Character movement + `Z`/`X` flips + `Space` vault + `Q`/`E` camera rotate
- `shooter` — Pointer lock recommended + fire/aim/reload + `Z`/`X` moves + `Q`/`E` camera rotate
- `vehicle` — Arcade steering/throttle/boost + `Q`/`E` camera rotate
- `creative` — Cursor ray tile placement/removal + `R` rotate
- `rts` — Camera pan + LMB select/build + RMB squad orders + `Q`/`E` camera rotate
- `topdown` — Tower placement + camera pan + `Q`/`E` camera rotate

---

## Step 2: Create `src/games/<mode_id>/index.ts`

Implement `GameMode` (`init`, `update`, `onEvent`, `dispose`) using pure simulation helpers from `src/sim/`.

```ts
import { defaultRegistry } from '../../core/data_registry.ts';
import type { GameContext, GameMode } from '../../core/game_mode.ts';
import type { EngineEvent, GameModeManifest } from '../../core/types.ts';
import { stepAIActor } from '../../sim/ai.ts';
import { stepActorCombat, stepProjectiles } from '../../sim/combat.ts';
import { stepCharacterController } from '../../sim/controller.ts';
import { NavGrid } from '../../sim/nav.ts';

export class ConquestGameMode implements GameMode {
  readonly manifest: GameModeManifest = defaultRegistry.getGame('conquest')!;
  private nav!: NavGrid;
  private ended = false;

  init(ctx: GameContext): void {
    this.nav = new NavGrid(ctx.world);
    this.ended = false;

    const spawnA = ctx.world.zones.find((z) => z.kind === 'spawn_a') ?? {
      x: 6,
      y: 0,
      z: ctx.world.grid.depth - 6,
    };

    ctx.world.spawnActor({
      isPlayer: true,
      characterId: ctx.playerCharacterId,
      team: 'blue',
      aiRole: 'none',
      position: { x: spawnA.x, y: ctx.findSafeGroundY(spawnA.x, spawnA.z), z: spawnA.z },
      yaw: Math.PI,
      gearIds: this.manifest.defaultGearIds,
    });

    ctx.world.hud = {
      scoreBlue: 0,
      scoreRed: 0,
      subStatus: 'Hold Zone A & Zone B · Q/E Rotate Cam',
    };
  }

  update(dt: number, ctx: GameContext): void {
    const cmd = ctx.getInput();
    const player = ctx.world.getPlayerActor();

    if (player && player.alive) {
      stepCharacterController(ctx.world, player, cmd, dt, true);
      stepActorCombat(ctx.world, player, cmd, dt);
    }

    for (const actor of ctx.world.actors) {
      if (!actor.isPlayer && actor.alive) {
        stepAIActor(ctx.world, this.nav, actor, dt);
      }
    }

    stepProjectiles(ctx.world, dt);
  }

  onEvent(event: EngineEvent, ctx: GameContext): void {
    if (event.type === 'actor:killed' && !this.ended) {
      // Handle scoring or respawns
    }
  }

  dispose(): void {}
}
```

### Key `GameContext` Helpers
- `ctx.world`: Current `WorldState` (actors, vehicles, projectiles, props, grid, zones, paths, `rng`, `events`, `hud`).
- `ctx.findSafeGroundY(x, z)`: Returns highest walkable surface Y at `(x, z)` so spawns never clip underground.
- `ctx.raycastTile(origin, dir, maxDist)`: Grid DDA raycast used for placement, RTS clicks, and line-of-sight.
- `ctx.getBestTime(key)` / `ctx.saveBestTime(key, sec)`: Local persistence for timed modes.

---

## Step 3: Register in `src/games/registry.ts`

Open `src/games/registry.ts`, import your mode class, and add it to the `switch` statement inside `createGameMode(gameId)`.

---

## Step 4: Verify

Run `npx tsx tools/validate_data.ts && npm run test` — the existing test `"Every registered game mode initializes and steps cleanly without rendering"` automatically tests every game registered in `games.json`!
