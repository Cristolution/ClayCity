import type { Vec3 } from '../core/types.ts';

/**
 * The vehicle rigs: what each vehicle is made of and how it handles.
 *
 * The catalogue in `data/vehicles/vehicles.json` carries the numbers the
 * simulation reads (speed, acceleration, steering, grip). This table carries
 * the shape of the machine: which body it wears, where its wheels hang, where
 * the rider sits, where the exhaust flame and the headlight go, and how far
 * the body leans into a bend.
 *
 * The handling numbers follow the reference project: every vehicle overrides
 * the controller's defaults, the wheel mounts sit at the same ride height, and
 * the motorcycles keep a wide hidden wheel base so they are as steady as the
 * cars and lean their body and rider instead.
 */

export type VehicleBody =
  | 'kart'
  | 'roadster'
  | 'buggy'
  | 'scooter'
  | 'moto'
  | 'coupe'
  | 'bike'
  | 'tank'
  | 'plane'
  | 'ship';

/** The pose the rider takes on the machine. */
export type RiderPose = 'drive' | 'ride' | 'scoot';

export interface VehicleRigSpec {
  /** Which body the mesh builder wears. */
  body: VehicleBody;
  /** The pose the rider takes, or null when the vehicle has no rider. */
  rider: RiderPose | null;
  /** Where the rider sits, in vehicle space (metres, +Z forward). */
  seat: Vec3;
  /** The wheel mounts: the four contact points, +Z forward. */
  mounts: Vec3[];
  /** Where the exhaust flame sits, in vehicle space. */
  exhaust: Vec3;
  /** Where the headlight sits, in vehicle space. */
  lamp: Vec3;
  /** How far the body leans into a bend, in radians. Bikes only. */
  lean: number;
  /** The steering lock at full lock, in radians. */
  highSteer: number;
  /** The grip on tarmac, 0..1. */
  grip: number;
  /** How much of its grip it keeps off the road, 0..1. */
  offroad: number;
  /** The wheel radius. */
  wheelRadius: number;
  /** The wheel width. */
  wheelWidth: number;
}

function mounts(halfTrack: number, front: number, rear: number, ride: number): Vec3[] {
  return [
    { x: -halfTrack, y: ride, z: front },
    { x: halfTrack, y: ride, z: front },
    { x: -halfTrack, y: ride, z: rear },
    { x: halfTrack, y: ride, z: rear },
  ];
}

