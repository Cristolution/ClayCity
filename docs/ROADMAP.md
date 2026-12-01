# Clay Engine — Development Roadmap

How the feel of the sibling Godot project `Clay_City` is being ported into this
TypeScript + three.js engine, and what comes next.

**Clay_City's own rule, which this project now inherits:** *"Smoothness is the core
value. Character and camera motion must stay super smooth. Never trade it for features."*

---

## The reference map

| Clay_City (Godot 4) | Clay Engine (TS + three.js) | Status |
|---|---|---|
| `player.gd` — velocity smoothing, asymmetric gravity, coyote/buffer | `src/sim/controller.ts` | **Done** |
| `player.gd` — `_begin_move` / `_move_update` MOVE primitive | `src/sim/controller.ts` | **Done** |
| `player.gd` — `_find_ledge` → mantle / hang / climb_up | `src/sim/controller.ts` + `physics.ts` | **Done** |
| `player.gd` — ladder volume, mount/dismount, climb | `src/sim/physics.ts` (`findLadder`) | **Done** |
| `player_rig.gd` — 36 named poses, weighted angle blending | `src/render/character_pose.ts` + `character_mesh.ts` | **Done** |
| `player_rig.gd` — `_pose_climb` two-phase climb | `src/render/character_pose.ts` | **Done** |
| `player_rig.gd` — landing crouch spring, lean, bank | `src/render/character_pose.ts` | **Done** |
| `camera_rig.gd` — SmoothDamp springs, look-ahead, max-lag clamp | `src/render/camera_rig.ts` | **Done** |
| `camera_rig.gd` — asymmetric collision arm, landing dip | `src/render/camera_rig.ts` | **Done** |
| Godot physics interpolation (`get_physics_interpolation_fraction`) | `src/core/loop.ts` (`alpha`) + renderer | **Done** |
| `kart.gd` — steering filter, yaw easing, grip/drift, boost | `src/sim/kart.ts` | **Done** |
| `track_world.gd` — Catmull-Rom → arc-length resample → banking | `src/sim/kart.ts` + `data/tracks/*.json` | **Done** |
| `kart_director.gd` — laps by signed arc length | `src/sim/kart.ts` | **Done** |
| `kart_ai.gd` — racing line from curvature, S-bend damping | `src/sim/kart.ts` | **Done** |
| `district.gd` — painted 16×16 zone layout, knob set, two RNG channels | `src/gen/place_params.ts` + `src/ui/PlaceMaker.tsx` | **Done** |
| `district.gd` — facade rules (windows every other floor, doors at base) | `src/gen/world_gen.ts` | **Next** |
| `clay.gdshader` — vertex-colour clay, plaster grain, glass, dither dissolve | `src/render/materials.ts` | **Next** |
| `world_look.gd` — Day/Dusk/Night lighting presets | `src/render/lighting.ts` | **Next** |
| `audio.gd` — Music/SFX/Ambience buses, SFX pool, pitch jitter | `src/audio/` | **Next** |
| `tools/*.py` — 48 CC0 `.glb` props, vehicles, weapons, characters | `src/render/` (glTF loader) | **Next** |
| `possible assets/UAL2` — CC0, 46 animation clips | `src/render/character_pose.ts` | **Optional** |

---

## Phase 1 — Smoothness (complete)

The three things that made movement feel bad, and what fixed them.

### 1.1 The velocity blend was a single-frame snap

```ts
// before — reached 70% of the target speed in one frame
const alpha = clamp(rate * dt, 0, 1);   // rate = 42
actor.velocity.x += (targetVx - actor.velocity.x) * alpha;
```

```ts
// after — the reference's time constants, which is what the player perceives
const k = 1 - Math.exp(-rate * dt);
actor.velocity.x += (targetVx - actor.velocity.x) * k;
```

| | ground accel | ground decel | air |
|---|---|---|---|
| before | 42/s (24 ms) | 32/s | 18/s |
| after | 11/s (91 ms) | 13/s (77 ms) | 3.5/s (286 ms) |

The rate is chosen by comparing the target speed with the current speed, so
pressing into a turn decelerates and releasing accelerates.

### 1.2 The jump arc was symmetric and floaty

Gravity now differs by direction, and releasing the jump early cuts the rise:

