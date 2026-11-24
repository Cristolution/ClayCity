import type { Vec3 } from '../core/types.ts';

/**
 * The clay prop pack: the everyday pieces a clay world is made of, plus the
 * military kit and the defence towers.
 *
 * The models are flat shaded boxes and cylinders with no textures and no UVs.
 * The clay look is carried entirely by the material each part is named after:
 * `Body` (clay grey), `Accent` (the team colour), `Dark` (tracks, tyres,
 * rubber) and `Trim` (metal). Only the accent parts take the team colour, so
 * a unit reads as one colour band on a grey body.
 *
 * Every piece is built at its **true size** (a barrel is 0.9 m tall, a lamp
 * post is 5 m) and the pieces that come from the military kit are scaled by
 * `CLAY_SCALE` when they stand in the clay world, exactly like the reference
 * project does. The clay figures here are life sized, so the toy scale of the
 * reference does not apply to the everyday props.
 *
 * Each entry says what the piece is for: whether it blocks the ground, whether
 * it stops the sight, and how big it is (for the collision box and the
 * minimap).
 */

/** How much of its true size a military piece is when it stands in the clay world. */
export const CLAY_SCALE = 0.58;

export type PropGroup = 'props' | 'army' | 'defense';

export interface PropSpec {
  id: string;
  name: string;
  /** True size in metres, before any clay scaling. */
  size: Vec3;
  /** The piece blocks the ground: you cannot walk through it. */
  solid: boolean;
  /** The piece stops the line of sight. */
  sight: boolean;
  blurb: string;
  group: PropGroup;
  /** The clay-world scale of the piece. Only the military kit is scaled down. */
  scale: number;
  /** The part of the model that turns, and what it is. */
  turning?: 'turret' | 'dish' | 'rack';
  /** The reach of a defence tower, in metres. */
  range?: number;
}

function spec(
  id: string,
  name: string,
  size: Vec3,
  solid: boolean,
  sight: boolean,
  blurb: string,
  group: PropGroup = 'props',
  extra: Partial<PropSpec> = {},
): PropSpec {
  return { id, name, size, solid, sight, blurb, group, scale: 1, ...extra };
}