export const VEHICLE_RIGS: Record<string, VehicleRigSpec> = {
  // The go-kart: low and twitchy, built for drifting.
  kart: {
    body: 'kart',
    rider: 'drive',
    seat: { x: 0, y: 0.46, z: 0.04 },
    mounts: mounts(0.58, 0.72, -0.72, 0.2),
    exhaust: { x: 0.42, y: 0.36, z: -0.86 },
    lamp: { x: 0, y: 0.44, z: 0.86 },
    lean: 0,
    highSteer: 0.5,
    grip: 0.92,
    offroad: 0.5,
    wheelRadius: 0.24,
    wheelWidth: 0.2,
  },
  // The roadster: the highest top speed and the most grip, but it is harder
  // to throw into a drift.
  roadster: {
    body: 'roadster',
    rider: 'drive',
    seat: { x: 0, y: 0.58, z: 0.06 },
    mounts: mounts(0.72, 1.32, -1.28, 0.34),
    exhaust: { x: 0.55, y: 0.42, z: -1.86 },
    lamp: { x: 0, y: 0.62, z: 1.78 },
    lean: 0,
    highSteer: 0.56,
    grip: 0.9,
    offroad: 0.5,
    wheelRadius: 0.32,
    wheelWidth: 0.24,
  },
  // The dune buggy: the quickest off the line, slides easily, and rough ground
  // barely slows it.
  buggy: {
    body: 'buggy',
    rider: 'drive',
    seat: { x: 0, y: 0.62, z: 0.16 },
    mounts: mounts(0.76, 1.18, -1.06, 0.42),
    exhaust: { x: 0.46, y: 0.78, z: -1.5 },
    lamp: { x: 0, y: 0.66, z: 1.2 },
    lean: 0,
    highSteer: 0.52,
    grip: 0.8,
    offroad: 0.85,
    wheelRadius: 0.42,
    wheelWidth: 0.34,
  },
  // The scooter: slow but the most agile thing on the road.
  scooter: {
    body: 'scooter',
    rider: 'scoot',
    seat: { x: 0, y: 0.74, z: 0.3 },
    mounts: mounts(0.3, 0.62, -0.5, 0.28),
    exhaust: { x: 0.1, y: 0.26, z: -0.66 },
    lamp: { x: 0, y: 0.82, z: 0.7 },
    lean: 0.42,
    highSteer: 0.62,
    grip: 0.9,
    offroad: 0.6,
    wheelRadius: 0.24,
    wheelWidth: 0.12,
  },
  // The sport bike: fast and sharp, it leans hard into every bend.
  moto: {
    body: 'moto',
    rider: 'ride',
    seat: { x: 0, y: 0.82, z: 0.22 },
    mounts: mounts(0.3, 0.7, -0.64, 0.34),
    exhaust: { x: 0.14, y: 0.56, z: -0.88 },
    lamp: { x: 0, y: 0.86, z: 0.8 },
    lean: 0.6,
    highSteer: 0.5,
    grip: 0.88,
    offroad: 0.55,
    wheelRadius: 0.3,
    wheelWidth: 0.14,
  },

  // The clay coupe: the arcade racer the racing mode puts on the grid.
  coupe: {
    body: 'coupe',
    rider: 'drive',
    seat: { x: 0, y: 0.72, z: -0.1 },
    mounts: mounts(0.86, 1.05, -1.05, 0.32),
    exhaust: { x: 0.6, y: 0.4, z: -1.78 },
    lamp: { x: 0, y: 0.62, z: 1.78 },
    lean: 0,
    highSteer: 0.55,
    grip: 0.92,
    offroad: 0.45,
    wheelRadius: 0.32,
    wheelWidth: 0.24,
  },
  // The clay moto: the street bike the escape mode parks at the kerb.
  bike: {
    body: 'bike',
    rider: 'ride',
    seat: { x: 0, y: 0.76, z: -0.22 },
    mounts: mounts(0.12, 0.66, -0.62, 0.3),
    exhaust: { x: 0.16, y: 0.42, z: -0.8 },
    lamp: { x: 0, y: 0.78, z: 0.68 },
    lean: 0.5,
    highSteer: 0.55,
    grip: 0.88,
    offroad: 0.5,
    wheelRadius: 0.3,
    wheelWidth: 0.14,
  },
  tank: {
    body: 'tank',
    rider: null,
    seat: { x: 0, y: 1.2, z: -0.4 },
    mounts: mounts(1.4, 2.4, -2.4, 0.5),
    exhaust: { x: 0.8, y: 1.1, z: -2.6 },
    lamp: { x: 0, y: 1.5, z: 3.3 },
    lean: 0,
    highSteer: 0.4,
    grip: 0.95,
    offroad: 0.9,
    wheelRadius: 0.5,
    wheelWidth: 0.78,
  },
  plane: {
    body: 'plane',
    rider: null,
    seat: { x: 0, y: 0.6, z: 0 },
    mounts: mounts(2.1, 0.2, -0.2, 0.5),
    exhaust: { x: 0, y: 0.6, z: -1.7 },
    lamp: { x: 0, y: 0.7, z: 1.6 },
    lean: 0,
    highSteer: 0.3,
    grip: 0.9,
    offroad: 0.1,
    wheelRadius: 0.3,
    wheelWidth: 0.16,
  },
  ship: {
    body: 'ship',
    rider: null,
    seat: { x: 0, y: 0.9, z: 0 },
    mounts: mounts(1.2, 2, -2, 0.4),
    exhaust: { x: 0, y: 0.9, z: -2.8 },
    lamp: { x: 0, y: 1.2, z: 2.6 },
    lean: 0,
    highSteer: 0.25,
    grip: 0.85,
    offroad: 0.2,
    wheelRadius: 0.4,
    wheelWidth: 0.2,
  },
};

/** The rig of a vehicle, with a sensible fallback for a custom definition. */
export function vehicleRig(body: VehicleBody): VehicleRigSpec {
  return VEHICLE_RIGS[body];
}
