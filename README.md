# Clay Engine

One engine, one monochrome clay look, twelve playable games.

## Quick Start

```bash
npm install
npm run dev       # Starts dev server on http://localhost:3000
```

## Verification & Tooling

```bash
npm run lint      # Strict TypeScript type-check (tsc --noEmit)
npm run test      # Run determinism, WFC/Markov, controller, and serialization tests
npm run build     # Production Vite bundle
npx tsx tools/validate_data.ts   # Validate all JSON data schemas in /data
```

## Architecture Overview

- `/data` — Pure JSON content definitions (`tiles`, `characters`, `vehicles`, `gear`, `moves`, `generators`, `places`, `games`, `input`).
- `/src/core` — Deterministic loop, `SeededRNG`, `EventBus`, `WorldState`, serialization, data registry (zero Three.js imports).
- `/src/sim` — Physics/collision, GTA-style character controller, moves, nav-grid/A*/flow fields, AI roles, combat, vehicles (zero Three.js imports).
- `/src/gen` — Socket WFC, MarkovJunior-style rewrite rules, constraint solver, reachability validator.
- `/src/render` — Three.js clay renderer, instanced tile mesher, procedural characters/vehicles/gear/props, 4-mode collision-aware `CameraRig`, live catalog 3D previewer.
- `/src/input` — Action-based input abstraction (Keyboard+Mouse, Gamepad, Touch virtual sticks).
- `/src/games` — 12 self-contained rules modules (`creative`, `parkour`, `escape`, `racing`, `tower_defense`, `rts`, `tdm`, `ctf`, `bomb`, `tank`, `survival`, `gladiator`).
- `/src/ui` — Calm clay UI kit, Home/Game/Mode/Place navigation, 5-tab Catalog with live 3D preview, In-Game Place Editor, modular HUD.

## Controls

- **Move**: `WASD` / Arrow keys / Left Stick / Touch Stick
- **Look / Aim**: Mouse move (click canvas to lock pointer in 3rd/1st person) / Right Stick
- **Jump / Mantle / Climb**: `Space`
- **Sprint**: `Shift`
- **Crouch / Slide**: `C` or `Ctrl`
- **Fire / Attack / Place Tile**: `Left Click` (or `F`)
- **Aim / Remove Tile / Command Units**: `Right Click`
- **Moves (Flip / Roll / Dive)**: `Q`, `E`, `R`
- **Interact / Mount Vehicle / Plant Bomb**: `F` or `E`
- **Cycle Camera (Overview / Iso / 3rd / 1st)**: `V`
- **Rotate Tile (Creative/Editor)**: `R`
- **Pause / Menu**: `Esc` or `Tab`