| | value | effect |
|---|---|---|
| `FALL_GRAVITY_MULT` | 1.55 | falling is faster than rising — a snappy arcade arc |
| `JUMP_RELEASE_MULT` | 2.4 | releasing jump early multiplies gravity: tap = hop, hold = full arc |

### 1.3 A 60 Hz world on a 144 Hz display looked like a slideshow

The simulation steps at a fixed 1/60 s. The renderer used to draw the raw
simulation state, so on a faster display the motion repeated every other frame.

`FixedLoop` now exposes `alpha` (the fraction of the way to the next step), and
actors, vehicles and the camera focus are drawn at
`lerp(previousState, currentState, alpha)`. The physics is untouched; only the
drawing is interpolated.

### 1.4 Landing had no consequences

A landing now produces an impact value (read by the camera for its dip and by
the rig for its crouch spring), rolls past 3.2 m of fall, and staggers the
actor for 0.28 s when it lands without momentum.

---

## Phase 2 — Character animation (complete)

`src/render/character_pose.ts` holds the pose system; `character_mesh.ts` drives it.

- **Named poses**, blended by weight. Weights ease toward the active pose at
  11/s, or 16/s during a scripted traversal so mantles snap in.
- The blend is a **weight-normalised angle average**, not a sum.
- **Climb** is a two-phase pose: reach and pull up (0–55% of the move), then
  step over (50–100%), with the spine bowing through the middle.
- **Ladder cadence is driven by distance**, not time — one full cycle per
  0.5 m climbed, so the animation always matches the climb speed.
- **Additive layers** on top of the blend: a landing crouch spring (ω ≈ 13 rad/s,
  ζ ≈ 0.58, so it dips and settles), a forward lean from acceleration (±0.22 rad)
  and turn banking from yaw rate (±0.32 rad).
- The **run cycle advances with distance travelled**, so stride length shortens
  as speed rises (0.4 m walking → 0.95 m sprinting) instead of the legs just
  spinning faster.
- The **body turns as an arc** (13/s) while the collision capsule turns
  instantly, which is what makes a turn read as a turn rather than a snap.

---

## Phase 3 — Camera (complete)

- **Critically damped springs** (Unity `SmoothDamp`) replace the position lerp.
  Vertical is deliberately slower than horizontal so hops do not jolt the frame.
- **Look-ahead** from velocity, smoothed slowly enough to read as a drift.
- **Max-lag clamp** — a long fall can never leave the frame.
- **Asymmetric collision arm** — snaps in instantly when blocked, retracts slowly,
  so the camera does not pop out of a wall.
- **Landing dip** on a hard landing, recovered by the spring.
- **Speed FOV kick** for vehicles.

---

## Phase 4 — Map maker and randomness (complete)

`src/gen/place_params.ts` and `src/ui/PlaceMaker.tsx`.

The important part is the **two randomness channels**:

- **Structural** — an ordered seeded RNG. Draw count defines the world's shape
  (hill slope, peak, footprints, heights, stairs, ladders). Brittle by nature.
- **Decoration** — a **position hash**, not a stream. Order-independent, so
  inserting or removing a structural draw never moves a window, railing or plant.

The reference's rule is explicit: *"Decoration randomness must use position hashes,
never `_rng`, or seeds/share codes change."* Keeping the two apart is what makes a
share code stable across refactors.

Also included: the 16×16 painted zone layout (auto / plaza / street / low / tall /
garden / empty, plus a peak brush), the 17 world knobs in three groups, and a
`CLAY1-` share code that round-trips the whole configuration.

**Still to wire up:** `src/gen/world_gen.ts` must consume `makeStructuralRng(seed)`
for structure and `decorHash(seed, …)` for decoration, and the generator must read
the knob set and the zone layout.

---

## Phase 5 — Racing (complete)

`src/sim/kart.ts`, `src/render/road_ribbon.ts` and `data/tracks/*.json`.

- **Track geometry**: dense centripetal Catmull-Rom → resample to even arc
  length at 1 m → curvature over a 9-sample window → banking over ±12 samples.
- **Laps count by signed arc length**, so a lap can only be completed by driving
  the whole loop. Cutting across the infield gains nothing; driving backwards
  loses ground.
