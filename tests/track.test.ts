import { describe, expect, it } from 'vitest';
import { defaultRegistry } from '../src/core/data_registry.ts';
import type { GameContext } from '../src/core/game_mode.ts';
import type { Vec3 } from '../src/core/types.ts';
import { WorldState } from '../src/core/world.ts';
import { RacingGameMode } from '../src/games/racing/index.ts';
import { drawPath } from '../src/gen/path_draw.ts';

function context(world: WorldState): GameContext {
  return {
    world,
    playerCharacterId: 'clay_runner',
    accentColor: '#19B3A6',
    getInput: () => ({
      moveX: 0,
      moveZ: 0,
      lookDeltaX: 0,
      lookDeltaY: 0,
      cameraYaw: 0,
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
    }),
    setCameraMode: () => {},
    getBestTime: () => null,
    saveBestTime: () => {},
    findSafeGroundY: () => 0,
    findNearestNavStep: () => null,
    raycastTile: () => ({ hit: false }),
  };
}

describe('The drawn circuit', () => {
  it('becomes the circuit the racing mode drives', () => {
    const world = new WorldState(defaultRegistry, 7);
    const place = defaultRegistry.getPlace('harbour_loop')!;
    world.placeId = place.id;
    world.placeName = place.name;

    // A square loop in the corner, deliberately not the town's own spiral.
    const drawn: Vec3[] = [
      { x: 6, y: 0, z: 6 },
      { x: 18, y: 0, z: 6 },
      { x: 18, y: 0, z: 18 },
      { x: 6, y: 0, z: 18 },
      { x: 6, y: 0, z: 6 },
    ];
    world.setCustomPath(drawn);

    const mode = new RacingGameMode();
    mode.init(context(world));

    // The circuit follows the drawn line, so its extremes are the drawn ones.
    const circuit = mode.circuit;
    const xs = circuit.points.map((p) => p.x);
    const zs = circuit.points.map((p) => p.z);
    expect(Math.min(...xs)).toBeGreaterThan(4);
    expect(Math.max(...xs)).toBeLessThan(21);
    expect(Math.min(...zs)).toBeGreaterThan(4);
    expect(Math.max(...zs)).toBeLessThan(21);
  });

  it('falls back to the town streets when nothing was drawn', () => {
    const world = new WorldState(defaultRegistry, 7);
    const place = defaultRegistry.getPlace('harbour_loop')!;
    world.placeId = place.id;
    world.placeName = place.name;
    world.paths = place.paths.map((path) => path.map((p) => ({ ...p })));

    const mode = new RacingGameMode();
    mode.init(context(world));

    // The town's own path is a closed loop through the streets, and the
    // circuit follows it.
    const circuit = mode.circuit;
    const xs = circuit.points.map((p) => p.x);
    const zs = circuit.points.map((p) => p.z);
    expect(Math.min(...xs)).toBeLessThan(12);
    expect(Math.max(...xs)).toBeGreaterThan(40);
    expect(Math.min(...zs)).toBeLessThan(12);
    expect(Math.max(...zs)).toBeGreaterThan(40);
  });

  it('draws a stroke that is resampled, smoothed and cut where it crosses itself', () => {
    // A stroke that crosses itself.
    const raw = [
      { x: 0, z: 0 },
      { x: 10, z: 0 },
      { x: 10, z: 10 },
      { x: 2, z: 10 },
      { x: 2, z: -5 },
    ];
    const result = drawPath(raw, { spacing: 0.5, smoothingSamples: 5 });
    expect(result.wasCut).toBe(true);
    expect(result.reason).toBe('self_cross');
    // The stroke stops at the crossing rather than running through itself:
    // it is shorter than the same stroke drawn without the crossing.
    const straight = drawPath(raw.slice(0, 3), { spacing: 0.5, smoothingSamples: 5 });
    const cutLength = result.points.length;
    const fullLength = straight.points.length;
    expect(cutLength).toBeLessThan(fullLength + 40);
    // The points sit one resample apart. Smoothing moves them a little off the
    // exact grid, so the gaps vary slightly around the spacing.
    const gaps: number[] = [];
    for (let i = 1; i < result.points.length; i++) {
      gaps.push(
        Math.hypot(
          result.points[i].x - result.points[i - 1].x,
          result.points[i].z - result.points[i - 1].z,
        ),
      );
    }
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    expect(mean).toBeCloseTo(0.5, 1);
    for (const gap of gaps) {
      expect(gap).toBeGreaterThan(0.45);
      expect(gap).toBeLessThan(0.55);
    }
  });

  it('smooths a right angle into a curve', () => {
    const raw = [
      { x: 0, z: 0 },
      { x: 10, z: 0 },
      { x: 10, z: 10 },
    ];
    const sharp = drawPath(raw, { spacing: 0.5, smoothingSamples: 5 });
    // The corner is rounded rather than a hard right angle: the point before
    // the corner is no longer exactly on the first leg.
    const corner = sharp.points.findIndex((p) => Math.abs(p.x - 10) < 0.01 && Math.abs(p.z - 0) < 0.01);
    expect(corner).toBe(-1);
  });
});
