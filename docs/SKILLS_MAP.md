# Skills Map — Clay Engine

What skills exist, which ones apply to this project, and in what order to load them
for the development phase. Written 2026-11-24 against the current baseline.

## Project fingerprint

| Signal | Value |
|---|---|
| Engine | **three.js r187** (`three ^0.187.0` in `package.json`) — plain three.js, no R3F |
| App shell | React 19 + Vite 8 + TypeScript 7, Express (`server.ts`) with Vite middleware |
| Styling | Tailwind 4, `motion` (Framer Motion) v12, `lucide-react` |
| Architecture | Custom engine: `src/core` (deterministic loop, `SeededRNG`, `EventBus`, `WorldState`) · `src/sim` (physics, controller, AI, combat, vehicles) · `src/gen` (WFC, Markov, constraints) · `src/render` (clay renderer, instanced tile mesher, 4-mode camera rig) · `src/input` · `src/games` (12 rules modules) · `src/ui` · `src/net` (LAN) |
| Content | 100% JSON in `/data` (tiles, characters, vehicles, gear, moves, generators, places, games, input profiles) |
| Tests | vitest — determinism, WFC/Markov, controller, serialization |
| Run | `bun install` → `bun run dev` → http://localhost:3000 |

**Version match:** the `gamedev` plugin's three.js baseline is **r187**; this project pins
r187. Exact match — no migration needed, every three.js API in those skills applies as written.

## Two overlapping skill families — how to choose

There are **two** sets of three.js skills. They are not redundant; they own different things.

| Family | Source | Owns |
|---|---|---|
| `threejs-*` (11 skills) | `~/.claude/skills/` | **Engine API** — renderer, materials, geometry, shaders, lights, loaders, postprocessing, animation, textures, interaction, WebGL |
| `gamedev:*` (disciplines, genres, workflows) | `awesome-gamedev-agent-skills` plugin | **Game design concepts** — feel, AI models, level design, procedural gen, audio mixing, save systems, camera, UI, performance, genre templates, shipping |

**Rule:** to make something *look* right → `threejs-*`. To make it *feel* right → `gamedev:*`.
Never load both for the same subtask. `gamedev:router` enforces this; it is the entry point
for any game-dev task.

Skill invocation note: plugin skills are namespaced (`gamedev:game-feel`,
`gamedev:threejs-scene-setup`); the personal `threejs-*` skills are called bare
(`threejs-postprocessing`).

---

## Tier 1 — the highest-leverage upgrades

Ordered by impact-per-effort against what is actually missing in the codebase today.

### 1. `threejs-postprocessing` — biggest visual jump, zero post FX currently

**Evidence:** `grep -rn "EffectComposer\|UnrealBloom\|postprocess" src/` → **zero hits**.
`src/render/renderer.ts` calls `renderer.render()` directly. The clay world renders flat and
washed out because there is no ambient occlusion, no bloom on emissive accents, no colour grade,
no vignette — and the UI's accent colours (`#0f766e` teal) have nothing to glow against.

**What it unlocks:** `EffectComposer` + `RenderPass` as the new render path in `renderer.ts`;
`UnrealBloomPass` on the teal accent meshes and vehicle lights; `SSAOPass` to give the clay
blocks contact shadows and read as physical objects; `OutputPass`/`GammaCorrectionShader` for the
tone-mapping pass; `OutlinePass` for the creative-mode tile selection; `VignetteShader` +
`FilmPass` for the "Cozy Night" mode the UI already advertises.

**Pair with:** `gamedev:performance-optimization` — every pass is a full-screen render, and this
project already runs at 20–27 fps.

### 2. `gamedev:performance-optimization` — measured, not guessed

**Evidence:** measured 20 fps (Racing, first load) → 27 fps → 23 fps while driving, at 1440×900
in a headless-ish Chromium. The engine reports `120 fps target` in the HUD, so the real budget is
being missed by ~5×. `src/core/loop.ts` uses a fixed 1/60 timestep with an accumulator capped at
5 substeps — reasonable — but `src/render/tile_mesher.ts` and the per-actor meshes need profiling.

**What it unlocks:** CPU- vs GPU-bound diagnosis, draw-call reduction, instancing strategy,
pooling, GC spike hunting. **Do this before adding post FX** — otherwise you stack passes on top
of an unknown bottleneck.

### 3. `gamedev:game-feel` — the clay world is currently readable but not juicy

**Evidence:** the only juice in the codebase is camera shake (`src/render/camera_rig.ts:33-88`,
`shakeAmp` with `Math.exp(-18 * dt)` decay). There is **no** hit-stop, no squash/stretch, no
knockback, no damage flash, no impact particles, no easing on HUD transitions. Combat lives in
`src/sim/combat.ts` with no feedback layer.

