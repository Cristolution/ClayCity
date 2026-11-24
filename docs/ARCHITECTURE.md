# Clay Engine — Architecture

## 1. Design Philosophy

**Clay Engine** is a data-driven, deterministic 3D game engine built in strict TypeScript + Vite + Three.js. The engine is the primary product; every game is a thin **rules module** (`< 500` lines) that declares a manifest and reacts to simulation events without ever modifying core engine systems.

```
Game = World Source (Place / Generator + Seed)
     + Content Set (Tiles, Characters, Vehicles, Gear, Moves)
     + Rules Module (init / update / onEvent / dispose)
     + Camera & Input Profile
     + HUD Widget Set
```

## 2. Layer Separation (Godot 4 Portability)

To keep simulation deterministic, headless-testable, and trivially portable to Godot 4 (Appendix A):

1. **`/src/core`** (Pure TS, zero DOM/Three imports):
   - Fixed-timestep simulation loop (`dt = 1/60`s, accumulator with spiral-of-death clamp).
   - `SeededRNG` (Mulberry32 + string seed hashing; `Math.random` is banned across `core`, `sim`, `gen`).
   - Typed `EventBus` (`tile:placed`, `actor:damaged`, `actor:killed`, `zone:entered`, `checkpoint:reached`, `wave:cleared`, `round:ended`, etc.).
   - `WorldState` (serializable entities, voxel/tile grid map, zones, splines, actors, vehicles, projectiles, crates, towers).
   - `Serialization` (versioned JSON Place & Save schema v1 with round-trip validation).
   - `DataRegistry` (loads & validates `/data/*.json` content definitions).

2. **`/src/sim`** (Pure TS, zero DOM/Three imports):
   - **Collision & Physics (`physics.ts`)**: Grid-accelerated spatial queries (`TileWorld` height/walkability/solid AABB lookup), swept sphere/capsule vs tile-grid resolution, stair auto-stepping (`<= 0.55 m`), raycasting against tiles & actors.
   - **Character Controller (`controller.ts`)**: GTA-style weighty locomotion with acceleration/deceleration curves, turn-in-place smoothing, camera-relative strafing, walk/run/sprint, crouch, jump with coyote time (`0.12 s`) and jump input buffer (`0.12 s`), automatic ledge mantle/vault (`1.0–2.0 m`), and ladder climbing.
   - **Moves System (`moves.ts`)**: Data-driven move state machine (front flip, back flip, slide, roll, dive, parkour vault, melee swing, aim/shoot, reload, emote) with cooldowns, stamina/impulse curves, and animation tags.
   - **Navigation & AI (`nav.ts`, `ai.ts`)**: Derived 2D/multi-floor nav-grid with step/stair/ladder links, A* pathfinder, BFS flow fields for crowds, and data-driven AI role behaviours (`police_chaser`, `patrol`, `defender`, `attacker`, `td_creep`, `rts_worker`, `rts_soldier`, `racer`, `enemy_tank`, `gladiator`).
   - **Combat (`combat.ts`)**: Hitscan rays, physical/ricochet projectiles, melee arc sweeps, grenades/bombs, team damage rules, health & armor, knockback.
   - **Vehicles (`vehicle.ts`)**: Arcade Motorcycle, Car, and Tank physics sharing the same tile collision world, with seat mount/dismount and drift/boost curves.

3. **`/src/gen`** (Pure TS, zero DOM/Three imports):
   - **WFC (`wfc.ts`)**: Socket-based Wave Function Collapse with minimum-entropy selection, contradiction backtracking, and deterministic fallback.
   - **MarkovJunior (`markov.ts`)**: From-scratch pattern-rewrite engine operating on 2D/3D integer grids (`[pattern -> replacement]` rulesets applied sequentially/randomly with seed) for streets, terraces, rooms, and prop scattering.
   - **Constraints (`constraints.ts`)**: Pre-authored fixed cells, spline/path corridors (roads, TD lanes, parkour routes), open zone footprints (Spawn A/B, Bomb Sites, Bases), height profiles (`flat`, `terraced`, `hillside`), and district density masks.
   - **Validator (`validator.ts`)**: Flood-fill / nav-reachability verification ensuring every spawn, zone, and objective is mutually reachable; retries with derived seed (`seed + attempt * 7919`) up to N attempts if disconnected.
   - **World Generator (`world_gen.ts`)**: Compiles a `PlaceDefinition` + `GeneratorPreset` + `seed` into a deterministic `GeneratedWorld` (`tiles`, `zones`, `paths`, `spawns`, `crates`, `navGrid`).

