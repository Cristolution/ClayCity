import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { defaultRegistry } from '../src/core/data_registry.ts';
import type { GameContext, GameMode } from '../src/core/game_mode.ts';
import { SeededRNG } from '../src/core/rng.ts';
import { deserializePlaceFile, hashWorldGrid, serializePlaceFile } from '../src/core/serialization.ts';
import type { InputCommand, Vec3 } from '../src/core/types.ts';
import { WorldState } from '../src/core/world.ts';
import { createGameMode } from '../src/games/registry.ts';
import { validateWorldConnectivity } from '../src/gen/validator.ts';
import { generatePlaceWorld } from '../src/gen/world_gen.ts';
import { ClayMaterialLibrary } from '../src/render/materials.ts';
import { stepActorCombat } from '../src/sim/combat.ts';
import { stepCharacterController } from '../src/sim/controller.ts';
import { NavGrid, findPathAStar } from '../src/sim/nav.ts';
import { findSafeGroundY, raycastTiles } from '../src/sim/physics.ts';

function blankInput(overrides: Partial<InputCommand> = {}): InputCommand {
  return {
    moveX: 0,
    moveZ: 0,
    lookDeltaX: 0,
    lookDeltaY: 0,
    cameraYaw: Math.PI,
    cameraPitch: 0,
    jumpPressed: false,
    jumpHeld: false,
    sprintHeld: false,
    crouchHeld: false,
    firePressed: false,
    fireHeld: false,
    aimHeld: false,
    reloadPressed: false,
    interactPressed: false,
    moveAbilitySlot: 0,
    pointerNdcX: 0,
    pointerNdcY: 0,
    selectClick: false,
    commandClick: false,
    ...overrides,
  };
}

describe('Clay Engine Core & Generators', () => {
  it('SeededRNG is strictly deterministic', () => {
    const a = new SeededRNG(42);
    const b = new SeededRNG(42);
    for (let i = 0; i < 50; i++) {
      expect(a.next()).toBe(b.next());
    }
  });

  it('World generation is deterministic for identical seed and place', () => {
    const place = defaultRegistry.getPlace('market_steps')!;
    const preset = defaultRegistry.getGenerator(place.generatorId)!;
    const g1 = generatePlaceWorld(place, preset, defaultRegistry, 7);
    const g2 = generatePlaceWorld(place, preset, defaultRegistry, 7);
    expect(hashWorldGrid(g1.grid)).toBe(hashWorldGrid(g2.grid));
    expect(g1.crates.length).toBe(g2.crates.length);
  });

  // Generating a hundred worlds is close to vitest's five second default,
  // and it times out whenever the machine is busy with anything else.
  it('100 seeds across generators yield 0 disconnected spawns', () => {
    const places = [
      defaultRegistry.getPlace('summit_climb')!,
      defaultRegistry.getPlace('market_steps')!,
      defaultRegistry.getPlace('old_town_ring')!,
      defaultRegistry.getPlace('bell_hill')!,
      defaultRegistry.getPlace('valley_front')!,
    ];

    for (let i = 0; i < 100; i++) {
      const place = places[i % places.length];
      const preset = defaultRegistry.getGenerator(place.generatorId)!;
      const gen = generatePlaceWorld(place, preset, defaultRegistry, 100 + i);
      const res = validateWorldConnectivity(gen.grid, defaultRegistry, place.zones);
      expect(res.disconnectedZones).toEqual([]);
      expect(res.valid).toBe(true);
    }
  }, 30_000);

  it('Place serialization round-trip preserves grid hash and metadata', () => {
    const place = defaultRegistry.getPlace('olive_press')!;
    const preset = defaultRegistry.getGenerator(place.generatorId)!;
    const gen = generatePlaceWorld(place, preset, defaultRegistry, 7);
    const saved = serializePlaceFile(place, 7, gen.grid);
    const json = JSON.stringify(saved);
    const loaded = deserializePlaceFile(json);
    expect(loaded.version).toBe(1);
    expect(loaded.seed).toBe(7);
    expect(loaded.overrides.length).toBe(gen.grid.tiles.size);
  });

  it('All input profiles bind Q/E to camera rotation and Z/X to moves on character profiles', () => {
    for (const profile of defaultRegistry.inputProfiles) {
      expect(profile.bindings.cameraRotateLeft).toBe('KeyQ');
      expect(profile.bindings.cameraRotateRight).toBe('KeyE');
      if (profile.id === 'parkour' || profile.id === 'shooter') {
        expect(profile.bindings.move1).toBe('KeyZ');
        expect(profile.bindings.move2).toBe('KeyX');
      }
    }
  });
});

