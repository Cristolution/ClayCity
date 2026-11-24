import { describe, expect, it } from 'vitest';
import { defaultRegistry } from '../src/core/data_registry.ts';
import { FixedLoop } from '../src/core/loop.ts';
import type { InputCommand } from '../src/core/types.ts';
import { WorldState } from '../src/core/world.ts';
import { stepCharacterController } from '../src/sim/controller.ts';
import { findLadder } from '../src/sim/physics.ts';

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

const DT = 1 / 60;

function step(
  world: WorldState,
  actor: ReturnType<WorldState['spawnActor']>,
  input: InputCommand,
  frames: number,
): void {
  for (let i = 0; i < frames; i++) {
    stepCharacterController(world, actor, input, DT, true);
  }
}

describe('Movement feel', () => {
  it('reaches the target speed exponentially rather than in a single frame', () => {
    const world = new WorldState(defaultRegistry, 1);
    const actor = world.spawnActor({
      isPlayer: true,
      characterId: 'clay_knight',
      team: 'blue',
      aiRole: 'none',
      position: { x: 10.5, y: 0, z: 10.5 },
    });

    stepCharacterController(world, actor, blankInput({ moveZ: -1 }), DT, true);
    const afterOneFrame = Math.hypot(actor.velocity.x, actor.velocity.z);

    // The old blend reached 70% of the target in one frame. The new one uses
    // an 11/s time constant, so a single frame must be a small fraction of
    // the walk speed of 5.8 m/s.
    expect(afterOneFrame).toBeLessThan(1.0);
    expect(afterOneFrame).toBeGreaterThan(0);

    step(world, actor, blankInput({ moveZ: -1 }), 120);
    const settled = Math.hypot(actor.velocity.x, actor.velocity.z);
    expect(settled).toBeGreaterThan(5.5);
    expect(settled).toBeLessThan(5.9);
  });

  it('decelerates smoothly to a stop instead of halting dead', () => {
    const world = new WorldState(defaultRegistry, 1);
    const actor = world.spawnActor({
      isPlayer: true,
      characterId: 'clay_knight',
      team: 'blue',
      aiRole: 'none',
      position: { x: 10.5, y: 0, z: 10.5 },
    });

    step(world, actor, blankInput({ moveZ: -1 }), 120);
    const moving = Math.hypot(actor.velocity.x, actor.velocity.z);
    expect(moving).toBeGreaterThan(5);

    step(world, actor, blankInput(), 1);
    const afterRelease = Math.hypot(actor.velocity.x, actor.velocity.z);
    expect(afterRelease).toBeLessThan(moving);
    expect(afterRelease).toBeGreaterThan(moving * 0.6);
  });

  it('falls faster than it rises', () => {
    const world = new WorldState(defaultRegistry, 1);
    const actor = world.spawnActor({
      isPlayer: true,
      characterId: 'clay_knight',
      team: 'blue',
      aiRole: 'none',
      position: { x: 10.5, y: 0, z: 10.5 },
    });

    stepCharacterController(
      world,
      actor,
      blankInput({ jumpPressed: true, jumpHeld: true }),
      DT,
      true,
    );
    const rise1 = actor.velocity.y;
    stepCharacterController(world, actor, blankInput({ jumpHeld: true }), DT, true);
    // The rise is cut by plain gravity.
    const riseRate = rise1 - actor.velocity.y;

    const world2 = new WorldState(defaultRegistry, 1);
    const falling = world2.spawnActor({
      isPlayer: true,
      characterId: 'clay_knight',
      team: 'blue',
      aiRole: 'none',
      position: { x: 10.5, y: 40, z: 10.5 },
    });
    stepCharacterController(world2, falling, blankInput(), DT, true);
    const fall1 = falling.velocity.y;
    stepCharacterController(world2, falling, blankInput(), DT, true);
    const fallRate = Math.abs(falling.velocity.y - fall1);

    // A 1.55x fall multiplier means the fall accelerates quicker than the
    // rise decelerates.
    expect(fallRate).toBeGreaterThan(riseRate);
    expect(fallRate / riseRate).toBeCloseTo(1.55, 1);
  });

  it('refreshes the coyote timer the moment a traversal ends', () => {
    const world = new WorldState(defaultRegistry, 1);
    world.setTile(5, 0, 5, 'block', 0);
    world.setTile(5, 0, 4, 'block', 0);

    const actor = world.spawnActor({
      isPlayer: true,
      characterId: 'clay_runner',
      team: 'blue',
      aiRole: 'none',
      position: { x: 5.5, y: 0, z: 6.2 },
    });

    let sawMantle = false;
    for (let i = 0; i < 120; i++) {
      stepCharacterController(
        world,
        actor,
        blankInput({ moveZ: -1, jumpHeld: true }),
        DT,
        true,
      );
      if (actor.moveKind === 'mantle') sawMantle = true;
      // Stop the moment the mantle has finished and the actor is standing
      // on the ledge, before it walks off the end of the row.
      if (sawMantle && actor.movePhase === 'free' && actor.position.y > 0.9) break;
    }
    expect(actor.position.y).toBeGreaterThanOrEqual(0.95);
    expect(actor.coyoteTimer).toBeGreaterThan(0);
  });
});

