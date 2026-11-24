# Clay Engine — Developer Extension Guide & Conventions

Welcome to **Clay Engine**. Everything in the engine is structured so new **game modes**, **weapons/gear**, **acrobatic moves**, **maps/places**, **tiles**, **procedural generators**, **vehicles**, **AI roles**, **shaders**, and **audio/UI features** can be added cleanly without breaking determinism or coupling simulation code to Three.js/DOM.

---

## Guide Directory

| Guide | What it covers |
| --- | --- |
| [`docs/guides/ADDING_A_GAME_MODE.md`](./guides/ADDING_A_GAME_MODE.md) | Creating a 13th+ mode, manifest schema, HUD widgets, EventBus, `registry.ts` |
| [`docs/guides/ADDING_GEAR_AND_MOVES.md`](./guides/ADDING_GEAR_AND_MOVES.md) | Weapons/gear, projectiles, custom 3D gear meshes, acrobatic moves & animations |
| [`docs/guides/ADDING_MAPS_TILES_AND_GENERATORS.md`](./guides/ADDING_MAPS_TILES_AND_GENERATORS.md) | Places, Zones, custom Tiles, WFC/Markov/Procedural Generators, Connectivity Validator |
| [`docs/guides/ADDING_FEATURES_AND_SHADERS.md`](./guides/ADDING_FEATURES_AND_SHADERS.md) | AI roles, Vehicles, RTS/Prop meshes, PBR `onBeforeCompile` shaders, Dark Mode, Audio & Gamepad |
| [`docs/optimization/README.md`](./optimization/README.md) | Performance optimization roadmap & step-by-step Godot 4 conversion guide |

---

## Core Architectural Rules (Must Never Be Broken)

1. **Strict Layer Isolation**:
   - `src/core/`, `src/sim/`, `src/gen/`, `src/games/` MUST NEVER import `three`, `react`, `window`, or `document`.
   - Keep all simulation headless-testable in Node/Vitest (`npm run test`).
2. **Strict Determinism**:
   - `Math.random()` is banned inside `src/core/`, `src/sim/`, `src/gen/`, and `src/games/`.
   - Always use `world.rng.next()`, `world.rng.range(min, max)`, `world.rng.int(min, max)`, or a new `SeededRNG(seed)`.
3. **Coordinate & Facing Conventions**:
   - **1 unit = 1 meter**. Ground plane is `y = 0`, `+Y` is up.
   - **Actor / Vehicle / Camera `yaw`**:
     - `yaw = 0` faces `+Z`.
     - `yaw = Math.PI` faces `-Z`.
     - `forward = (Math.sin(yaw), 0, Math.cos(yaw))`.
     - `right = (-Math.cos(yaw), 0, Math.sin(yaw))`.
   - **Tile `rotY` (`0 | 1 | 2 | 3`)**:
     - `rotY = 0` faces/opens toward `+Z` (e.g., stairs ascend from `+Z` toward `-Z`; doors/windows face `+Z`).
     - Rotates counter-clockwise by `rotY * (Math.PI / 2)` around `+Y`.
4. **Input & Camera Conventions**:
   - `Q` / `E` (and `[` / `]`, Mouse Drag, Gamepad Right Stick) always control **camera rotation (`cameraYaw`)**.
   - `Z` / `X` trigger `move1` / `move2` character moves.
   - `V` (and Gamepad `Y`) cycle allowed camera modes (`overview`, `isometric`, `third_person`, `first_person`).
5. **Monochrome Clay + Single Accent Palette**:
   - World geometry uses `ClayMaterialLibrary` (`clayPrimary`, `claySecondary`, `clayTrim`, `recessDark`, `windowGlow`, `metalWire`, `enemyLight`, `enemyDark`, `crateOrange`).
   - Only player/ally highlights, objectives, VFX, and active UI controls use `accent` / `accentEmissive`.
6. **Always Validate & Test After Changes**:
   ```bash
   npx tsx tools/validate_data.ts   # Validates all JSON schemas in /data
   npm run test                     # Runs headless Vitest suite across all modes & generators
   npm run lint                     # Runs tsc --noEmit
   npm run build                    # Verifies Vite production bundle
   ```
