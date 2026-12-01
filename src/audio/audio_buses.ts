/**
 * The audio bus tree.
 *
 * Music, SFX and Ambience each have their own bus, and every bus feeds a
 * master bus that feeds the speakers. Volumes are stored the way a slider
 * shows them, linearly between 0 and 1, and are converted to decibels when
 * they are applied, exactly the way the reference project applies its bus
 * volumes.
 *
 * The AudioContext is created the first time a sound is actually needed.
 * A context made before the player has touched the page starts suspended and
 * stays there, so nothing here may build one at import time.
 */

import { clamp01 } from './synth.ts';

export type BusName = 'music' | 'sfx' | 'ambience';

const BUS_NAMES: readonly BusName[] = ['music', 'sfx', 'ambience'];

/**
 * The volume key for each bus.
 *
 * It cannot be built from the bus name: the ambience bus is stored under
 * `amb_vol`, not `ambience_vol`, so the naive key left the ambience volume
 * undefined and the audio graph was handed a non-finite value.
 */
const VOLUME_KEY: Record<BusName, 'music_vol' | 'sfx_vol' | 'amb_vol'> = {
  music: 'music_vol',
  sfx: 'sfx_vol',
  ambience: 'amb_vol',
};

/**
 * The settings, in the shape the reference project keeps them in.
 *
 * The defaults leave the music and the effects exactly as loud as they were
 * before the buses existed, so putting the mix behind a fader changes how the
 * game is balanced, not how it sounds on the first frame.
 */
export interface AudioSettings {
  music: boolean;
  music_vol: number;
  sfx: boolean;
  sfx_vol: number;
  ambience: boolean;
  amb_vol: number;
}

const DEFAULT_SETTINGS: AudioSettings = {
  music: true,
  music_vol: 1,
  sfx: true,
  sfx_vol: 1,
  ambience: true,
  amb_vol: 0.5,
};

const STORAGE_KEY = 'clay_audio_settings';

/** The decibel value a linear gain corresponds to. */
export function linearToDb(linear: number): number {
  if (linear <= 0.0001) return -80;
  return 20 * Math.log10(linear);
}

/** The linear gain a decibel value corresponds to. */
export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

type SettingsListener = (settings: AudioSettings) => void;

class AudioBusSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private gains: Partial<Record<BusName, GainNode>> = {};
  private settings: AudioSettings = { ...DEFAULT_SETTINGS };
  private listeners = new Set<SettingsListener>();
  private unlockBound = false;

  constructor() {
    this.load();
  }

  // --- Settings -------------------------------------------------------------

  getSettings(): AudioSettings {
    return { ...this.settings };
  }

  subscribe(listener: SettingsListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getVolume(bus: BusName): number {
    const volume = this.settings[VOLUME_KEY[bus]];
    return Number.isFinite(volume) ? clamp01(volume) : 0;
  }

  isMuted(bus: BusName): boolean {
    return !this.settings[bus];
  }

  setVolume(bus: BusName, linear: number): void {
    this.settings[VOLUME_KEY[bus]] = clamp01(linear);
    this.applyGains();
    this.save();
    this.notify();
  }

  setMuted(bus: BusName, muted: boolean): void {
    this.settings[bus] = !muted;
    this.applyGains();
    this.save();
    this.notify();
  }

  toggleMuted(bus: BusName): boolean {
    this.setMuted(bus, !this.isMuted(bus));
    return this.isMuted(bus);
  }

  /** A bus's volume in decibels, for the readouts in the settings panel. */
  getVolumeDb(bus: BusName): number {
    return linearToDb(this.getVolume(bus));
  }

  private notify(): void {
    const snapshot = this.getSettings();
    for (const listener of [...this.listeners]) listener(snapshot);
  }

  private load(): void {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<AudioSettings>;
      for (const bus of BUS_NAMES) {
        if (typeof parsed[bus] === 'boolean') this.settings[bus] = parsed[bus];
        const vol = parsed[VOLUME_KEY[bus]];
        if (typeof vol === 'number' && Number.isFinite(vol)) {
          this.settings[VOLUME_KEY[bus]] = clamp01(vol);
        }
      }
    } catch {
      // A missing or unreadable store just leaves the defaults in place.
    }
  }

  private save(): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // A full or blocked store is not worth failing over.
    }
  }

  // --- Graph ----------------------------------------------------------------

  /**
   * The shared context, created on the first call that needs it.
   * Returns null in a non-browser environment.
   */
  ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      const ctx = new Ctor();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = 1;
      master.connect(ctx.destination);
      this.master = master;

      for (const bus of BUS_NAMES) {
        const gain = ctx.createGain();
        gain.connect(master);
        this.gains[bus] = gain;
      }
      this.applyGains();
      this.bindUnlock();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  /** The existing context, without making one. */
  context(): AudioContext | null {
    return this.ctx;
  }

  /**
   * The node that sounds on a bus connect into. Creating the bus creates the
   * context, so a caller that has a sound to play is a caller that wants one.
   */
  bus(name: BusName): GainNode | null {
    if (!this.ensureContext()) return null;
    return this.gains[name] ?? null;
  }

  /**
   * The bus, if the audio graph already exists.
   *
   * Calling `bus` creates the context, and the browser only lets a context
   * start inside a user gesture. A pointer moving over a button, a footstep
   * and the frame loop are all outside a gesture, so they have to use this
   * instead and stay quiet until something has been clicked.
   */
  existingBus(name: BusName): GainNode | null {
    if (!this.ctx) return null;
    return this.gains[name] ?? null;
  }

  /**
   * The master bus. Sounds never connect here directly; they go to their own
   * bus first.
   */
  masterBus(): GainNode | null {
    this.ensureContext();
    return this.master;
  }

  private applyGains(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const bus of BUS_NAMES) {
      const gain = this.gains[bus];
      if (!gain) continue;
      const linear = this.isMuted(bus) ? 0 : this.getVolume(bus);
      if (!Number.isFinite(linear)) continue;
      // The stored value is a linear gain; applying it to the node is the
      // same as applying linear_to_db of it as a decibel bus volume.
      gain.gain.setTargetAtTime(linear, now, 0.03);
    }
  }

  /**
   * A context made before the first click starts suspended. Resuming it from
   * a real gesture is the only way a browser will let it run.
   */
  private bindUnlock(): void {
    if (this.unlockBound || typeof window === 'undefined') return;
    this.unlockBound = true;
    const unlock = () => {
      const ctx = this.ctx;
      if (ctx && ctx.state === 'suspended') void ctx.resume();
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    window.addEventListener('touchstart', unlock);
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.master = null;
    this.gains = {};
  }
}

export const audioBuses = new AudioBusSystem();