4. **`/src/input`** (Browser input -> Pure `InputFrame` commands):
   - Maps Keyboard+Mouse, Gamepad API, and Touch Virtual Sticks into abstract `Action` states and edge triggers (`Move`, `Look`, `Jump`, `Sprint`, `Crouch`, `Fire`, `Aim`, `Interact`, `MoveAbility1..3`, `CameraCycle`, `Pause`, `Select`, `Command`, `PlaceTile`, `RemoveTile`, `RotateTile`).
   - Produces deterministic `InputCommand` frames for the multiplayer seam.

5. **`/src/render`** (Three.js presentation layer only):
   - Reads `WorldState` snapshots and renders via `InstancedMesh` chunking (`tile_mesher.ts`), procedural articulated character rigs (`character_mesh.ts`), procedural vehicles (`vehicle_mesh.ts`), weapons (`gear_mesh.ts`), props (`prop_mesh.ts`), and `CameraRig` (`camera_rig.ts`) supporting all 4 camera modes with smooth damping and spring-arm wall collision.
   - Includes `isSoftwareGl` detection and `afterDraw` pacing for headless/software WebGL stability while targeting 120 fps on hardware GPUs.

6. **`/src/ui`** (React + Tailwind Clay UI Kit):
   - Pure presentation + user intent dispatch (`HomeMenu`, `Catalog` with live 3D `PreviewViewport`, `Editor`, `HUD`).
   - Zero game-specific logic hardcoded into HUD/menus; widgets are enabled declaratively by `GameModeManifest.hudWidgets`.

7. **`/src/games`** (Thin rules modules `< 500` LOC each):
   - `creative`, `parkour`, `escape`, `racing`, `tower_defense`, `rts`, `tdm`, `ctf`, `bomb`, `tank`, `survival`, `gladiator`.
   - Registered in `/src/games/registry.ts`. Adding a 13th game (e.g. Flight or Ships) requires only adding a new folder + registering it, with zero edits to `core`, `sim`, `gen`, `render`, or `ui`.

## 3. Data Directory (`/data`)

All content definitions live as structured JSON files under `/data/`:
- `/data/tiles/tiles.json` — 16 tile definitions (Block, Window, Door, Arch, Stairs, Ladder, Railing, Roof Slab, Ground, Road Straight/Corner/T/Cross, Wall, Tower Pad, Obstacle) with sockets, collision shapes, and tags.
- `/data/characters/characters.json` — Clay Runner, Astronaut, Clay Knight, Tin Robot (body ratios, armor/hat/plume/tabard parts, default moves, speed multipliers).
- `/data/vehicles/vehicles.json` — Motorcycle, Car, Tank (dimensions, handling stats, seats, camera distance).
- `/data/gear/gear.json` — AK Rifle, Marksman Sniper, Pump Shotgun, Service Pistol, Clay Broadsword, Frag Grenade / Satchel Bomb.
- `/data/moves/moves.json` — Front Flip, Back Flip, Power Slide, Combat Roll, Dive, Parkour Vault, Melee Swing, Emote Wave.
- `/data/generators/generators.json` — CityGrowth, MarketTerraces, RoadFirstCity, ArenaSymmetric, LaneMap, OpenSurvivalField, Flat.
- `/data/places/places.json` — All 12 signature Places from the reference (`Old Kiln`, `Dry Canal`, `Market Steps`, `Salt Works`, `Bell Hill`, `Olive Press`, `Twin Wells`, `Old Town Ring`, `Harbour Loop`, `Summit Climb`, `Market Run`, `Cliff Road`).
- `/data/games/games.json` — Metadata, default place, allowed cameras, input profile, and HUD widget declarations for all 12 modes.
- `/data/input/profiles.json` — Shooter, Parkour, Vehicle, Creative, RTS, TopDown action bindings.

## 4. Multiplayer Seam

- `SimulationEngine.step(dt, commands: PlayerCommand[])` is strictly deterministic: given identical initial `seed`, `Place`, and `PlayerCommand[]` stream, the resulting `WorldState` hash is identical across runs.
- World state supports `serializeState()` / `deserializeState()` for future lockstep or snapshot replication.