describe('Scripted traversal', () => {
  it('mantles a low ledge through the scripted move system', () => {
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

    let sawMantle = false;
    for (let i = 0; i < 120; i++) {
      stepCharacterController(
        world,
        actor,
        blankInput({ moveZ: -1, jumpHeld: true }),
        DT,
        true,
      );
      if (actor.moveKind === 'mantle') sawMantle = true;
      // Stop as soon as the actor is standing on the ledge, before it walks
      // off the far end of the row.
      if (sawMantle && actor.movePhase === 'free' && actor.position.y > 0.9) break;
    }

    expect(sawMantle).toBe(true);
    expect(actor.position.y).toBeGreaterThanOrEqual(0.95);
    expect(actor.movePhase).toBe('free');
  });

  it('catches a high ledge and hangs from it', () => {
    const world = new WorldState(defaultRegistry, 3);
    // A two-block wall: too tall to mantle, low enough to catch.
    world.setTile(5, 0, 5, 'block', 0);
    world.setTile(5, 1, 5, 'block', 0);
    world.setTile(5, 0, 4, 'block', 0);

    const actor = world.spawnActor({
      isPlayer: true,
      characterId: 'clay_runner',
      team: 'blue',
      aiRole: 'none',
      position: { x: 5.5, y: 0, z: 6.1 },
    });

    let sawHang = false;
    for (let i = 0; i < 120; i++) {
      stepCharacterController(
        world,
        actor,
        blankInput({ moveZ: -1, jumpPressed: i === 3, jumpHeld: true }),
        DT,
        true,
      );
      if (actor.moveKind === 'hang') sawHang = true;
    }

    expect(sawHang).toBe(true);
  });

  it('pulls the actor up over the lip when climbing from a hang', () => {
    const world = new WorldState(defaultRegistry, 4);
    world.setTile(5, 0, 5, 'block', 0);
    world.setTile(5, 1, 5, 'block', 0);
    world.setTile(5, 0, 4, 'block', 0);

    const actor = world.spawnActor({
      isPlayer: true,
      characterId: 'clay_runner',
      team: 'blue',
      aiRole: 'none',
      position: { x: 5.5, y: 0, z: 6.1 },
    });

    // Get into the hang.
    for (let i = 0; i < 120; i++) {
      stepCharacterController(
        world,
        actor,
        blankInput({ moveZ: -1, jumpPressed: i === 3, jumpHeld: true }),
        DT,
        true,
      );
      if (actor.moveKind === 'hang') break;
    }
    expect(actor.moveKind).toBe('hang');

    // Now push into the wall to climb up.
    let sawClimbUp = false;
    for (let i = 0; i < 90; i++) {
      stepCharacterController(world, actor, blankInput({ moveZ: -1 }), DT, true);
      if (actor.moveKind === 'climb_up') sawClimbUp = true;
      if (sawClimbUp && actor.movePhase === 'free' && actor.position.y > 1.9) break;
    }

    expect(sawClimbUp).toBe(true);
    expect(actor.position.y).toBeGreaterThanOrEqual(1.95);
    expect(actor.movePhase).toBe('free');
  });
});