/** The everyday clay props, in the order the reference lists them. */
export const PROP_SPECS: Record<string, PropSpec> = {
  crate: spec(
    'crate',
    'Crate',
    { x: 1.2, y: 1.2, z: 1.2 },
    true,
    false,
    'A big wooden crate with iron bands. Cover, or something to hide behind.',
  ),
  crate_small: spec(
    'crate_small',
    'Small crate',
    { x: 0.7, y: 0.7, z: 0.7 },
    true,
    false,
    'A crate you could pick up. Good cover when you stack two.',
  ),
  barrel: spec(
    'barrel',
    'Oil drum',
    { x: 0.6, y: 0.9, z: 0.6 },
    true,
    false,
    'An oil drum with two bands. It rolls if you shove it.',
  ),
  pallet: spec(
    'pallet',
    'Pallet',
    { x: 1.2, y: 0.15, z: 1.0 },
    false,
    false,
    'A wooden pallet. Flat enough to stand on.',
  ),
  pipe_stack: spec(
    'pipe_stack',
    'Pipe stack',
    { x: 2.4, y: 0.45, z: 0.7 },
    true,
    false,
    'Three pipes on a low rack. Long, low cover.',
  ),
  sandbags: spec(
    'sandbags',
    'Sandbags',
    { x: 1.6, y: 0.7, z: 0.8 },
    true,
    false,
    'A stack of sandbags: waist-high cover that fits the clay.',
  ),
  toolbox: spec(
    'toolbox',
    'Tool chest',
    { x: 1.2, y: 0.9, z: 0.6 },
    true,
    false,
    'A tool chest from the workshop.',
  ),
  cone: spec(
    'cone',
    'Traffic cone',
    { x: 0.46, y: 0.75, z: 0.46 },
    false,
    false,
    'A traffic cone with a band of colour.',
  ),
  bollard: spec(
    'bollard',
    'Bollard',
    { x: 0.28, y: 0.9, z: 0.28 },
    true,
    false,
    'A short post to stop a car or a tank.',
  ),
  signpost: spec(
    'signpost',
    'Signpost',
    { x: 0.3, y: 2.6, z: 0.3 },
    true,
    false,
    'A sign post with a board across the top.',
  ),
  lamp: spec(
    'lamp',
    'Street lamp',
    { x: 0.5, y: 5.0, z: 0.5 },
    true,
    false,
    'A street lamp with its head leaning over the road.',
  ),
  fence: spec(
    'fence',
    'Fence',
    { x: 2.0, y: 1.4, z: 0.2 },
    true,
    false,
    'A fence panel. It stops a tank and it stops the eye.',
  ),
  barrier: spec(
    'barrier',
    'Concrete barrier',
    { x: 2.4, y: 0.9, z: 0.6 },
    true,
    false,
    'A concrete barrier, 2.4 m of it.',
  ),
  road_plate: spec(
    'road_plate',
    'Road plate',
    { x: 2.0, y: 0.1, z: 1.5 },
    false,
    false,
    'A steel road plate. Flat enough to drive over.',
  ),
  kerb: spec(
    'kerb',
    'Kerb block',
    { x: 1.0, y: 0.3, z: 0.4 },
    true,
    false,
    'A kerb block. A step, and a lip to catch a wheel.',
  ),
  bench: spec(
    'bench',
    'Bench',
    { x: 1.8, y: 0.9, z: 0.6 },
    true,
    false,
    'A bench with a back.',
  ),
  vent: spec(
    'vent',
    'Roof vent',
    { x: 1.0, y: 0.8, z: 1.0 },
    true,
    false,
    'A roof vent. It hums.',
  ),
  chimney: spec(
    'chimney',
    'Chimney',
    { x: 1.0, y: 2.1, z: 1.0 },
    true,
    true,
    'A chimney stack with a pot on top.',
  ),
  water_tank: spec(
    'water_tank',
    'Water tank',
    { x: 1.6, y: 2.4, z: 1.6 },
    true,
    false,
    'A water tank on four legs. You can see over it.',
  ),
  aerial: spec(
    'aerial',
    'Aerial',
    { x: 0.5, y: 3.0, z: 0.5 },
    false,
    false,
    'A rooftop aerial mast.',
  ),
  tree: spec(
    'tree',
    'Clay tree',
    { x: 2.4, y: 4.8, z: 2.2 },
    true,
    true,
    'A clay tree: a trunk and three blocks of canopy.',
  ),
  bush: spec(
    'bush',
    'Bush',
    { x: 1.2, y: 1.1, z: 1.0 },
    false,
    false,
    'A bush. You can see through it and you can hide in it.',
  ),
  boulder: spec(
    'boulder',
    'Boulder',
    { x: 1.5, y: 1.1, z: 1.3 },
    true,
    true,
    'A boulder. Hard cover, and it does not move.',
  ),
  tyres: spec(
    'tyres',
    'Tyres',
    { x: 0.9, y: 1.0, z: 0.9 },
    true,
    false,
    'Three tyres stacked.',
  ),
  rubble: spec(
    'rubble',
    'Rubble',
    { x: 1.6, y: 0.8, z: 1.2 },
    true,
    false,
    'A pile of broken masonry.',
  ),
  broken_wall: spec(
    'broken_wall',
    'Broken wall',
    { x: 3.0, y: 1.9, z: 0.4 },
    true,
    true,
    'A wall with a piece of it missing.',
  ),

  // --- The clay military kit --------------------------------------------------
  // Built at true size and scaled by CLAY_SCALE when they stand in the world.
  army_tank: spec(
    'army_tank',
    'Clay tank',
    { x: 3.5, y: 2.3, z: 6.9 },
    true,
    true,
    'A medium tank: sloped hull, two tracks and a turret that turns on its own. The band around the turret is your colour.',
    'army',
    { scale: CLAY_SCALE, turning: 'turret' },
  ),
  army_carrier: spec(
    'army_carrier',
    'Tracked carrier',
    { x: 2.9, y: 2.4, z: 6.4 },
    true,
    true,
    'A tall box hull on tracks with a small cupola. A stripe down the side shows the team.',
    'army',
    { scale: CLAY_SCALE, turning: 'turret' },
  ),
  army_missile_truck: spec(
    'army_missile_truck',
    'Missile truck',
    { x: 2.5, y: 3.4, z: 7.4 },
    true,
    true,
    'A wheeled truck with a rack of launch tubes; one tube is the team colour.',
    'army',
    { scale: CLAY_SCALE, turning: 'rack' },
  ),
  army_radar_van: spec(
    'army_radar_van',
    'Radar van',
    { x: 2.4, y: 2.9, z: 5.8 },
    true,
    true,
    'A boxy van with a dish on the roof that turns, and a whip aerial.',
    'army',
    { scale: CLAY_SCALE, turning: 'dish' },
  ),
  army_turret: spec(
    'army_turret',
    'Gun turret',
    { x: 2.0, y: 2.0, z: 2.0 },
    true,
    false,
    'A clay gun on a sandbag plinth: the tower you place to stop a column.',
    'army',
    { scale: CLAY_SCALE, turning: 'turret' },
  ),

  // --- The defence towers -----------------------------------------------------
  tower_gun: spec(
    'tower_gun',
    'Gun tower',
    { x: 1.2, y: 3.4, z: 1.2 },
    true,
    false,
    'A sandbagged gun on a clay mast. The head turns and the muzzle tracks its target.',
    'defense',
    { turning: 'turret', range: 10 },
  ),
  tower_arc: spec(
    'tower_arc',
    'Arc tower',
    { x: 1.1, y: 3.0, z: 1.1 },
    true,
    false,
    'A clay pylon with a crackling coil. The head turns and the coil tracks its target.',
    'defense',
    { turning: 'turret', range: 8 },
  ),
  tower_mortar: spec(
    'tower_mortar',
    'Mortar tower',
    { x: 1.4, y: 2.6, z: 1.4 },
    true,
    false,
    'A squat clay mortar tub. The tub turns and the muzzle lobs over the wall.',
    'defense',
    { turning: 'turret', range: 13 },
  ),
};

export const PROP_LIST: readonly string[] = Object.keys(PROP_SPECS);

export function propSpec(id: string): PropSpec | undefined {
  return PROP_SPECS[id];
}