- **Steering is a rate-limited filter** (9/s when reversing direction, 5/s
  otherwise), and the **yaw rate eases exponentially** toward its target.
- **Speed-dependent steering falloff** — tight bends at speed need a drift.
- **Grip 0.85 → drift grip**, and a **drift escalates into boost** (1.0 s → 0.75 s
  of boost; 2.2 s → 1.3 s).
- **AI follows a racing line** derived from the track's curvature, with S-bend
  damping, a per-racer wobble, avoidance, and a speed cap derived from the
  corner radius.

### The road surface

The circuit is drawn as a **ribbon mesh**, not stamped into the world as road
tiles. A racing circuit is a smooth spline that does not follow the tile grid
and runs well outside the town's footprint — the reference project draws its
road the same way.

Three things were wrong the first time and had to be fixed:

- The ribbon was **coplanar with the ground plane** it was drawn over, so only
  the raised kerbs were visible. It is now lifted 3 cm.
- The kerbs were built **inwards from the road edge**, so they cut across the
  middle of the road instead of framing it.
- The ribbon followed the terrain **sample by sample**, so it dipped below the
  ground wherever the terrain rose and punched a hole in the surface. It is
  now planar, which is also how a real circuit is graded.

Frustum culling is off for the ribbon: it is one mesh spanning the whole
circuit, so its bounding sphere is larger than the frustum near one end of the
track, and the road used to vanish from there.

### A note on measuring frame rate here

The headless browser used for verification is **fill-rate bound** — the same
scene reads 144 fps when the camera looks at empty background and 20 fps when
the town fills the screen. An A/B with the road removed entirely changed
nothing. Frame-rate numbers measured in that environment are not
representative of real hardware, so the smoothness work was verified by
construction (decoupled sim and render, interpolated draws, springs rather
than lerps) rather than by the counter.

---

## Phase 6 — Controls, clay look and per-mode maps (complete)

### 6.1 Genre-conventional controls

Each mode now has the controls players already know from that genre, rather than
six generic profiles shared across twelve modes.

- **The RTS follows the Command & Conquer Generals scheme.** Left-click selects,
  dragging draws a selection box, and right-click is *contextual*: ground means
  move, an enemy means attack, a damaged friendly building means repair, a crate
  means gather. A arms attack-move, S stops, H holds position, G guards, F centres
  the camera on the selection, Ctrl+A selects everything, Delete destroys, and
  1-9 are control groups with Ctrl assigning and a double tap cycling. Shift
  queues an order behind the current one.
- **Racing** has Space for drift and Shift for boost, rather than borrowing Jump
  and Sprint.
- **Tower defense** has U to upgrade and Space to call the wave early.
- The camera pan intent is a separate axis from the movement intent, which is
  what lets WASD pan the camera while S stays free to mean "Stop".

### 6.2 The clay shader

`src/render/clay_shader.ts`. The plaster grain is two octaves of *interpolated*
value noise rather than raw per-cell hashes, which read as salt and pepper rather
than plaster. The clay is matte — specular scaled to a quarter, roughness up,
metalness gone.

The **dither dissolve** erases geometry between the camera and the player, so you
never lose your character behind a building. It is a screen-space ordered dither,
so it is stable and needs no transparency sorting. A sphere around the focus is
never dissolved, which keeps the player's own body and their vehicle intact.

### 6.3 Time of day

Day, dusk and night presets dress the whole engine: haze, ambient, sun direction,
colour and energy, exposure, the window glow and the fog. The dark mode toggle
*is* the night preset, so the interface and the world cannot disagree — there is
one setting, not two.

### 6.4 Building facade rules

The reference's buildings are procedural, not models, and the rules are ported:

- Footprints 1–3 × 1–3 cells at a uniform height; taller buildings on some plots.
- **Windows only on alternating floors** (`(floor + buildingParity) % 2 === 1`).
- **Doors and arches only at the base level** of an exposed face.
- A **cornice band** at the roof and a darker **plinth** at the base.

### 6.5 The map maker drives the generator

The map maker produced a parameter set that nothing read. It now shapes the world:
size rescales the place, density is building attempts per cell, height caps the
floors, alleys reserve corridors, and the painted 16×16 layout and the hill peak
both apply. Each place and each generator carries a curated block on top of a
baseline, so a place only states what it changes.