**What it unlocks:** trauma-based shake (you have a hand-rolled version — replace it with the
canonical model), hit-stop frames on impact, knockback curves, squash/stretch on landing, muzzle
and impact flashes, and the "punchy" pass over all 12 modes.

### 4. `gamedev:game-ai` + `gamedev:ai-behavior-trees-utility-ai` — AI is hardcoded per role

**Evidence:** `src/sim/ai.ts` (534 lines) switches on `actor.aiRole` string literals —
`police_chaser`, `gladiator`, `rts_worker`, `patrol` — with per-role branches inline
(`ai.ts:68`, `ai.ts:259`, `ai.ts:310`). Vision is a cone check that ignores occlusion
(`ai.ts:64-76`). Paths are A* over `src/sim/nav.ts`, re-planned on a 0.55–0.7 s timer
(`ai.ts:120-122`) with no stuck-recovery for actors (vehicles have one at `ai.ts:345`).

**What it unlocks:** `game-ai` owns the model choice (FSM vs BT vs utility vs GOAP) and perception
(you have "sees through walls" — the classic symptom the skill explicitly covers). The utility-AI
skill owns blackboards, response curves, and the "AI restarts its action every frame / flip-flops"
failure mode — very relevant given the 0.55 s replan timer.

**Order:** `game-ai` first (pick the model), then `ai-behavior-trees-utility-ai` (implement it).

### 5. `gamedev:audio-design` — sound is a thin slice

**Evidence:** `src/audio/` is 475 lines total — `lofi.ts` (326, the Lo-Fi music toggle) and
`sfx.ts` (149, a `CombatSfxEngine` class). There is no bus layout, no master/SFX/music gain
split, no ducking, no loudness matching, no variation in repeated sounds, no footsteps. The UI
exposes "Cozy Night" and "Lo-Fi" toggles, so the mixing surface is already expected by the player.

**What it unlocks:** bus architecture with volume sliders in dB, ducking (music under combat),
adaptive music intensity, SFX variation so a burst of gunfire does not machine-gun the same sample.

### 6. `gamedev:save-systems` — serialization is thin

**Evidence:** `src/core/serialization.ts` is **57 lines**; `src/net/map_storage.ts` is 129. The
README advertises "JSON save/load" for maps and the UI has a Saved Maps & Map Loader. With 12 game
modes and a `WorldState` that will grow, there is no versioned migration, no atomic write, no
corrupt-save recovery, and no save slots.

**What it unlocks:** versioned save format with migration, atomic writes (write-temp-then-rename),
corrupt-save fallback, slot management, and separating "run save" from "meta save" — which the
roguelike-style modes will need.

---

## Tier 2 — subsystems that are solid but not pushed

| Skill | Applies because | Concrete target in this repo |
|---|---|---|
| `gamedev:camera-systems` | `src/render/camera_rig.ts` (228 lines) already has 4 modes (overview / iso / 3rd / 1st) | Look-ahead on the racing speed, spring-damper follow, camera bounds, occlusion pull-in — the skill's four cases exactly |
| `gamedev:level-design` | `/data/places` + `src/gen/world_gen.ts` generate whole towns procedurally | Gating, pacing, soft-lock checks, and "players get lost" — place graphs are currently generated, not *designed* |
| `gamedev:procedural-gen` | `src/gen/` already has socket WFC, MarkovJunior rules, a constraint solver and a reachability validator | Weighted tile distributions, loot tables, biome variety, "same seed gives different maps" — the skill's seed-discipline checklist |
| `gamedev:game-ui-ux` | `src/ui/` has HomeMenu, Catalog (5 tabs), HUD, Minimap, 4 modals | Scaling, safe area, ultrawide/phone breakage, gamepad focus nav, accessibility minimums |
| `gamedev:physics-tuning` | `src/sim/physics.ts` + the fixed-timestep loop | Tunnelling through walls, jitter, collision layer matrix, damping — the classic complaints |
| `gamedev:input-systems` | `src/input/input_manager.ts` (672 lines) already has named actions, rebinding, deadzone | Rebind conflict detection, generic input buffering, AZERTY layouts, dropped presses |
| `gamedev:create-game-assets` | Clay meshes are procedural in `src/render/*_mesh.ts`; `/data` has tile/character JSON | Art direction and a coherent asset family — the "fake transparency", style-guide and AI-disclosure notes |
| `gamedev:shader-programming` | `src/render/materials.ts` (272 lines) + `lighting.ts` (198) | A custom clay material with rim light + triplanar noise — the monochrome look currently comes from plain standard materials |
| `gamedev:dialogue-systems` | No dialogue exists; 12 modes are all action | Only if story/barks are wanted for the escape/gladiator modes |
| `threejs-shaders` | Same target as above, but the API | The actual GLSL for the clay material, dissolve, or outline |
| `threejs-animation` | `character_mesh.ts` (385 lines) builds characters procedurally — **no skeletal animation** | Clip-based and procedural animation; also the "motion is missing" problem for characters |
| `threejs-lighting` + `threejs-materials` | `lighting.ts` / `materials.ts` | Shadow tuning (you already hit the `PCFSoftShadowMap` removal in r187), IBL, tone mapping |
| `threejs-geometry` | `tile_mesher.ts` (351 lines) is an instanced mesher | Instancing and merge strategies — feeds Tier-1 item 2 |
| `threejs-interaction` | `src/input/` + `src/ui/EditorPanel.tsx` | Raycast-based tile picking in creative mode |
| `threejs-loaders` | `/public/assets` + `src/render/preview_renderer.ts` | If you move to glTF assets (see Blender note below) |

