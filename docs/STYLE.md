# Clay Engine — Visual Style Guide

Derived directly from the reference screenshots (`photo_2026-11-16_20-41-43`, `photo_2026-11-16_20-41-46`, `photo_2026-11-16_20-41-49`, `photo_2026-11-16_20-41-55`). Every 3D asset, lighting rig, HUD widget, and menu screen must conform to this guide.

## 1. Color Palette

### 3D World & Clay Surfaces
- **Ground & Horizon Fog**: `#E6E4DF` (warm stone off-white). Background and linear/exponential fog share this exact hex so the infinite ground plane dissolves seamlessly into the horizon.
- **Subtle Ground Grid**: `#DCD9D3` (1 m tile grid lines, low contrast, visible in close/creative views).
- **Primary Clay (Architecture / Default)**: `#EAE8E3` (warm matte chalk-clay).
- **Secondary Clay (Roof Trim / Terraces / Stairs)**: `#DFDDD7` and `#D5D2CB`.
- **Recessed Shadows / Arch Interiors / Slits**: `#B8B5AE` to `#3A3D3E` (ambient occlusion & deep visor/doorway recesses).
- **Enemy / Neutral Actor Monochrome**: `#CFCBC4` (light neutral), `#8A8882` (medium neutral), `#4D4C48` (dark neutral/hostile).
- **Allowed Secondary Prop Color (Interactable Crates / Pickups)**: `#E86F3A` (terracotta orange) for collectible/breakable crates and supply props.
- **Wire Railings & Ladders**: `#8E8C86` (matte galvanized clay-steel).

### Accent Color System (User-Configurable)
- **Default Accent (Teal)**: `#19B3A6` (Hover: `#159A8F`, Dark Selected Tint: `#1F2D2E`).
- **Strict Usage Rules**:
  1. Player character's designated accent parts (e.g., Knight plume & tabard, Runner scarf, Astronaut visor trim, Robot core).
  2. Objective markers, target beacons, and directional minimap triangles.
  3. Selected UI list items (border + subtle dark background), primary CTA buttons (`Play here`, `Use this character`).
  4. Combat VFX: muzzle flash, tracer streaks, hit pulses, boost trails.
  5. Editor/Creative placement ghost previews (`opacity: 0.42`, tinted `#19B3A6`).
  6. Never tint enemies, buildings, or terrain in the accent color.

### UI Surfaces & Typography
- **UI Backdrop**: `#F2F1ED` (warm paper off-white with subtle architectural line-art watermark).
- **Elevated Panel / Timer Card**: `rgba(248, 247, 244, 0.92)` with crisp hairline `1px solid rgba(34, 37, 38, 0.08)` and soft drop shadow (`0 4px 16px rgba(20, 22, 24, 0.08)`).
- **Dark Active Tab / Selected Pill**: `#222526` with `#F8F7F4` text.
- **Selected List Row**: `#1F2D2E` background, `2px solid #19B3A6` outline, `#FFFFFF` text.
- **Primary Ink**: `#222526` (Headings, labels, timer digits).
- **Secondary / Muted Ink**: `#686661` (Subtitles, `best --:--.--`, descriptions, HUD debug line).
- **Minimap Frame**: Circular `128px` diameter, `2px solid #3E4142` ring, `#E6E4DF` fill, `#9A9892` building footprints, `#19B3A6` player & objective triangles.

## 2. Lighting & Material Rules

- **Material Standard**: `MeshStandardMaterial` with `flatShading: true`, `roughness: 0.88`, `metalness: 0.02` for all clay surfaces (no photographic or noisy textures). Metal trim (ladders, railings, gun barrels, knight visor) uses `roughness: 0.45`, `metalness: 0.35`.
- **Sun / Key Light**: Warm directional light (`#FFFBF2`, intensity `1.55`), azimuth `~42°`, elevation `~48°` (casts crisp yet soft long shadows across Mediterranean terraces).
- **Shadow Setup**: `PCFSoftShadowMap`, `2048x2048` shadow map following the active camera target with tight orthographic frustum (`±42 m`), `bias: -0.0004`, `normalBias: 0.025`.
- **Sky / Ground Fill**: `HemisphereLight` (`sky: #F4F6FA`, `ground: #C8C4BC`, intensity `0.78`) + `RoomEnvironment` IBL at low intensity (`0.25`) so dark recesses stay readable without washing out clay relief.
- **Fog**: `THREE.Fog('#E6E4DF', 55, 165)` (or dynamically scaled per camera zoom in overview mode so distant buildings never pop).

## 3. World Scale & Architectural Language

- **1 unit = 1 meter**. Base grid cell = `1 × 1 × 1 m`.
- **Terrace Heights**: Integer meters (`0, 1, 3, 4, 5 m`).
- **Character Height**: `1.8 m` (capsule radius `0.32 m`), step-up height `0.55 m`, ledge-vault range `1.0–2.0 m`.
- **Mediterranean Clay Motifs**: Flat roofs with subtle lip parapets, recessed dark-backed arches along ground-floor colonnades, narrow deep-set square windows (`0.35 m`), recessed rectangular doorways, stepped exterior staircases (`0.25 m` rise per tread), vertical steel wall ladders, rooftop wire safety railings, and terracotta supply crates.

## 4. Typography, Spacing & HUD Layout

- **Fonts**: `Plus Jakarta Sans` for UI & headings (`600`/`700` headings, `400`/`500` body); `JetBrains Mono` (`tabular-nums`) for timers, FPS, seed numbers, and distances.
- **Radii**: `10px` for cards/buttons/modals, `8px` for tabs and list rows, `9999px` only for the circular minimap and tiny directional reticles (never static text pills).
- **HUD Layout (Minimal by Default)**:
  - **Top-Left**: Single quiet line `<Mode> · <Place> #<seed> · <fps> fps` (`13px`, `#3A3D3E`).
  - **Top-Center** (enabled by timed/scored modes): Rounded light card (`00:06.90` in `22px` bold `tabular-nums`, `best --:--.--` in `11px` muted below).
  - **Top-Right**: Circular minimap (`128×128 px`) rotating or fixed north-up with player accent triangle.
  - **World-Space Objective Marker**: Small floating accent chevron/cone + distance (`51 m`) projected smoothly over the active world target.
  - **Mode-Specific Widgets**: Only rendered when declared in the active `GameModeManifest` (e.g., ammo/health for shooters, wave/gold for Tower Defense, unit bar for RTS, block hotbar for Creative).
