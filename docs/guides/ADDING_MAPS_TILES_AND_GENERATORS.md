# How to Add New Maps (Places), Tiles & Generators

Clay Engine builds every world deterministically from a `PlaceDefinition` + `GeneratorPreset` + `seed`, then validates that all spawn points and objective zones are mutually reachable.

---

## Part A: Adding a New Map (`PlaceDefinition`)

Add a new entry to `/data/places/places.json`:

```json
{
  "id": "sun_bastion",
  "name": "Sun Bastion",
  "subtitle": "Symmetrical 44x44 fortress arena",
  "description": "Wide terraced courtyard flanked by colonnade arches and twin sniper towers.",
  "generatorId": "ArenaSymmetric",
  "defaultSeed": 7,
  "gridWidth": 44,
  "gridDepth": 44,
  "heightProfile": "terraced",
  "zones": [
    { "id": "sa", "kind": "spawn_a", "label": "Blue Spawn", "x": 6, "y": 1, "z": 38, "radius": 2.5 },
    { "id": "sb", "kind": "spawn_b", "label": "Red Spawn", "x": 38, "y": 1, "z": 6, "radius": 2.5 },
    { "id": "za", "kind": "zone_a", "label": "Site A", "x": 16, "y": 2, "z": 16, "radius": 3.0 },
    { "id": "zb", "kind": "zone_b", "label": "Site B", "x": 28, "y": 2, "z": 28, "radius": 3.0 }
  ],
  "paths": [
    [{ "x": 6, "y": 38 }, { "x": 22, "y": 22 }, { "x": 38, "y": 6 }]
  ],
  "overrides": [],
  "recommendedModes": ["tdm", "bomb", "ctf"]
}
```

### Important Zone Rules
- Keep `zones` inside `[3 .. gridWidth - 3]` and `[3 .. gridDepth - 3]`.
- `paths` are `{ x, y }` (`x = world X`, `y = world Z` in 2D!) used for road carving, race splines, and creep lanes.
- Always run `npx tsx tools/validate_data.ts` and test connectivity with `validateWorldConnectivity`!

---

## Part B: Adding a New Tile Type

### 1. Define the Tile in `/data/tiles/tiles.json`

```json
{
  "id": "column",
  "name": "Clay Column",
  "description": "Slender octagonal courtyard pillar supporting upper archways.",
  "meshKind": "block",
  "sockets": { "px": "open", "nx": "open", "py": "flat", "ny": "solid", "pz": "open", "nz": "open" },
  "collision": "solid",
  "walkableTop": true,
  "climbable": false,
  "tags": ["structure", "creative"],
  "weight": 5,
  "starterCreative": true
}
```

### 2. Optional Custom 3D Tile Geometry
If you introduce a new `meshKind`:
1. Add the literal to `TileDefinition['meshKind']` in `src/core/types.ts`.
2. Add a branch in `buildTileParts(meshKind)` inside `src/render/tile_mesher.ts`.
   - **Geometry Convention**: Center tile horizontally on `(0, 0)` spanning `[-0.5 .. +0.5]` on X/Z and `[0 .. 1.0]` on Y.
   - **Facing Convention**: `rotY = 0` opens/faces toward `+Z` (stairs ascend toward `-Z`, ladders/railings align along `-Z`).
   - **Vertex Attributes**: Merge multi-box parts via `safeMerge([...])` so `InstancedMesh` rendering stays single-draw-call fast.
3. Update `src/sim/physics.ts` if the new tile needs custom non-box collision (like `stairs`, `arch`, `railing`, or `road_floor`).

---

## Part C: Adding a New Procedural Generator

1. Add a preset in `/data/generators/generators.json` (`id`, `algorithm`, `gridWidth`, `gridDepth`, `maxHeight`, `heightProfile`, `buildingDensity`, `roadDensity`, `stairFrequency`, `crateDensity`, `symmetric`).
2. Implement the builder function in `src/gen/world_gen.ts` (e.g., `buildMyCustomWorld(...)`) and route to it in `generatePlaceWorld(...)` by `preset.id`.
3. **Connectivity Guarantee**:
   - Carve corridors along `place.paths` (`clearCorridor`).
   - Clear landing pads around `place.zones` (`clearZonePad`).
   - Ensure `validateWorldConnectivity(grid, registry, place.zones)` passes (`valid === true` with zero `disconnectedZones`); `generatePlaceWorld` automatically retries up to 6 deterministic seeds (`seed + attempt * 7919`) and forces fallback corridors if needed.
4. Add your new Place to the 100-seed connectivity test in `tests/engine.test.ts`!
