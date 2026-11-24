# Clay Engine — Optimization & Future Godot 4 Port Notes

Because Clay Engine strictly separates pure simulation and data schemas (`src/core/`, `src/sim/`, `src/gen/`, `src/games/`, `data/*.json`) from Three.js rendering (`src/render/`) and React UI (`src/ui/`), you have two clean upgrade paths as the project grows:

1. **[Performance Optimization Guide (Current TS + WebGL2 Engine)](./PERFORMANCE_OPTIMIZATION.md)**
   - Stay on Web/WebGL2 while scaling to 10x larger maps, hundreds of RTS units, and off-thread WFC/pathfinding.
2. **[Godot 4 Port & Conversion Blueprint](./GODOT_4_PORT_GUIDE.md)**
   - Migrate the deterministic simulation, `/data/*.json` schemas, procedural clay shader, and LAN multiplayer into **Godot 4.3+** (GDScript / C#) for native desktop/console performance.

---

## Quick Migration Readiness Matrix

| Clay Engine Layer | Portable As-Is? | Target in Godot 4 |
| --- | --- | --- |
| `/data/*.json` (Tiles, Gear, Moves, Places, Modes) | **100% Portable** | Loaded as `Dictionary` / custom `Resource` scripts |
| `src/core/rng.ts` & `src/gen/*` (Mulberry32, WFC, Markov) | **95% Portable** | Straight translation to GDScript or C# (`RandomNumberGenerator` or ported Mulberry32) |
| `src/sim/controller.ts`, `physics.ts`, `nav.ts` | **Logic Portable** | Maps to `CharacterBody3D`, `VehicleBody3D`, `AStarGrid2D` / `NavigationServer3D` |
| `src/render/materials.ts` (Clay PBR + Edge Wear GLSL) | **Shader Portable** | `.gdshader` `spatial` shader with triplanar micro-grain & fresnel/cavity wear |
| `src/render/tile_mesher.ts` (Instanced Meshing) | **Pattern Portable** | `GridMap` or chunked `MultiMeshInstance3D` |
| `server.ts` + `src/net/lan_client.ts` (LAN Play) | **Protocol Portable** | `ENetMultiplayerPeer` + `MultiplayerSpawner` / UDP LAN broadcast |
