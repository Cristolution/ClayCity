import { describe, expect, it } from 'vitest';
import { POSES, selectPoseName, type PoseSelection } from '../src/render/character_pose.ts';

function selection(overrides: Partial<PoseSelection> = {}): PoseSelection {
  return {
    activeMoveId: null,
    movePhase: 'free',
    moveKind: '',
    climbing: false,
    grounded: true,
    landStun: 0,
    velocityY: 0,
    hSpeed: 0,
    ...overrides,
  };
}

describe('Pose selection', () => {
  it('plays the climb pose for a climb-up', () => {
    // The climb-up shares its move id with a vault. If the move id wins, the
    // character vaults its way up a ledge and the climb is never seen.
    expect(
      selectPoseName(
        selection({
          activeMoveId: 'parkour_vault',
          movePhase: 'scripted',
          moveKind: 'climb_up',
        }),
      ),
    ).toBe('climb');
  });

  it('plays the hang pose while hanging from a ledge', () => {
    expect(
      selectPoseName(selection({ movePhase: 'scripted', moveKind: 'hang' })),
    ).toBe('hang');
    expect(
      selectPoseName(
        selection({
          activeMoveId: 'parkour_vault',
          movePhase: 'scripted',
          moveKind: 'hang',
        }),
      ),
    ).toBe('hang');
  });

  it('plays the ladder pose on a ladder', () => {
    expect(
      selectPoseName(selection({ movePhase: 'scripted', moveKind: 'to_ladder' })),
    ).toBe('ladder');
    expect(selectPoseName(selection({ climbing: true }))).toBe('ladder');
  });

  it('plays the mantle pose for a vault', () => {
    expect(
      selectPoseName(
        selection({ activeMoveId: 'parkour_vault', movePhase: 'scripted', moveKind: 'mantle' }),
      ),
    ).toBe('mantle');
    // The same move id outside a scripted traversal is still a vault.
    expect(selectPoseName(selection({ activeMoveId: 'parkour_vault' }))).toBe('mantle');
  });

  it('plays the trick poses while a trick is running', () => {
    expect(selectPoseName(selection({ activeMoveId: 'front_flip' }))).toBe('tuck');
    expect(selectPoseName(selection({ activeMoveId: 'double_jump' }))).toBe('tuck');
    expect(selectPoseName(selection({ activeMoveId: 'slide' }))).toBe('slide');
    expect(selectPoseName(selection({ activeMoveId: 'dive' }))).toBe('dive');
  });

  it('falls back to the locomotion poses', () => {
    expect(selectPoseName(selection({ grounded: true }))).toBe('idle');
    expect(selectPoseName(selection({ grounded: true, hSpeed: 3 }))).toBe('move');
    expect(selectPoseName(selection({ grounded: false, velocityY: 4 }))).toBe('rise');
    expect(selectPoseName(selection({ grounded: false, velocityY: -4 }))).toBe('fall');
    expect(selectPoseName(selection({ activeMoveId: 'roll' }))).toBe('roll');
  });

  it('every pose the selector can return exists in the registry', () => {
    const names = [
      'idle', 'move', 'rise', 'fall', 'hang', 'ladder',
      'climb', 'mantle', 'roll', 'tuck', 'slide', 'dive', 'aim', 'land',
    ];
    for (const name of names) {
      expect(POSES[name as keyof typeof POSES], `missing pose ${name}`).toBeTypeOf('function');
    }
  });

  it('the climb pose reaches overhead and folds into a step-over', () => {
    const ctx = {
      time: 0,
      runPhase: 0,
      speed01: 0,
      moveU: 0,
      ladderPhase: 0,
      lead: 1,
    };
    const start = POSES.climb({ ...ctx, moveU: 0 });
    const mid = POSES.climb({ ...ctx, moveU: 0.3 });
    const end = POSES.climb({ ...ctx, moveU: 1 });

    // At the start the arms are overhead, gripping the lip.
    expect(Math.abs(start.shoulderL![0])).toBeCloseTo(2.75, 2);
    expect(Math.abs(start.shoulderR![0])).toBeCloseTo(2.75, 2);
    // Halfway through the reach the elbows are bent.
    expect(Math.abs(mid.elbowL![0])).toBeGreaterThan(0.5);
    // By the end the arms have come down and the body is over the lip.
    expect(Math.abs(end.shoulderL![0])).toBeCloseTo(0.25, 2);
    expect(end.root![1]).toBeCloseTo(0, 3);
  });
});

describe('Traversal progress', () => {
  it('is interpolated between the last two simulation states', async () => {
    const THREE = await import('three');
    const { defaultRegistry } = await import('../src/core/data_registry.ts');
    const { WorldState } = await import('../src/core/world.ts');
    const { animateCharacterRig, buildCharacterRig } = await import('../src/render/character_mesh.ts');
    const { ClayMaterialLibrary } = await import('../src/render/materials.ts');

    const world = new WorldState(defaultRegistry, 1);
    const actor = world.spawnActor({
      isPlayer: true,
      characterId: 'clay_knight',
      team: 'blue',
      aiRole: 'none',
      position: { x: 0, y: 0, z: 0 },
    });
    actor.grounded = true;
    actor.movePhase = 'scripted';
    actor.moveKind = 'climb_up';
    actor.moveTime = 1;
    actor.moveT = 0.5;

    const rig = buildCharacterRig(
      defaultRegistry.getCharacter('clay_knight')!,
      new ClayMaterialLibrary(),
      true,
    );
    const scene = new THREE.Scene();
    scene.add(rig.root);

    // The same simulation state, drawn at two points inside the frame.
    animateCharacterRig(rig, actor, 1 / 60, 0);
    const atZero = rig.leftArm.rotation.x;
    animateCharacterRig(rig, actor, 1 / 60, 1);
    const atOne = rig.leftArm.rotation.x;

    // If the progress were not interpolated, the arm would hold the same
    // angle for the whole frame and then jump.
    expect(atOne).not.toBeCloseTo(atZero, 4);
  });
});