describe('Ladders', () => {
  it('finds the ladder, the wall it hangs on and the extent of its column', () => {
    const world = new WorldState(defaultRegistry, 5);
    // The ladder tile declares `nz: wall`, so at rotation 0 the wall is on
    // the -Z face of the cell.
    world.setTile(5, 0, 4, 'block', 0); // the wall the ladder is fixed to
    world.setTile(5, 0, 5, 'ladder', 0);
    world.setTile(5, 1, 5, 'ladder', 0);
    world.setTile(5, 2, 5, 'ladder', 0);

    const ladder = findLadder(world, 5.5, 0.2, 5.5);
    expect(ladder).not.toBeNull();
    expect(ladder!.topY).toBe(3);
    expect(ladder!.bottomY).toBe(0);
    expect(ladder!.wallX).toBe(0);
    expect(ladder!.wallZ).toBe(-1);
    // The wall face is the -Z edge of the ladder cell.
    expect(ladder!.faceZ).toBe(5);
    // The actor steps off onto the top of the wall cell.
    expect(ladder!.topStandX).toBe(5.5);
    expect(ladder!.topStandZ).toBe(4.5);
  });

  it('mounts a ladder when the actor walks into it and tracks the climb distance', () => {
    const world = new WorldState(defaultRegistry, 6);
    world.setTile(5, 0, 4, 'block', 0);
    world.setTile(5, 0, 5, 'ladder', 0);
    world.setTile(5, 1, 5, 'ladder', 0);
    world.setTile(5, 2, 5, 'ladder', 0);

    const actor = world.spawnActor({
      isPlayer: true,
      characterId: 'clay_runner',
      team: 'blue',
      aiRole: 'none',
      position: { x: 5.5, y: 0, z: 5.9 },
    });

    let sawMount = false;
    for (let i = 0; i < 120; i++) {
      stepCharacterController(world, actor, blankInput({ moveZ: -1, cameraYaw: Math.PI }), DT, true);
      if (actor.moveKind === 'to_ladder') sawMount = true;
    }

    expect(sawMount).toBe(true);
    // The climb distance is what drives the climb animation's cadence, so it
    // has to accumulate while the actor is on the ladder.
    expect(actor.ladderTravel).toBeGreaterThan(1.5);
  });
});

describe('Render interpolation', () => {
  it('exposes an alpha between zero and one', () => {
    const loop = new FixedLoop();
    loop.step(1 / 30, () => {});
    const alpha = loop.alpha;
    expect(alpha).toBeGreaterThanOrEqual(0);
    expect(alpha).toBeLessThanOrEqual(1);
  });

  it('records the previous transform so the renderer can blend between steps', () => {
    const world = new WorldState(defaultRegistry, 1);
    const actor = world.spawnActor({
      isPlayer: true,
      characterId: 'clay_knight',
      team: 'blue',
      aiRole: 'none',
      position: { x: 10.5, y: 0, z: 10.5 },
    });

    world.snapshotPrevTransforms();
    const before = { ...actor.prevPosition };

    stepCharacterController(world, actor, blankInput({ moveZ: -1 }), DT, true);
    expect(actor.prevPosition.x).toBe(before.x);
    expect(actor.prevPosition.z).toBe(before.z);
    expect(actor.position.z).not.toBe(actor.prevPosition.z);
  });
});
