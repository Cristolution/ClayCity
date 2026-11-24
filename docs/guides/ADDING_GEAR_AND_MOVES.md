# How to Add New Gear, Weapons & Moves

All weapons/items live in `/data/gear/gear.json` and all acrobatic/action moves live in `/data/moves/moves.json`. Both automatically appear in the **Catalog** UI.

---

## Part A: Adding New Gear / Weapons

### 1. Define the Item in `/data/gear/gear.json`

```json
{
  "id": "smg",
  "name": "Clay SMG",
  "description": "High-cadence compact carbine built for close-quarters stairwells.",
  "slot": "primary",
  "behaviour": "hitscan",
  "damage": 16,
  "fireRate": 12.5,
  "range": 38,
  "spread": 0.048,
  "pellets": 1,
  "magSize": 36,
  "reloadTime": 1.25,
  "projectileSpeed": 92
}
```

#### Supported Fields (`GearDefinition` in `src/core/types.ts`)
- `slot`: `'primary' | 'secondary' | 'melee' | 'utility'`
- `behaviour`: `'hitscan' | 'projectile' | 'melee' | 'thrown_bomb' | 'tool'`
- `splashRadius`: Optional radius (in meters) for explosive `thrown_bomb` / `projectile` gear.

### 2. Add a 3D Low-Poly Mesh in `src/render/gear_mesh.ts`

Add a branch in `buildGearMesh(gear, materials)` matching your `gear.id` (or `gear.behaviour`):

```ts
} else if (gear.id === 'smg') {
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.36), materials.recessDark);
  receiver.position.set(0, 0.02, 0.18);
  g.add(receiver);

  const shroud = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.08, 0.22), materials.clayTrim);
  shroud.position.set(0, 0.03, 0.24);
  g.add(shroud);

  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.18, 0.05), materials.accent);
  mag.position.set(0, -0.09, 0.22);
  mag.rotation.x = 0.15;
  g.add(mag);
}
```

### 3. Combat Logic (`src/sim/combat.ts`)
- `hitscan`, `projectile`, `melee`, and `thrown_bomb` behaviours work out of the box inside `stepActorCombat`.
- If you add a brand-new `behaviour` (e.g., `'beam'` or `'shield'`), add it to `GearDefinition['behaviour']` in `src/core/types.ts` and handle it inside `stepActorCombat` (`src/sim/combat.ts`).
- Remember: **Keep AI fairness intact** — AI shots already scale down via `AI_HITSCAN_DAMAGE_SCALE` and `AI_MELEE_DAMAGE_SCALE` in `src/sim/combat.ts` so players are never insta-killed.

### 4. Granting Gear to Actors
- Add the new gear ID to `defaultGearIds` in `/data/games/games.json` or pass `gearIds: ['smg', 'pistol']` to `world.spawnActor(...)`.
- Players can cycle gear in-game using weapon keys or Gamepad `RB`.

---

## Part B: Adding New Acrobatic / Action Moves

### 1. Define the Move in `/data/moves/moves.json`

```json
{
  "id": "wall_kick",
  "name": "Wall Kick",
  "description": "Spring upward and away from masonry facades mid-air.",
  "kind": "front_flip",
  "duration": 0.45,
  "cooldown": 0.8,
  "forwardImpulse": 6.5,
  "upImpulse": 7.8,
  "invulnerable": false,
  "hotkeyHint": "Z"
}
```

- Note: If you introduce a new `MoveDefinition['kind']`, update the union in `src/core/types.ts` and `src/core/data_registry.ts` (`validate_data.ts` checks valid kinds if typed).

### 2. Trigger & Physics (`src/sim/moves.ts`)
- `tryStartMove(actor, moveId, yaw)` applies `forwardImpulse`, `upImpulse`, and cooldown tracking automatically from JSON stats.
- `CharacterDefinition.defaultMoveIds` (`/data/characters/characters.json`) maps `move1` (`Z`) and `move2` (`X`) slots per character archetype.

### 3. Procedural Character Animation (`src/render/character_mesh.ts`)
Add an animation pose branch inside `animateCharacterRig(rig, actor, dt)` checking `actor.activeMoveId === '<your_move_id>'` and smoothly interpolating `rig.bodyPivot`, `rig.torso`, `rig.leftArm`, `rig.rightArm`, `rig.leftLeg`, and `rig.rightLeg`.