## Tier 3 — shipping, marketing, and process

### Shipping (realistic for a browser game)
- `gamedev:itch-publish` — itch.io HTML5 upload via `butler`. The skill explicitly covers
  "HTML5 game downloads instead of playing, blank or 403 web build" — a browser game is the
  itch.io happy path, and it is the cheapest storefront to hit.
- `gamedev:steam-publish` — SteamPipe/depot/branch mechanics, store review, Steam Deck Verified.
  Worth it only after the vertical slice is fun.
- `gamedev:steam-publish` covers **uploads only** — Steamworks SDK calls in game code
  (achievements, overlay, lobbies) have no skill. Use Facepunch.Steamworks or a Three.js/WebSocket
  equivalent and say so.

### Process and quality (Superpowers)
These are not game-specific but they are the difference between "another level" and "12 features
and a mess":
- `superpowers:brainstorming` — **run this before any feature.** The rule is to explore intent
  and design before writing code. The 12-mode architecture is exactly the kind of thing that
  needs a design pass before adding mode #13.
- `superpowers:writing-plans` — multi-step work gets a written plan first.
- `superpowers:test-driven-development` — the repo already has vitest coverage for determinism,
  WFC/Markov, controller and serialization; extend it rather than skipping it.
- `superpowers:systematic-debugging` — any bug, before proposing a fix.
- `superpowers:verification-before-completion` — evidence before claims.
- `superpowers:subagent-driven-development` — parallel implementation of independent tasks.
- `superpowers:using-git-worktrees` — now that the repo exists, use worktrees for isolated feature work.
- `superpowers:requesting-code-review` / `code-review` / `comprehensive-review` — the codebase
  is ~2,800 lines of render + ~2,000 of sim; review is worth it.

### Codebase understanding (this repo is large)
- `graphify` — builds a persistent knowledge graph of the codebase for question-answering about
  architecture and file relationships. `understand-anything` does the same with an interactive
  dashboard. Either one pays for itself before a large refactor.

### Art, audio, and marketing assets
- `blender-web-pipeline` — Blender → glTF export, Draco/Meshopt optimization. If the clay look
  ever moves from procedural meshes to authored models, this is the pipeline.
- `substance-3d-texturing` — PBR material authoring and texture export for that path.
- `hyperframes` (+ `hyperframes-animation`, `hyperframes-audio`, `media-use`) — a launch trailer
  rendered from HTML to video. Also `explainer-deck` for a bilingual (EN/AR) feature deck.
- `officecli` — write the GDD/feature docs as real .docx/.xlsx/.pptx.

### Frontend / UI polish (React layer only)
The React shell is thin (HomeMenu, Catalog, HUD, modals). If the meta-game grows:
- `impeccable` — the broadest UI-design skill; use for redesigning/auditing the shell.
- `frontend-design` — art direction for new UI.
- `design-taste-frontend` — anti-slop art direction, distilled from 247 curated sites.
- `motion-framer` — the repo already depends on `motion` v12; use the skill for React-side
  animation (HUD transitions, menu choreography, catalog 3D preview).
- `react-spring-physics` — physics-based springs for UI that should feel alive.

---

## What I deliberately did *not* recommend

- **`react-three-fiber`** — the skill exists, but this engine's renderer is a hand-rolled
  imperative Three.js pipeline with an instanced tile mesher, a custom camera rig and a custom
  fixed-timestep loop. Porting to R3F would be a rewrite of the render layer, not an upgrade.
  Skip it.
- **Godot / Unity / Unreal / Roblox / Phaser / PixiJS skills** — wrong engine. The
  `gamedev` plugin also has a `docs/optimization/GODOT_4_PORT_GUIDE.md` in this repo, which is a
  porting path, not a recommendation.
- **Loading whole categories** — the router explicitly warns that bulk-loading a category mixes
  engines and fills context. Load the engine skill + the one owning discipline + the discipline
  the task names.

---

## Recommended development-phase order

Each phase names the skills to load and the exit condition.

