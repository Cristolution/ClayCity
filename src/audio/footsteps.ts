/**
 * Footsteps.
 *
 * Every surface has its own timbre: stone is a short bright click, wood is a
 * hollow knock, grass is a soft rustle, gravel is a scatter of small grains,
 * and water is a splash. No two steps sound the same, because every step is
 * detuned a little at random, the way the reference project does it.
 *
 * The trigger lives in the movement code, which is not this module's to
 * edit. `updateFootsteps` is the whole contract: call it once per simulation
 * step with the actor that moved, and it works out when a foot planted, what
 * the foot landed on, and plays the step.
 */

import type { ActorState, TileDefinition } from '../core/types.ts';
import type { WorldState } from '../core/world.ts';
import { audioBuses } from './audio_buses.ts';
import { createNoiseBuffer, jitter, noiseBurst, randRange, toneBurst } from './synth.ts';

export type StepSurface = 'stone' | 'wood' | 'grass' | 'gravel' | 'water';

/** The surfaces a tile may declare through its tags. */
const TAG_SURFACE: Record<string, StepSurface> = {
  stone: 'stone',
  wood: 'wood',
  grass: 'grass',
  gravel: 'gravel',
  sand: 'gravel',
  water: 'water',
};

/** What each mesh kind sounds like when its tile says nothing. */
const MESH_SURFACE: Record<TileDefinition['meshKind'], StepSurface> = {
  block: 'stone',
  window_block: 'stone',
  door_block: 'stone',
  arch: 'stone',
  stairs: 'stone',
  ladder: 'wood',
  railing: 'wood',
  roof_slab: 'stone',
  ground: 'grass',
  road_straight: 'stone',
  road_corner: 'stone',
  road_t: 'stone',
  road_cross: 'stone',
  wall: 'stone',
  tower_pad: 'stone',
  obstacle: 'stone',
};

/** The surface a tile sounds like. A tag wins over the mesh kind. */
export function surfaceForTile(def: TileDefinition | undefined): StepSurface {
  if (!def) return 'stone';
  for (const tag of def.tags) {
    const surface = TAG_SURFACE[tag];
    if (surface) return surface;
  }
  return MESH_SURFACE[def.meshKind] ?? 'stone';
}

/** The surface under a point, taken from the tile the feet are on. */
export function surfaceAt(
  world: WorldState,
  x: number,
  y: number,
  z: number,
): StepSurface {
  const gx = Math.floor(x);
  const gz = Math.floor(z);
  const cellY = Math.floor(y - 0.02);
  for (let gy = cellY; gy >= cellY - 2; gy--) {
    const placement = world.getTileAt(gx, gy, gz);
    if (!placement) continue;
    const def = world.registry.getTile(placement.tileId);
    if (!def) continue;
    return surfaceForTile(def);
  }
  return 'stone';
}

/** How the step sounds for a surface. */
interface StepVoice {
  /** The pitch of the body of the step, in hertz. */
  body: number;
  /** How long the body rings for. */
  decay: number;
  /** How loud the step is. */
  peak: number;
}

const VOICES: Record<StepSurface, StepVoice> = {
  stone: { body: 175, decay: 0.055, peak: 0.14 },
  wood: { body: 128, decay: 0.22, peak: 0.17 },
  grass: { body: 90, decay: 0.13, peak: 0.07 },
  gravel: { body: 210, decay: 0.05, peak: 0.1 },
  water: { body: 240, decay: 0.3, peak: 0.15 },
};

let noiseBuf: AudioBuffer | null = null;
let noiseCtx: AudioContext | null = null;

function ensureNoise(ctx: AudioContext): AudioBuffer {
  if (!noiseBuf || noiseCtx !== ctx) {
    noiseBuf = createNoiseBuffer(ctx, 0.5);
    noiseCtx = ctx;
  }
  return noiseBuf;
}

/**
 * Plays one footstep.
 *
 * `volume` scales the whole step, `pitch` shifts it up or down, and both are
 * randomised a little so a run of steps never sounds like a loop.
 */
