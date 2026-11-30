import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { defaultRegistry } from '../src/core/data_registry.ts';
import type { InputCommand } from '../src/core/types.ts';
import { WorldState } from '../src/core/world.ts';
import { animateCharacterRig, buildCharacterRig } from '../src/render/character_mesh.ts';
import { ClayMaterialLibrary } from '../src/render/materials.ts';
import { stepCharacterController } from '../src/sim/controller.ts';

function input(overrides: Partial<InputCommand> = {}): InputCommand {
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

/**
 * The character climbs a two-metre wall: it catches the lip, hangs from it,
 * and then pulls itself over. The arms have to go overhead to grip the ledge,
 * fold as the body rises, and come down as the character steps over.
 */
describe('Climbing', () => {
  it('reaches for the ledge, folds, and steps over', () => {
    const world = new WorldState(defaultRegistry, 2);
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

    const rig = buildCharacterRig(
      defaultRegistry.getCharacter('clay_runner')!,
      new ClayMaterialLibrary(),
      true,
    );
    const scene = new THREE.Scene();
    scene.add(rig.root);

    // Run at the wall and jump, to catch the lip.
    let hung = false;
    for (let i = 0; i < 200 && !hung; i++) {
      const cmd = input({ moveZ: -1, jumpPressed: i === 4, jumpHeld: i < 40 });
      stepCharacterController(world, actor, cmd, 1 / 60, true);
      animateCharacterRig(rig, actor, 1 / 60, 1);
      if (actor.moveKind === 'hang') hung = true;
    }
    expect(hung).toBe(true);

    // Now push into the wall to climb up, and watch the arms.
    const armOverhead: number[] = [];
    const elbowBend: number[] = [];
    let climbing = false;
    for (let i = 0; i < 200; i++) {
      const cmd = input({ moveZ: -1 });
      stepCharacterController(world, actor, cmd, 1 / 60, true);
      animateCharacterRig(rig, actor, 1 / 60, 1);
      if (actor.moveKind === 'climb_up') {
        climbing = true;
        armOverhead.push(rig.leftArm.rotation.x);
        elbowBend.push(rig.leftElbow.rotation.x);
      }
      if (climbing && actor.movePhase === 'free') break;
    }

    expect(climbing).toBe(true);
    expect(armOverhead.length).toBeGreaterThan(8);

    // The arms go overhead to grip the lip: the pose value is 2.75 and the
    // rig writes it negated, because this rig faces +Z. The pose blends in
    // over the first frames of the move, so the extreme is the reaching, not
    // the first frame.
    expect(Math.min(...armOverhead)).toBeLessThan(-2.0);

    // The elbow is bent while the body is being pulled up.
    const bent = elbowBend.some((v) => Math.abs(v) > 0.6);
    expect(bent).toBe(true);

    // By the end the arms have come down, because the character is over the
    // lip by then.
    expect(armOverhead[armOverhead.length - 1]).toBeGreaterThan(-1.2);

    // And the character ends up standing on top of the wall.
    expect(actor.position.y).toBeGreaterThan(1.8);
  });
});
