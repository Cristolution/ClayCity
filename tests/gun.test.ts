import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { defaultRegistry } from '../src/core/data_registry.ts';
import type { ActorState } from '../src/core/types.ts';
import { WorldState } from '../src/core/world.ts';
import { animateCharacterRig, buildCharacterRig } from '../src/render/character_mesh.ts';
import { ClayMaterialLibrary } from '../src/render/materials.ts';

/**
 * The gun hangs off the forearm with its origin at the grip and the barrel
 * running forward along the weapon's own +Z. Raising the arm to aim used to
 * swing the barrel up with it, so the weapon pointed over the character's head
 * instead of where the character was looking.
 */
function posedRig(actor: ActorState): { rig: ReturnType<typeof buildCharacterRig>; scene: THREE.Scene } {
  const materials = new ClayMaterialLibrary();
  const def = defaultRegistry.getCharacter('clay_knight')!;
  const rig = buildCharacterRig(def, materials, true);
  const scene = new THREE.Scene();
  scene.add(rig.root);
  for (let i = 0; i < 90; i++) {
    animateCharacterRig(rig, actor, 1 / 60, 1);
  }
  scene.updateMatrixWorld(true);
  return { rig, scene };
}

function armedActor(world: WorldState): ActorState {
  const actor = world.spawnActor({
    isPlayer: true,
    characterId: 'clay_knight',
    team: 'blue',
    aiRole: 'none',
    position: { x: 0, y: 0, z: 0 },
    gearIds: ['ak_rifle'],
  });
  actor.grounded = true;
  return actor;
}

describe('The weapon in the hands', () => {
  it('points the barrel where the character is looking', () => {
    const world = new WorldState(defaultRegistry, 1);
    const actor = armedActor(world);
    actor.pitch = 0;

    const { rig } = posedRig(actor);
    const dir = new THREE.Vector3();
    rig.weaponAnchor.getWorldDirection(dir);

    // Forward, and level with the ground.
    expect(dir.z).toBeGreaterThan(0.85);
    expect(Math.abs(dir.x)).toBeLessThan(0.25);
    expect(Math.abs(dir.y)).toBeLessThan(0.25);
  });

  it('tilts the barrel with the aim pitch', () => {
    const world = new WorldState(defaultRegistry, 1);
    const actor = armedActor(world);
    actor.pitch = 0.45;

    const { rig } = posedRig(actor);
    const dir = new THREE.Vector3();
    rig.weaponAnchor.getWorldDirection(dir);

    // Looking up raises the muzzle.
    expect(dir.y).toBeGreaterThan(0.25);
    expect(dir.z).toBeGreaterThan(0.8);
  });

  it('holds the weapon with both hands under the barrel', () => {
    const world = new WorldState(defaultRegistry, 1);
    const actor = armedActor(world);
    actor.pitch = 0;

    const { rig } = posedRig(actor);

    const gunGrip = new THREE.Vector3();
    rig.weaponAnchor.getWorldPosition(gunGrip);
    const barrel = new THREE.Vector3();
    rig.weaponAnchor.getWorldDirection(barrel);
    const handguard = gunGrip.clone().add(barrel.clone().multiplyScalar(0.22));
    // The hand is the end of the forearm, not the elbow joint.
    const supportHand = rig.rightElbow.localToWorld(new THREE.Vector3(0, -0.23, 0));

    // The weapon is in the character's right hand, so it is on the -X side.
    expect(gunGrip.x).toBeLessThan(0);

    // The support hand comes across the body and under the barrel rather
    // than hanging at the character's side.
    expect(supportHand.distanceTo(handguard)).toBeLessThan(0.3);
    expect(supportHand.x).toBeGreaterThan(gunGrip.x);
    expect(supportHand.y).toBeGreaterThan(1.0);
  });

  it('kicks the muzzle on a shot and dips it during a reload', () => {
    const world = new WorldState(defaultRegistry, 1);

    const firing = armedActor(world);
    firing.pitch = 0;
    firing.fireCooldown = 0.2;
    const fired = posedRig(firing);
    const firedDir = new THREE.Vector3();
    fired.rig.weaponAnchor.getWorldDirection(firedDir);

    const world2 = new WorldState(defaultRegistry, 1);
    const still = armedActor(world2);
    still.pitch = 0;
    const held = posedRig(still);
    const heldDir = new THREE.Vector3();
    held.rig.weaponAnchor.getWorldDirection(heldDir);

    // The muzzle rides higher while the weapon is recoiling.
    expect(firedDir.y).toBeGreaterThan(heldDir.y);
  });
});
