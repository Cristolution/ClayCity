# How to Add Engine Features, AI Roles, Shaders, Audio & Input

This guide covers extending core engine subsystems while preserving performance, WebGL stability, Dark Mode parity, and Gamepad/Keyboard usability.

---

## 1. Writing Three.js Shaders Safely (`src/render/materials.ts`)

Clay Engine extends `MeshStandardMaterial` via `onBeforeCompile` so all Three.js PBR directional shadows, hemisphere fill, IBL (`RoomEnvironment`), and instancing work automatically.

### Critical GLSL Chunk Ordering Rules (Three.js r187)
- Inside `ShaderLib.standard.fragmentShader`:
  1. `#include <color_fragment>` runs **BEFORE** `#include <normal_fragment_begin>`. **Never reference `normal` or `nonPerturbedNormal` inside `#include <color_fragment>`** — doing so causes a GLSL compile error (`'normal' : undeclared identifier`) and hides every mesh using that material.
  2. `#include <normal_fragment_begin>` computes `normal` (including `FLAT_SHADED` screen-space derivatives) and `nonPerturbedNormal`.
  3. Inject custom surface shading (`diffuseColor.rgb = ...`) **immediately before `#include <lights_physical_fragment>`**, where `nonPerturbedNormal`, `vViewPosition`, and `diffuseColor` are all valid and `lights_physical_fragment` immediately consumes `diffuseColor.rgb`.
- Inside vertex shaders:
  - Wrap `#include <worldpos_vertex>` additions in `{ ... }` blocks and handle `#ifdef USE_INSTANCING` (`instanceMatrix`) so `InstancedTileMesher` and regular `THREE.Mesh` share the shader cleanly.
  - Always guard `normalize(...)` calls against zero-length vectors (`length(v) > 0.0001`).
  - Set `mat.customProgramCacheKey` uniquely per shader variant.

---

## 2. Cozy Dark Mode Integration

When adding new 3D materials, lights, or React UI elements:
- **3D Materials (`src/render/materials.ts`)**: Update `ClayMaterialLibrary.setDarkMode(dark)` for any new materials. Use `materials.windowGlow` for architectural window/bay interiors that emit warm amber light at night.
- **Lighting (`src/render/lighting.ts`)**: Keep only **1** shadow-casting directional light (`sun`) for high FPS; additional cozy practical lights must set `castShadow = false`.
- **Tailwind v4 UI**: `@custom-variant dark (&:where(.dark, .dark *));` is configured in `src/index.css`. Style components using `dark:*` variants matching the `#171A21` / `#1F232D` / `#EAE8E3` palette.

---

## 3. Adding New RTS Buildings, Props & Vehicles

### Props & RTS Buildings (`src/core/types.ts`, `src/render/prop_mesh.ts`)
1. Add your building/prop kind to `PropState['kind']` (or `RtsBuildingKind`) in `src/core/types.ts`.
2. Build its multi-part low-poly mesh in `buildPropMesh(prop, materials)` (`src/render/prop_mesh.ts`). Name animated sub-groups (e.g., `radarDish`, `turretHead`, `hpFill`) so `ClayWorldRenderer.syncAndRender` updates them automatically.
3. For destructible buildings, set `value: maxHp` and `maxHealth: maxHp` when spawning via `world.spawnProp(...)` — `stepActorCombat` and `stepProjectiles` in `src/sim/combat.ts` already route damage to active props with `maxHealth`.

### Vehicles (`data/vehicles/vehicles.json`, `src/render/vehicle_mesh.ts`, `src/sim/vehicle.ts`)
1. Add vehicle stats to `/data/vehicles/vehicles.json` (`maxSpeed`, `accel`, `turnRate`, `hasTurret`, `turretFireCooldown`, etc.).
2. Add its procedural mesh kit in `buildVehicleRig` (`src/render/vehicle_mesh.ts`).
3. Extend `stepVehicle` / `stepAIVehicle` if the vehicle adds special abilities.

---

## 4. Adding New AI Roles (`src/sim/ai.ts`)

1. Add the role name to `AIRole` in `src/core/types.ts`.
2. Handle its steering, target selection, and burst-fire rhythm inside `stepAIActor` (or `stepAIVehicle`) in `src/sim/ai.ts`.
3. **Fairness Conventions**:
   - Respect `actor.aiSpawnGrace` (`> 0`) before attacking so newly spawned/round-start enemies never insta-kill the player.
   - Use `actor.aiBurstTimer` to interleave bursts with pauses rather than firing frame-perfect continuous streams.
   - Use `findPathAStar(nav, actor.position, target)` throttled by `actor.aiStateTimer` instead of recomputing A* every 60 Hz tick.

---

## 5. Adding Input Bindings & Gamepad Controls

1. Update `/data/input/profiles.json` and `ActionName` in `src/core/types.ts`.
2. Handle keyboard, mouse, touch virtual controls, and standard W3C Gamepad buttons (`gp.axes`, `gp.buttons`) inside `InputManager.sampleAndClearFrame` (`src/input/input_manager.ts`).
3. Always use `prevGamepadButtons[i]` for single-press triggers (`just(i)`) and `usingGamepadCursor` to fall back to center screen NDC `(0, 0)` when playing with sticks instead of a mouse.

---

## 6. Procedural Audio (`src/audio/lofi.ts`)

All audio is synthesized client-side via Web Audio API (`AudioContext`) with zero external MP3 dependencies. Follow browser autoplay rules: only initialize or resume `AudioContext` inside a user gesture handler (e.g., clicking the Lo-Fi toggle button).