export function playFootstep(
  surface: StepSurface,
  opts: { volume?: number; pitch?: number } = {},
): void {
  // Walking is not a user gesture, so the context is only used if one
  // already exists.
  const ctx = audioBuses.context();
  const dest = audioBuses.existingBus('sfx');
  if (!ctx || !dest) return;

  const voice = VOICES[surface];
  const pitch = jitter(opts.pitch ?? 1, 0.1);
  const gain = (opts.volume ?? 1) * voice.peak;
  const now = ctx.currentTime;
  const buf = ensureNoise(ctx);

  switch (surface) {
    case 'stone': {
      // A bright tick over a short, hard body.
      noiseBurst(ctx, dest, buf, {
        start: now,
        duration: 0.018,
        peak: gain * 0.7,
        filterType: 'highpass',
        frequency: 5200 * pitch,
      });
      noiseBurst(ctx, dest, buf, {
        start: now,
        duration: 0.05,
        peak: gain,
        filterType: 'bandpass',
        frequency: 2400 * pitch,
        q: 1.1,
      });
      toneBurst(ctx, dest, {
        type: 'sine',
        freqStart: voice.body * pitch,
        freqEnd: voice.body * 0.6 * pitch,
        start: now,
        duration: voice.decay,
        peak: gain * 0.45,
      });
      break;
    }

    case 'wood': {
      // Two ringing partials with a knock in front of them.
      const strike = noiseBurst(ctx, dest, buf, {
        start: now,
        duration: 0.022,
        peak: gain * 0.55,
        filterType: 'bandpass',
        frequency: 1500 * pitch,
        q: 1.2,
      });
      void strike;
      toneBurst(ctx, dest, {
        type: 'triangle',
        freqStart: voice.body * pitch,
        freqEnd: voice.body * 0.97 * pitch,
        start: now,
        duration: voice.decay,
        peak: gain,
      });
      toneBurst(ctx, dest, {
        type: 'sine',
        freqStart: voice.body * 1.62 * pitch,
        freqEnd: voice.body * 1.55 * pitch,
        start: now + 0.004,
        duration: voice.decay * 0.6,
        peak: gain * 0.4,
      });
      break;
    }

    case 'grass': {
      // A soft band of noise that slides down as it fades.
      noiseBurst(ctx, dest, buf, {
        start: now,
        duration: 0.17,
        peak: gain,
        filterType: 'bandpass',
        frequency: 2600 * pitch,
        frequencyEnd: 1200 * pitch,
        q: 0.7,
        attack: 0.02,
      });
      noiseBurst(ctx, dest, buf, {
        start: now + randRange(0.01, 0.05),
        duration: 0.12,
        peak: gain * 0.6,
        filterType: 'bandpass',
        frequency: 3400 * pitch,
        q: 0.9,
        attack: 0.015,
      });
      break;
    }

    case 'gravel': {
      // A handful of small grains, each its own little click.
      const grains = 5;
      for (let i = 0; i < grains; i++) {
        noiseBurst(ctx, dest, buf, {
          start: now + randRange(0, 0.09),
          duration: randRange(0.008, 0.02),
          peak: gain * randRange(0.4, 1),
          filterType: 'bandpass',
          frequency: randRange(1600, 3600) * pitch,
          q: 1.4,
        });
      }
      toneBurst(ctx, dest, {
        type: 'sine',
        freqStart: voice.body * pitch,
        freqEnd: voice.body * 0.7 * pitch,
        start: now,
        duration: voice.decay,
        peak: gain * 0.25,
      });
      break;
    }

    case 'water': {
      // A splash that falls away, with a droplet on the end of it.
      noiseBurst(ctx, dest, buf, {
        start: now,
        duration: 0.3,
        peak: gain,
        filterType: 'bandpass',
        frequency: 3000 * pitch,
        frequencyEnd: 700 * pitch,
        q: 0.8,
        attack: 0.01,
      });
      toneBurst(ctx, dest, {
        type: 'sine',
        freqStart: 760 * pitch,
        freqEnd: 190 * pitch,
        start: now + 0.02,
        duration: 0.24,
        peak: gain * 0.55,
      });
      break;
    }
  }
}

/** How fast the actor is running, as a fraction of the sprint speed. */
const SPRINT_SPEED = 8.8;

/** Steps per second, from a slow walk to a sprint. */
function cadenceFor(speed: number): number {
  const t = Math.min(Math.max(speed / SPRINT_SPEED, 0), 1);
  return 1.7 + t * 2.6;
}

/** Which actors are heard. LAN peers and AI stay quiet unless asked for. */
let audience: 'player' | 'all' = 'player';

export function setFootstepAudience(next: 'player' | 'all'): void {
  audience = next;
}

interface StrideState {
  /** Seconds until the next footfall. */
  timer: number;
  /** Which foot lands next, so the two of them alternate. */
  foot: number;
}

const strides = new WeakMap<ActorState, StrideState>();

/**
 * Plays the footstep of an actor whose feet are on the ground.
 *
 * Call this from the movement code, once per simulation step, with the actor
 * that just moved. It decides when a foot planted by counting the actor's
 * steps per second, and takes the surface from the tile under their feet.
 */
export function updateFootsteps(world: WorldState, actor: ActorState, dt: number): void {
  if (audience === 'player' && !actor.isPlayer) return;
  if (!actor.alive || actor.vehicleId) return;

  const speed = Math.hypot(actor.velocity.x, actor.velocity.z);
  if (!actor.grounded || speed < 0.6) {
    // Standing still leaves the timer where it is, so the first step after a
    // stop lands on the beat rather than immediately.
    const state = strides.get(actor);
    if (state) state.timer = 0;
    return;
  }

  let state = strides.get(actor);
  if (!state) {
    state = { timer: 0, foot: 0 };
    strides.set(actor, state);
  }

  state.timer -= dt;
  if (state.timer > 0) return;

  state.timer += 1 / cadenceFor(speed);
  state.foot ^= 1;

  const surface = surfaceAt(world, actor.position.x, actor.position.y, actor.position.z);
  // The two feet are a little apart, so a step sounds brighter on one.
  const pitch = state.foot === 0 ? 1.04 : 0.97;
  playFootstep(surface, {
    volume: 0.55 + Math.min(speed / SPRINT_SPEED, 1) * 0.45,
    pitch,
  });
}

/** Forgets the gait of an actor that has left the world. */
export function forgetFootsteps(actor: ActorState): void {
  strides.delete(actor);
}