Each map now guarantees what its mode needs: the RTS bases keep a buildable
apron, the tower defense lane is clear with pads beside it, the parkour summit has
a ladder and stairs, the arena maps are mirrored tile by tile so both teams get
the same fight, and the survival field has clustered cover rather than noise.

### 6.6 Still to come from the reference

- **Per-building colour.** `TilePlacement` has no colour field and the tile
  mesher hands every instance one of five fixed materials, so a building is
  either `clayPrimary` or `claySecondary` rather than a tinted blend of its own.
  A real tint needs an instance colour on the placement and a matching mesher
  change.
- **Dedicated prop tiles.** The reference has plants, domes, scaffolds and
  lanterns as real pieces; this engine substitutes existing tile ids.
- **The CC0 asset library.** `Clay_City/possible assets` holds **48 Blender-made
  `.glb` files** — 26 props, 9 weapons, 5 vehicles, 5 army pieces, 3 characters —
  flat shaded, no textures, no UVs, with the clay look carried entirely by
  material naming (`Body`, `Accent`, `Dark`, `Trim`). They are CC0 (Quaternius)
  and can be loaded straight into three.js and re-tinted by material name prefix.
  `Clay_City/game/tools/*.py` (1,855 lines of Blender Python) generate them, so
  the pipeline is reproducible.

  There is also `possible assets/Universal Animation Library 2[Standard]` — **CC0**,
  46 clips including `ClimbUp_1m`, `Slide_Start/Loop/Exit`, `NinjaJump_*`,
  `Sword_Regular_A/B/C`, `Hit_Knockback`, `Idle_Shield_*`, `Walk_Carry_Loop`. The
  reference project deliberately does not use it ("Never use the raw UAL mannequins"),
  but the *clips* are a legitimate option for Clay Engine later, and would slot into
  the pose system as a clip-driven layer over the same joints.

**Not to be ported:** `MarkovJunior/`. The reference keeps it as reference only and
never ships it. This engine already has its own WFC and Markov implementation in
`src/gen/`.

---

## Phase 7 — Audio (next)

---

## Phase 8 — The loud, obvious faults (complete)

A pass over the whole game looking for what a player would call broken, rather
than what a design document would call missing.

### The shooters were silent
The AI's burst-fire cadence encoded its phase in the sign of a timer that only
ever counted down, so the recovery branch could never run. Every actor fired one
burst at the start of its life and then stayed silent for the rest of the
round. The phase is a flag of its own now.

### The road was broken four ways
- a metre of missing tarmac at the start/finish line, because the ribbon never
  closed the loop;
- the left kerb wound backwards, so it faced down, was lit as if it were under
  the road and was culled from above;
- the centre line drawn as two nine-centimetre stubs with a nine-decimetre gap,
  because the length and width constants were used swapped;
- the ribbon sat at the highest point of the whole circuit, so it floated three
  metres in the air on one track and sank into the town's clay on another.

The ribbon now closes the loop, wraps its frame at the seam like the spline
the kart drives on, follows the terrain section by section, and is split into
chunks so the frustum can cull it.

### The circuit ran beside the city
The authored track files were drawn against a much larger map than the generator
produces — harbour_loop's circuit spanned 126 by 94 metres against a 52 by 52
town — so it ran across open ground with the town's real street network
sitting unused next to it. The place's own path is already a closed loop
through the streets, and the road tiles are already laid along it, so it is
now the preferred circuit.

### The climb was never played
A climb-up and a vault share the move id `parkour_vault`, and the pose
selector checked the move id first, so a climb-up played the vault pose: the
arms never went overhead and the character never stepped over the lip.

### Creative mode had no guns or cars
It now has a placement catalogue covering **16 blocks, 10 vehicles, 12 guns,
5 strategy buildings, 3 defence towers and 31 props**, and the pieces are
real: a vehicle is drivable with the same controller the racing mode uses, and
a gun is a display you can take and fire. The left mouse button no longer
places a tile *and* fires, and every tile is in the hotbar rather than eight
of sixteen.