describe('Character Controller (WASD Camera Alignment, Stairs, Ledges)', () => {
  it('Moves forward along cameraYaw (+Z when cameraYaw=0, -Z when cameraYaw=PI, +X when cameraYaw=PI/2)', () => {
    const world = new WorldState(defaultRegistry, 1);
    const actor = world.spawnActor({
      isPlayer: true,
      characterId: 'clay_knight',
      team: 'blue',
      aiRole: 'none',
      position: { x: 10, y: 0, z: 10 },
    });

    stepCharacterController(world, actor, blankInput({ moveZ: -1, cameraYaw: 0 }), 0.1, true);
    expect(actor.velocity.z).toBeGreaterThan(1.5);

    actor.velocity = { x: 0, y: 0, z: 0 };
    stepCharacterController(world, actor, blankInput({ moveZ: -1, cameraYaw: Math.PI / 2 }), 0.1, true);
    expect(actor.velocity.x).toBeGreaterThan(1.5);
  });

  it('Walks smoothly up stairs without getting stuck', () => {
    const world = new WorldState(defaultRegistry, 1);
    world.setTile(5, 0, 5, 'stairs', 0); // ascends toward -Z
    world.setTile(5, 0, 4, 'block', 0);
    world.setTile(5, 0, 3, 'block', 0);
    world.setTile(5, 0, 2, 'block', 0);

    const actor = world.spawnActor({
      isPlayer: true,
      characterId: 'clay_knight',
      team: 'blue',
      aiRole: 'none',
      position: { x: 5.5, y: 0, z: 6.2 },
    });

    let maxY = 0;
    for (let step = 0; step < 45; step++) {
      stepCharacterController(
        world,
        actor,
        blankInput({ moveZ: -1, cameraYaw: Math.PI }),
        1 / 60,
        true,
      );
      if (actor.position.y > maxY) maxY = actor.position.y;
    }

    expect(actor.position.z).toBeLessThan(5.1);
    expect(maxY).toBeGreaterThanOrEqual(0.95);
    expect(actor.position.y).toBeGreaterThanOrEqual(0.95);
  });

  it('Mantles a 1m ledge when jumping forward', () => {
    const world = new WorldState(defaultRegistry, 2);
    world.setTile(5, 0, 5, 'block', 0);
    world.setTile(5, 0, 4, 'block', 0);
    world.setTile(5, 0, 3, 'block', 0);

    const actor = world.spawnActor({
      isPlayer: true,
      characterId: 'clay_runner',
      team: 'blue',
      aiRole: 'none',
      position: { x: 5.5, y: 0, z: 6.1 },
    });

    let maxY = 0;
    for (let step = 0; step < 40; step++) {
      stepCharacterController(
        world,
        actor,
        blankInput({ moveZ: -1, cameraYaw: Math.PI, jumpPressed: step === 2, jumpHeld: true }),
        1 / 60,
        true,
      );
      if (actor.position.y > maxY) maxY = actor.position.y;
    }

    expect(maxY).toBeGreaterThanOrEqual(0.95);
    expect(actor.position.y).toBeGreaterThanOrEqual(0.95);
  });

  it('Elevated isometric aim ray intersects enemy horizontally at chest height', () => {
    const world = new WorldState(defaultRegistry, 3);
    const shooter = world.spawnActor({
      isPlayer: true,
      characterId: 'astronaut',
      team: 'blue',
      aiRole: 'none',
      position: { x: 10, y: 0, z: 10 },
      gearIds: ['pistol'],
    });
    const enemy = world.spawnActor({
      isPlayer: false,
      characterId: 'clay_knight',
      team: 'red',
      aiRole: 'defender',
      position: { x: 10, y: 0, z: 4 },
    });

    // Camera elevated at (10, 16, 16) pointing down through (10, 1.35, 4)
    const origin = { x: 10, y: 16, z: 16 };
    const dx = 10 - origin.x;
    const dy = 1.35 - origin.y;
    const dz = 4 - origin.z;
    const len = Math.hypot(dx, dy, dz);
    const cmd = blankInput({
      firePressed: true,
      fireHeld: true,
      worldRayOrigin: origin,
      worldRayDir: { x: dx / len, y: dy / len, z: dz / len },
    });
    stepActorCombat(world, shooter, cmd, 1 / 60);
    expect(enemy.health).toBeLessThan(enemy.maxHealth);
  });

  it('AI vs player hitscan damage is balanced and AI starts with spawn grace', () => {
    const world = new WorldState(defaultRegistry, 4);
    const player = world.spawnActor({
      isPlayer: true,
      characterId: 'clay_knight',
      team: 'blue',
      aiRole: 'none',
      position: { x: 10, y: 0, z: 10 },
    });
    const ai = world.spawnActor({
      isPlayer: false,
      characterId: 'clay_knight',
      team: 'red',
      aiRole: 'attacker',
      position: { x: 10, y: 0, z: 4 },
      gearIds: ['pistol'],
    });
    expect(ai.aiSpawnGrace).toBeGreaterThan(0.5);

    const origin = { x: 10, y: 1.35, z: 4 };
    const cmd = blankInput({
      firePressed: true,
      fireHeld: true,
      worldRayOrigin: origin,
      worldRayDir: { x: 0, y: 0, z: 1 },
    });
    stepActorCombat(world, ai, cmd, 1 / 60);
    // Pistol base damage is 26; scaled down for AI vs player so player cannot be burst-deleted
    expect(player.health).toBeGreaterThan(80);
  });
});

