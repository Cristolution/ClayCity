# Clay Engine — Reference Games Analysis

1. **Tank Hero** (`com.clapfootgames.tankhero`)
   - *Core Loop*: Top-down / isometric arena tank combat against waves of enemy tanks with distinct firing patterns, using walls for cover and projectile ricochets.
   - *Shared Components*: `Vehicle` (`tank` chassis + rotating turret), `ArenaSymmetric` / `Ruins` tile generator, `combat.ts` bouncing projectiles, `Overview`/`Isometric` camera modes, `nav.ts` AI steering.
   - *Rules Module (`tank`)*. Spawns wave escalations of enemy tanks, tracks player armor/lives, clears stage on wave wipe, awards wave score.

2. **DOKDO** (`com.zzoo.dokdo`)
   - *Core Loop*: Explore an open sea/archipelago, engage enemy vessels with broadside cannons, collect salvage crates, and upgrade vessel stats at ports.
   - *Shared Components*: Open-world chunk streaming, `Vehicle` (`ship` seam in `vehicles.json`), orange salvage crates (`prop_mesh.ts`), projectile combat, `Overview` / `ThirdPerson` camera rig.
   - *Future Rules Module (`naval_raid`)*. Designed cleanly onto our `Vehicle` + `Zone` + `Crate` pickup seams without core engine changes.

3. **RPG Prototype** (`com.abuksigun.rpg_prototype`)
   - *Core Loop*: Third-person action melee/ability combat against roaming enemies across stylized low-poly ruins with dodging, blocking, and loot pickups.
   - *Shared Components*: Shared humanoid skeleton + `Moves` (`roll`, `melee_swing`, `vault`), `Clay Knight` character, `sword` gear, `patrol`/`attacker` AI roles, `ThirdPerson` camera.
   - *Rules Module (`gladiator` / adventure seam)*. Handles round waves, melee hit-stop/knockback scoring, and stamina/health regeneration.

4. **Runner Game** (`com.mgc.runnergame`)
   - *Core Loop*: High-speed rooftop/alleyway parkour traversal chaining jumps, vaults, slides, and climbs to reach a summit or beat a par time.
   - *Shared Components*: `CityGrowth` / `MarketTerraces` generators, `controller.ts` (ledge vault, stair step, coyote time), `Moves` (`front_flip`, `slide`, `roll`), HUD timer + objective distance marker.
   - *Rules Module (`parkour`)*. Manages checkpoint sequence, start trigger, split timer, and `localStorage` best-time persistence.

5. **Isle of Arrows** (`com.gridpop.isleofarrowsandroid`)
   - *Core Loop*: Tactile tile-based tower defense where players expand pathways and place defensive structures on valid pads to stop advancing enemy waves.
   - *Shared Components*: `TileWorld` placement & ghost preview, `LaneMap` generator, `TowerPad` / `Wall` tiles, `td_creep` flow-field AI, `Isometric` camera.
   - *Rules Module (`tower_defense`)*. Manages build currency, wave composition, tower targeting/fire intervals, and base health.

6. **Grass Defense** (`crazygames.com/game/grass-defense-ugy`)
   - *Core Loop*: Dynamic lane/field defense combining player-controlled positioning or squad command with automated turrets holding off escalating enemy swarms.
   - *Shared Components*: `OpenSurvivalField` / `LaneMap` generators, `ai.ts` crowd flow fields, `combat.ts` auto-targeting + player weapon, `HUD` wave/resource widgets.
   - *Rules Module (`tower_defense` & `survival`)*. Supports both stationary tower placement and mobile player defense waves.

7. **ApexDrawn** (`apexdrawn.com`)
   - *Core Loop*: Clean, readable geometric racing and vehicle maneuvering around tight stylized circuits with arcade drift, boost pads, and AI rivals.
   - *Shared Components*: `RoadFirstCity` generator (spline road + city blocks around it), `Vehicle` (`car`, `motorcycle`), `racer` AI waypoint follower, `ThirdPerson` chase camera.
   - *Rules Module (`racing`)*. Handles countdown, lap/checkpoint validation, boost recharge, and race standings.

8. **Human Resistance** (`crazygames.com/game/human-resistance`)
   - *Core Loop*: Isometric/top-down squad & RTS skirmish—select units, command positions, harvest resources, build defenses, and repel hostile waves.
   - *Shared Components*: `nav.ts` A* + multi-unit formation movement, `rts_worker`/`rts_soldier` AI roles, `InputManager` selection box & right-click command actions, `Isometric`/`Overview` cameras.
   - *Rules Module (`rts`)*. Tracks resources, unit production queue, fog-of-war cells, and HQ win/loss state.

9. **Polyfork Agents & Assets** (`polyfork.dev/agents`, `polyfork.dev/assets`)
   - *Core Loop / Pattern*: Modular low-poly procedural asset kits and reusable agent behaviour building blocks sharing consistent scale and palette.
   - *Shared Components*: `/tools` procedural character/tile/prop generators and `/data/*.json` content schemas, plus data-driven `ai.ts` role behaviours.
   - *Architecture Contribution*: Directly inspired our strict 1-meter grid, shared humanoid rig, and zero-code-edit JSON content pipeline.