**Phase 0 — Make it fast enough to iterate on.** *(now)*
Skills: `gamedev:performance-optimization` + `threejs-geometry`.
Profile, find the bottleneck, hit a stable 60 fps in Racing and Parkour. Nothing else pays off
until the loop is fast. Exit: 60 fps at 1440×900, profile in the repo.

**Phase 1 — Make it look like a game.**
Skills: `threejs-postprocessing` + `gamedev:shader-programming` + `threejs-shaders` +
`threejs-materials`/`threejs-lighting`.
EffectComposer as the render path, SSAO + bloom + grade + vignette, a custom clay material.
Exit: the Racing screenshot looks like a shipped game.

**Phase 2 — Make it feel like a game.**
Skills: `gamedev:game-feel` + `gamedev:camera-systems` + `gamedev:physics-tuning`.
Hit-stop, knockback, squash/stretch, trauma shake, camera look-ahead. Exit: a reviewer says
"punchy" without prompting.

**Phase 3 — Make the opponents smart.**
Skills: `gamedev:game-ai` + `gamedev:ai-behavior-trees-utility-ai`.
Replace `aiRole` branching with a chosen model; fix through-wall perception; fix actor
stuck-recovery. Exit: Escape, TDM and Gladiator modes feel alive.

**Phase 4 — Make it sound like a game.**
Skills: `gamedev:audio-design`.
Bus layout, dB sliders, ducking, SFX variation, footsteps, adaptive music.
Exit: "Cozy Night" and "Lo-Fi" actually mix.

**Phase 5 — Make it shippable.**
Skills: `gamedev:save-systems` + `gamedev:game-ui-ux` + `gamedev:itch-publish`.
Versioned saves with migration, HUD/accessibility pass, itch.io HTML5 release.
Exit: a stranger can download, load a save, and play.

**Phase 6 — Make it bigger.**
Skills: `gamedev:level-design` + `gamedev:procedural-gen` + `gamedev:create-game-assets` +
`gamedev:dialogue-systems` (optional).
Designed place graphs, weighted generation, authored asset families, barks.
Exit: a 13th mode is a data change, not a code change.

**Throughout:** `superpowers:brainstorming` before each phase, `superpowers:writing-plans` before
each phase's multi-step work, `superpowers:test-driven-development` alongside it,
`superpowers:verification-before-completion` at each exit condition, and
`superpowers:using-git-worktrees` for isolated branches.

---

## Quick reference — one line per skill

**Game design (gamedev plugin)**
`gamedev:router` · `gamedev:game-feel` · `gamedev:game-ai` ·
`gamedev:ai-behavior-trees-utility-ai` · `gamedev:procedural-gen` ·
`gamedev:level-design` · `gamedev:physics-tuning` · `gamedev:input-systems` ·
`gamedev:camera-systems` · `gamedev:game-ui-ux` · `gamedev:audio-design` ·
`gamedev:shader-programming` · `gamedev:save-systems` · `gamedev:dialogue-systems` ·
`gamedev:create-game-assets` · `gamedev:performance-optimization` ·
`gamedev:game-docs` · `gamedev:prototype-fast` · `gamedev:game-jam` ·
`gamedev:steam-publish` · `gamedev:itch-publish`

**Genre templates (only if you build a new mode around one)**
`gamedev:platformer` · `gamedev:fps-shooter` · `gamedev:tower-defense` · `gamedev:roguelike` ·
`gamedev:rpg` · `gamedev:survival-crafting` · `gamedev:puzzle` · `gamedev:card-game` ·
`gamedev:visual-novel`

**Three.js engine API (personal skills)**
`threejs-fundamentals` · `threejs-geometry` · `threejs-materials` · `threejs-lighting` ·
`threejs-shaders` · `threejs-textures` · `threejs-loaders` · `threejs-postprocessing` ·
`threejs-animation` · `threejs-interaction` · `threejs-webgl`

**Three.js engine API (gamedev plugin variant)**
`gamedev:threejs-scene-setup` · `gamedev:threejs-materials-lighting` ·
`gamedev:threejs-gltf-loading`

**Process**
`superpowers:brainstorming` · `superpowers:writing-plans` ·
`superpowers:test-driven-development` · `superpowers:systematic-debugging` ·
`superpowers:verification-before-completion` · `superpowers:subagent-driven-development` ·
`superpowers:using-git-worktrees` · `superpowers:requesting-code-review` · `code-review` ·
`comprehensive-review` · `graphify` · `understand-anything:understand` · `playwright`

**Presentation & assets**
`hyperframes` · `hyperframes-animation` · `hyperframes-audio` · `media-use` ·
`explainer-deck` · `blender-web-pipeline` · `substance-3d-texturing` · `officecli`

**Shell UI**
`impeccable` · `frontend-design` · `design-taste-frontend` · `motion-framer` ·
`react-spring-physics` · `modern-web-design`