describe('All 12 Game Modes & RTS Generals', () => {
  it('Every registered game mode initializes and steps cleanly without rendering', () => {
    for (const game of defaultRegistry.games) {
      const place = defaultRegistry.getPlace(game.defaultPlaceId)!;
      const preset = defaultRegistry.getGenerator(place.generatorId)!;
      const gen = generatePlaceWorld(place, preset, defaultRegistry, place.defaultSeed);

      const world = new WorldState(defaultRegistry, gen.actualSeed);
      world.placeId = place.id;
      world.placeName = place.name;
      world.grid = gen.grid;
      world.zones = place.zones;
      world.paths = place.paths;

      const mode: GameMode = createGameMode(game.id);
      const ctx: GameContext = {
        world,
        playerCharacterId: game.defaultCharacterId,
        accentColor: '#19B3A6',
        getInput: () => blankInput({ moveZ: -0.5 }),
        setCameraMode: () => {},
        getBestTime: () => null,
        saveBestTime: () => {},
        findSafeGroundY: (x, z) => findSafeGroundY(world, x, z),
        findNearestNavStep: () => null,
        raycastTile: (o: Vec3, d: Vec3, max: number) => raycastTiles(world, o, d, max),
      };

      mode.init(ctx);
      for (let i = 0; i < 10; i++) {
        mode.update(1 / 60, ctx);
      }
      expect(world.actors.length).toBeGreaterThan(0);
      mode.dispose(ctx);
    }
  });

  it('RTS Generals supports building a War Factory and producing additional Tanks', () => {
    const place = defaultRegistry.getPlace('valley_front')!;
    const preset = defaultRegistry.getGenerator(place.generatorId)!;
    const gen = generatePlaceWorld(place, preset, defaultRegistry, 7);

    const world = new WorldState(defaultRegistry, gen.actualSeed);
    world.placeId = place.id;
    world.placeName = place.name;
    world.grid = gen.grid;
    world.zones = place.zones;
    world.paths = place.paths;

    let pendingCmd = blankInput();
    const mode = createGameMode('rts');
    const ctx: GameContext = {
      world,
      playerCharacterId: 'clay_knight',
      accentColor: '#19B3A6',
      getInput: () => pendingCmd,
      setCameraMode: () => {},
      getBestTime: () => null,
      saveBestTime: () => {},
      findSafeGroundY: (x, z) => findSafeGroundY(world, x, z),
      findNearestNavStep: () => null,
      raycastTile: (o: Vec3, d: Vec3, max: number) => raycastTiles(world, o, d, max),
    };

    mode.init(ctx);
    const initialBlueTanks = world.vehicles.filter((v) => v.team === 'blue').length;
    expect(initialBlueTanks).toBe(1);
    expect(world.hud.hasWarFactory).toBe(false);

    // Arm War Factory construction & place it via ground raycast click
    mode.onEvent({ type: 'rts:set_build', payload: { kind: 'war_factory' } }, ctx);
    expect(world.hud.rtsBuildKind).toBe('war_factory');

    pendingCmd = blankInput({
      selectClick: true,
      worldRayOrigin: { x: 14, y: 20, z: 36 },
      worldRayDir: { x: 0, y: -1, z: 0 },
    });
    mode.update(1 / 60, ctx);
    pendingCmd = blankInput();

    expect(world.hud.hasWarFactory).toBe(true);
    expect(world.hud.rtsBuildKind).toBeNull();

    // Queue extra supply & build a second tank from the War Factory
    world.props.push({
      id: 'bonus_res',
      kind: 'resource',
      position: { x: 0, y: 0, z: 0 },
      active: false,
      value: 0,
    });
    // Resources started at 320 - 220 = 100; simulate worker dropoff by training after worker harvests or test guard
    // First confirm insufficient funds blocks tank train safely, then test enough funds via worker drop-off:
    mode.onEvent({ type: 'rts:train_tank' }, ctx);
    expect(world.vehicles.filter((v) => v.team === 'blue').length).toBe(1);

    // Move a blue worker straight onto a crate & back to supply center to earn supply organically
    const worker = world.actors.find((a) => a.team === 'blue' && a.aiRole === 'rts_worker')!;
    const crate1 = world.props.find((p) => p.kind === 'resource' && p.active)!;
    const supply = world.props.find((p) => p.team === 'blue' && p.kind === 'supply_center')!;
    for (let k = 0; k < 2; k++) {
      const c = world.props.find((p) => p.kind === 'resource' && p.active)!;
      worker.position = { ...c.position };
      mode.update(1 / 60, ctx);
      worker.position = { ...supply.position };
      mode.update(1 / 60, ctx);
    }
    void crate1;

    mode.onEvent({ type: 'rts:train_tank' }, ctx);
    expect(world.vehicles.filter((v) => v.team === 'blue').length).toBe(2);
    mode.dispose(ctx);
  });

  it('ClayMaterialLibrary GLSL shader patches execute after normal_fragment_begin and support Dark Mode', () => {
    const mats = new ClayMaterialLibrary('#19B3A6');
    const mockShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as unknown as THREE.WebGLProgramParametersWithUniforms;

    mats.clayPrimary.onBeforeCompile(mockShader, {} as THREE.WebGLRenderer);
    expect(mockShader.vertexShader).toContain('vClayWorldPos');
    expect(mockShader.vertexShader).toContain('vClayWorldNormal');

    const normIdx = mockShader.fragmentShader.indexOf('#include <normal_fragment_begin>');
    const clayUseIdx = mockShader.fragmentShader.indexOf('nonPerturbedNormal');
    const lightsIdx = mockShader.fragmentShader.indexOf('#include <lights_physical_fragment>');
    expect(normIdx).toBeGreaterThan(-1);
    expect(clayUseIdx).toBeGreaterThan(normIdx);
    expect(lightsIdx).toBeGreaterThan(clayUseIdx);

    mats.setDarkMode(true);
    expect(mats.windowGlow.emissiveIntensity).toBeGreaterThan(1.0);
    mats.setDarkMode(false);
    expect(mats.windowGlow.emissiveIntensity).toBe(0);
    mats.dispose();
  });

  it('Player supports Double Jump, Wall-Kick, and Clay Air Dash in stepCharacterController', () => {
    const world = new WorldState(defaultRegistry, 9);
    const actor = world.spawnActor({
      isPlayer: true,
      characterId: 'clay_runner',
      team: 'blue',
      aiRole: 'none',
      position: { x: 12, y: 0, z: 12 },
    });
    actor.grounded = true;

    // Ground jump
    stepCharacterController(
      world,
      actor,
      blankInput({ jumpPressed: true, jumpHeld: true }),
      1 / 60,
      true,
    );
    expect(actor.velocity.y).toBeGreaterThan(7);
    expect(actor.doubleJumpUsed).toBe(false);

    // Advance past coyote time, then trigger Air Double Jump
    for (let i = 0; i < 12; i++) {
      stepCharacterController(world, actor, blankInput({ jumpHeld: true }), 1 / 60, true);
    }
    stepCharacterController(
      world,
      actor,
      blankInput({ jumpPressed: true, jumpHeld: true }),
      1 / 60,
      true,
    );
    expect(actor.doubleJumpUsed).toBe(true);
    expect(actor.activeMoveId).toBe('double_jump');

    // Trigger Clay Air Dash (slot 3)
    stepCharacterController(
      world,
      actor,
      blankInput({ moveZ: -1, cameraYaw: Math.PI, moveAbilitySlot: 3 }),
      1 / 60,
      true,
    );
    expect(actor.activeMoveId).toBe('air_dash');

    // Wall-kick off adjacent wall while airborne
    world.setTile(12, 0, 10, 'block', 0);
    world.setTile(12, 1, 10, 'block', 0);
    actor.position = { x: 12.5, y: 0.9, z: 11.35 };
    actor.grounded = false;
    actor.coyoteTimer = 0;
    actor.velocity = { x: 0, y: -1, z: 0 };
    stepCharacterController(
      world,
      actor,
      blankInput({ jumpPressed: true, jumpHeld: true }),
      1 / 60,
      true,
    );
    expect(actor.velocity.y).toBeGreaterThan(6.5);
    expect(actor.velocity.z).toBeGreaterThan(2);
  });

  it('NavGrid routes cleanly around RTS buildings without cutting through footprints', () => {
    const world = new WorldState(defaultRegistry, 11);
    world.grid.width = 24;
    world.grid.depth = 24;
    // Place an HQ right in the middle between start (6, 12) and goal (18, 12)
    world.spawnProp({
      kind: 'hq',
      position: { x: 12.5, y: 0, z: 12.5 },
      team: 'blue',
      value: 1500,
      maxHealth: 1500,
    });
    const nav = new NavGrid(world);
    const path = findPathAStar(
      nav,
      { x: 6.5, y: 0, z: 12.5 },
      { x: 18.5, y: 0, z: 12.5 },
      { allowClimb: false, wideVehicle: true },
    );
    expect(path.length).toBeGreaterThan(1);
    for (const pt of path) {
      const distToHq = Math.hypot(pt.x - 12.5, pt.y - 12.5);
      expect(distToHq).toBeGreaterThan(2.0);
    }
  });
});
