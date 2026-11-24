import { describe, expect, it } from 'vitest';
import { defaultRegistry } from '../src/core/data_registry.ts';
import { WorldState } from '../src/core/world.ts';
import { findSafeGroundY, getSupportYAt } from '../src/sim/physics.ts';

describe('Road surface height', () => {
  it('resolves a road tile to the height its mesh actually is', () => {
    const world = new WorldState(defaultRegistry, 1);
    world.setTile(5, 0, 5, 'road_cross', 0);

    // The road mesh is 0.06 m thick. Its collision height used to be 0.35 m,
    // which put a 35 cm lip on the tarmac: anything standing on the road
    // floated 29 cm above it, and the RTS base was placed a third of a metre
    // off the ground it sits on.
    expect(getSupportYAt(world, 5.5, 5.5, 4)).toBeCloseTo(0.06, 3);
    expect(findSafeGroundY(world, 5.5, 5.5)).toBeCloseTo(0.06, 3);
  });

  it('keeps a roof slab at its own thickness', () => {
    const world = new WorldState(defaultRegistry, 1);
    world.setTile(5, 2, 5, 'roof_slab', 0);
    // A roof slab is 0.35 m thick, so its collision stays 0.35 m.
    expect(getSupportYAt(world, 5.5, 5.5, 4)).toBeCloseTo(2.35, 3);
  });

  it('leaves bare ground at zero', () => {
    const world = new WorldState(defaultRegistry, 1);
    expect(getSupportYAt(world, 5.5, 5.5, 4)).toBe(0);
  });

  it('puts a step of six centimetres between the road and the dirt', () => {
    const world = new WorldState(defaultRegistry, 1);
    world.setTile(5, 0, 5, 'road_cross', 0);
    const road = getSupportYAt(world, 5.5, 5.5, 4);
    const dirt = getSupportYAt(world, 6.5, 5.5, 4);
    // Six centimetres is a step the actor's 0.58 m limit clears easily.
    expect(road - dirt).toBeLessThan(0.1);
  });
});
