# Converting Clay Engine to Godot 4 (Optimized Native Port Guide)

This guide explains how to convert **Clay Engine** from TypeScript/Three.js into a native **Godot 4.3+** project while keeping every map, character archetype, game mode, monochrome clay shader, and LAN multiplayer flow intact.

---

## 1. Recommended Godot 4 Project Structure

```text
clay_godot/
├── data/                     # Copy /data/*.json directly from Clay Engine!
├── autoload/
│   ├── DataRegistry.gd       # Loads /data/*.json into typed Dictionaries / Resources
│   ├── SeededRng.gd          # Deterministic Mulberry32 matching src/core/rng.ts
│   ├── EventBus.gd           # Signal bus matching src/core/events.ts
│   └── LanManager.gd         # ENetMultiplayerPeer + LAN UDP discovery
├── world/
│   ├── WorldGenerator.gd     # Port of src/gen/* (WFC + Markov + Valley highways)
│   ├── ClayMultiMeshGrid.gd  # MultiMeshInstance3D chunk renderer (replaces tile_mesher.ts)
│   └── PlaceSerializer.gd    # Reads/writes .claymap.json (SavedPlaceFile v1 compatible!)
├── actors/
│   ├── ClayCharacter.gd      # CharacterBody3D (port of src/sim/controller.ts)
│   ├── ClayVehicle.gd        # VehicleBody3D / Tank controller (port of src/sim/vehicle.ts)
│   └── ClayAI.gd             # AStarGrid2D / NavigationAgent3D + boids separation
├── shaders/
│   ├── clay_pbr.gdshader     # Port of src/render/materials.ts onBeforeCompile GLSL
│   └── clay_window_glow.gdshader
└── modes/                    # Scene-based implementations of all 12 modes
```

---

## 2. Keeping `/data/*.json` & `.claymap.json` 100% Compatible

Because all game definitions live in plain JSON (`/data/tiles/tiles.json`, `gear.json`, `moves.json`, `characters.json`, `vehicles.json`, `places.json`, `games.json`):

1. Copy `/data/` directly into `res://data/`.
2. Parse with `JSON.parse_string(FileAccess.get_file_as_string(path))` in `DataRegistry.gd`.
3. Saved maps exported from the web app (`*.claymap.json` version `1`) can be loaded directly into Godot's `ClayMultiMeshGrid.gd` without any format change!

---

## 3. Rendering Tiles with `MultiMeshInstance3D` (Chunked)

Three.js's `InstancedTileMesher` maps 1-to-1 to Godot's **`MultiMeshInstance3D`**:

- Create one `MultiMeshInstance3D` per `(chunk_x, chunk_z, mesh_kind)`.
- Build procedural clay box/arch/stair/ladder/road `ArrayMesh` geometry once at boot (or import `.glb` kitbash meshes exported from Blender).
- Set `multimesh.instance_count` and call `multimesh.set_instance_transform(idx, Transform3D(Basis(Vector3.UP, rot_y * PI * 0.5), Vector3(x + 0.5, y, z + 0.5)))`.
- Why `MultiMeshInstance3D` over `GridMap`: `MultiMeshInstance3D` batches thousands of blocks into **1 draw call per meshKind per chunk** and lets you attach the custom clay shader directly with zero overhead.

---

## 4. Porting the Monochrome Clay Shader (`src/render/materials.ts` -> `.gdshader`)

In `src/render/materials.ts`, the clay shader adds triplanar-style 3D micro-grain, subtle edge bevel darkening, and cavity ambient occlusion. In Godot 4:

```glsl
shader_type spatial;
render_mode blend_mix, depth_draw_opaque, cull_back, diffuse_burley, specular_schlick_ggx;

uniform vec3 base_color : source_color = vec3(0.91, 0.90, 0.87);
uniform float grain_strength = 0.035;
uniform float roughness_base = 0.82;
varying vec3 v_world_pos;
varying vec3 v_world_normal;

float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
}

void vertex() {
    v_world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
    v_world_normal = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz);
}

void fragment() {
    float grain = hash31(floor(v_world_pos * 18.0)) - 0.5;
    float edge_ao = mix(0.92, 1.0, abs(v_world_normal.y));
    ALBEDO = clamp(base_color * edge_ao + grain * grain_strength, 0.0, 1.0);
    ROUGHNESS = clamp(roughness_base + grain * 0.06, 0.45, 0.98);
    METALLIC = 0.02;
}
```

For **Cozy Night Mode**: lower `WorldEnvironment` ambient energy, warm `DirectionalLight3D` to moonlight blue-slate, enable volumetric/exponential fog, and ramp `windowGlow` shader `EMISSION_ENERGY` smoothly to `1.8`.

---

## 5. Character Controller, Parkour & RTS Navigation

- **Player / Parkour (`src/sim/controller.ts` -> `CharacterBody3D`)**:
  - Use `_physics_process(delta)` at Godot's default **60 Hz fixed tick** (matching Clay Engine's `FixedLoop` `1/60s`).
  - Set `floor_max_angle = deg_to_rad(50)` and `floor_snap_length = 0.35` so stairs and terraces walk smoothly without air jitter.
  - Keep Coyote Time (`0.16s`), Jump Buffer (`0.16s`), Double Jump, `is_on_wall()` Wall-Kick, and Ledge Mantle raycasts (`RayCast3D` chest + head probes).
- **RTS Navigation (`src/sim/nav.ts` -> `AStarGrid2D` + `NavigationServer3D`)**:
  - For grid-aligned RTS maps like `Valley Front`, **`AStarGrid2D`** with `DIAGONAL_MODE_ONLY_IF_NO_OBSTACLES` mirrors Clay Engine's corner-safe 8-way A* natively in C++!
  - Mark solid RTS building cells (`hq`, `war_factory`, `supply_center`, `barracks`, `turret`) with `astar.set_point_solid(cell, true)` and inflate by 1 cell for wide tanks.
  - Add **`NavigationObstacle3D`** with `avoidance_enabled = true` (RVO2) on units and tanks so squads never trap each other in chokepoints.

---

## 6. LAN Multiplayer (`server.ts` -> `ENetMultiplayerPeer`)

When moving from WebSockets to native Godot 4:
1. Replace `server.ts` WebSocket relay with Godot's **`ENetMultiplayerPeer`** (`peer.create_server(3000)` / `peer.create_client(lan_ip, 3000)`).
2. Add a small **UDP LAN Beacon** (`PacketPeerUDP` broadcasting `{ room_name, game_id, place_id, port }` to `255.255.255.255:3001` every 1.5s) so players on the same Wi-Fi/Ethernet see rooms automatically without typing IP addresses!
3. Use `MultiplayerSynchronizer` for smoothed 20–30 Hz actor transforms and `@rpc("any_peer", "call_local", "reliable")` for tile edits and combat events.
