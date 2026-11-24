# Clay Engine — Performance Optimization Roadmap (Web / TypeScript / WebGL2)

Use these notes when scaling Clay Engine to large open worlds (`96x96+`), 200+ simultaneous RTS units, or 60–120 FPS on low-power laptops and mobile browsers.

---

## 1. Chunked `InstancedTileMesher` (Biggest Win for Large Creative Maps)

- **Current behavior** (`src/render/tile_mesher.ts`): Rebuilds the full `InstancedMesh` buffer whenever `world.tilesDirty` is true.
- **Optimization**:
  1. Partition `WorldTileGrid` into `16 x 16` tile chunks (`chunkKey(cx, cz)`).
  2. Mark only the modified chunk (and immediate neighbor chunks if doing ambient occlusion / face culling) dirty on `setTile` / `removeTile`.
  3. Cull frustum-invisible chunks via `THREE.Box3` bounding boxes before submitting draw calls.
  4. Merge hidden interior faces (greedy meshing or 6-neighbor solid face culling) for static `block` tiles to cut triangle count by 60–80%.

## 2. Spatial Hash Grid for Physics & Combat

- **Current behavior** (`src/sim/ai.ts`, `src/sim/combat.ts`, `src/sim/physics.ts`): Iterates `world.actors`, `world.vehicles`, and `world.props` linearly per tick.
- **Optimization**:
  - Maintain a reusable `2m x 2m` spatial hash (`Map<number, number[]>` keyed by packed `(gx << 16) ^ gz`) updated once at the start of each `FixedLoop` tick.
  - Use the spatial hash for:
    - AI boids separation (`stepAIActor` / `stepAIVehicle`)
    - Building footprint collisions (`resolvePropCollisionsXZ`)
    - Projectile sphere hits & splash damage radius queries.

## 3. Web Worker Offloading (`gen/` and `nav.ts`)

- **World Generation (`src/gen/world_gen.ts`)**: Run `generatePlaceWorld` inside a dedicated Web Worker with `Transferable` typed buffers so generating `64x64+` maps never stalls the main 120 FPS render thread.
- **Batch A* Pathfinding (`src/sim/nav.ts`)**:
  - Keep `NavGrid` inside a shared-state worker or amortize path recalculations to a **fixed pathfinding budget per tick** (e.g., max 4 A* queries per 16.6ms frame in RTS mode).
  - Pre-compute hierarchical HPA* sector portals if maps exceed `128x128`.

## 4. Structure-of-Arrays (SoA) & Zero-Allocation Tick Loops

- Inside `src/sim/` and `src/render/renderer.ts`:
  - Avoid allocating `{ x, y, z }` literals inside hot 60Hz/120Hz loops; reuse scratch `Vec3` / `THREE.Vector3` / `THREE.Matrix4` objects.
  - Pool `ProjectileState` objects and `THREE.Mesh` projectile/tracer/particle instances with a pre-allocated ring buffer instead of `new THREE.Mesh(...)` + `scene.remove(...)` per shot.

## 5. Shadow & Shader Tuning

- Keep `shadowMap.autoUpdate = false` and update shadows at 30Hz (or use a tightly fitted directional shadow frustum `±28m` around the camera target, which `ClayLightingRig.updateSunTarget` already tracks).
- On mobile / software WebGL, disable `castShadow` on small decorative props (crates, bullets, small decals) while keeping shadows on terrain, buildings, vehicles, and characters.