### The frame cost
One practical light instead of three; the lantern pool only built for the
presets that light up; a 1024 shadow map over the map rather than the world;
the pixel ratio capped at 1.5; the combat VFX pooled so a shot no longer
compiles a shader; and the weapon meshes merged, which takes a rifle from
thirteen meshes to five.

---

## Phase 9 — The weapon, the climb and the frame

### The weapon was held in the wrong hand, and pointed over the head

The gun's origin is at the grip with the barrel running forward along the
weapon's own +Z, and it hangs off the forearm. So raising the arm to aim swung
the barrel up with it, and the weapon ended up pointing over the character's
head. The anchor now turns the barrel against the arm's real world
orientation, computed with a quaternion, because the arm swings sideways as
well as forward and the angles along the chain do not simply add up.

The weapon was also in the character's **left** hand, which put it on the far
side of the body from the supporting arm: the handguard sat 0.7 m from the
supporting shoulder when the arms are 0.73 m long, so the support hand could
never reach it and the weapon was only ever held one-handed. It is now in the
right hand, and the supporting arm is posed to come across the body and under
the barrel.

The support arm also only came up when aiming down the sights. A weapon that
is merely carried is still held with both hands.

### The climb's progress was not interpolated

The reference interpolates a scripted move's progress across the frame:

    t = move_t - dt + interpolation_fraction * dt

Ours read the raw simulation value, so on a display running faster than the
sixty hertz simulation the pose held the same angle for a whole frame and
then jumped. The position was already interpolated; only the progress was not.

### The frame

- The simulation no longer runs five times a frame to catch up; it runs twice
  and drops the surplus, so a slow machine slows down instead of collapsing.
- The ray march is a DDA voxel traversal rather than eight-centimetre steps
  with a string key per step.
- The per-frame actor and prop scans go through a spatial hash instead of
  being quadratic.
- The pose system stopped allocating about a hundred objects per actor per
  frame.
- The minimap draws its tiles once into a world-sized layer and blits it,
  and redraws about eleven times a second instead of twenty.

---

## Phase 10 — The sound

Music, effects and ambience now run on their own buses feeding a master, each
with a mute and a volume, with the volume stored linearly and applied in
decibels. The settings panel has a mixer.

Footsteps are synthesised per surface — stone, wood, grass, gravel and water
each have their own timbre — and the surface comes from the tile under the
foot. The interface gives every button a click and a hover. The ambient bed
follows the time of day, the daytime has the occasional bird, and the kart's
engine note is synthesised from its speed.

Three things had to be got right for any of it to work:

- The ambience bus stored its volume under a key built from the bus name, so
  it was stored under `ambience_vol` while the settings held `amb_vol`. The
  volume came back undefined and the audio graph was handed a non-finite
  value, which took the whole app down.
- An audio context may only start inside a user gesture, and the app boots a
  background session on load, which is not one. The context is created by a
  click and nothing else: a hover, a footstep and the frame loop use the
  graph only if it already exists.
- The mix is shared, so the music and the combat sounds use the bus system's
  context rather than one of their own.

---

## Phase 11 — Still to come

- **The gun hold.** The weapon is in the right hand and the pose reads, but
  the left arm does not yet support the barrel the way the reference does.
- **Per-mode asset sets.** The strategy and defence pieces exist in the
  catalogue; they need their own models rather than standing in for blocks.
- **The path drawer works but wants more.** The engine, the painter and the
  mode wiring are all in place, the button is on the place and seed screen for
  racing and tower defense, and the drawn line wins over the authored one. It
  still needs the town to be generated *around* the drawn road rather than
  beside it.
- **A spatial hash** for the actors and props. The per-frame scans are
  O(n²) and cost about 0.3 ms at today's actor counts, but they are the
  thing that will bite when the mode sizes go up.
- **A DDA voxel traversal** for `raycastTiles`, which currently walks the
  world in eight-centimetre steps and builds a string key per step.


The reference's bus layout — Music / SFX / Ambience, built in code with no preset
file — plus a 10-voice SFX pool that picks a random variant with pitch jitter, so
a burst of gunfire is not the same sample ten times. Footsteps switch by surface.
Every button in the reference gets click and hover sounds for free.

This engine's `src/audio/` is currently 475 lines: a lo-fi music toggle and a
single combat SFX engine.
