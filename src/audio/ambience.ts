import { audioBuses } from './audio_buses.ts';
import { randRange } from './synth.ts';

export type AmbienceTime = 'day' | 'dusk' | 'night';

interface AmbienceBed {
  /** The wind's brightness, in hertz. */
  windCutoff: number;
  /** How loud the wind is. */
  windGain: number;
  /** The low drone's frequency. */
  droneHz: number;
  /** How loud the drone is. */
  droneGain: number;
  /** Whether birds call in the dark. */
  birds: boolean;
}

/**
 * The ambient bed for each time of day.
 *
 * The reference has one ambience loop per time of day, at minus six decibels,
 * and the daytime has a bird call every seven to eighteen seconds.
 */
const BEDS: Record<AmbienceTime, AmbienceBed> = {
  day: { windCutoff: 900, windGain: 0.055, droneHz: 58, droneGain: 0.018, birds: true },
  dusk: { windCutoff: 520, windGain: 0.04, droneHz: 48, droneGain: 0.026, birds: true },
  night: { windCutoff: 260, windGain: 0.022, droneHz: 41, droneGain: 0.034, birds: false },
};

/**
 * The world's ambient sound.
 *
 * A wind bed of filtered noise over a low drone, with the occasional bird in
 * the daytime. It follows the engine's time of day, and it runs on the
 * ambience bus so the settings can fade it.
 */
class AmbienceEngine {
  private time: AmbienceTime = 'day';
  private windSource: AudioBufferSourceNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private drone: OscillatorNode | null = null;
  private droneGain: GainNode | null = null;
  private nextBirdAt = 0;
  private running = false;

  /** The time of day the bed is dressed for. */
  setTime(time: AmbienceTime): void {
    if (this.time === time) return;
    this.time = time;
    if (this.running) this.applyBed();
  }

  getTime(): AmbienceTime {
    return this.time;
  }

  /** Starts the bed, if it is not already running. */
  start(): void {
    if (this.running) return;
    const ctx = audioBuses.ensureContext();
    if (!ctx) return;
    const bus = audioBuses.bus('ambience');
    if (!bus) return;

    // The wind is a long loop of noise through a low-pass.
    const len = Math.floor(ctx.sampleRate * 4);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      // Brown noise, which is far less harsh than white.
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
    // Smooth the seam so the loop does not click.
    const fade = Math.floor(ctx.sampleRate * 0.05);
    for (let i = 0; i < fade; i++) {
      const k = i / fade;
      data[i] *= k;
      data[len - 1 - i] *= k;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const gain = ctx.createGain();
    source.connect(filter);
    filter.connect(gain);
    gain.connect(bus);
    source.start();

    this.windSource = source;
    this.windFilter = filter;
    this.windGain = gain;

    // A low drone underneath it.
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const droneGain = ctx.createGain();
    osc.connect(droneGain);
    droneGain.connect(bus);
    osc.start();
    this.drone = osc;
    this.droneGain = droneGain;

    this.running = true;
    this.applyBed();
    this.scheduleBird();
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    try {
      this.windSource?.stop();
      this.drone?.stop();
    } catch {
      // Already stopped.
    }
    this.windSource?.disconnect();
    this.windGain?.disconnect();
    this.drone?.disconnect();
    this.droneGain?.disconnect();
    this.windSource = null;
    this.windGain = null;
    this.drone = null;
    this.droneGain = null;
  }

  /** Called each frame, so the bird calls land when they are due. */
  update(now: number): void {
    if (!this.running) return;
    if (now < this.nextBirdAt) return;
    this.scheduleBird();
    this.playBird();
  }

  private applyBed(): void {
    const ctx = audioBuses.context();
    if (!ctx) return;
    const bed = BEDS[this.time];
    const now = ctx.currentTime;
    if (this.windFilter) {
      this.windFilter.frequency.setTargetAtTime(bed.windCutoff, now, 0.8);
    }
    if (this.windGain) {
      this.windGain.gain.setTargetAtTime(bed.windGain, now, 0.8);
    }
    if (this.drone) {
      this.drone.frequency.setTargetAtTime(bed.droneHz, now, 1.2);
    }
    if (this.droneGain) {
      this.droneGain.gain.setTargetAtTime(bed.droneGain, now, 1.2);
    }
  }

  private scheduleBird(): void {
    this.nextBirdAt = performance.now() + randRange(7000, 18000);
  }

  /** A short chirp: two quick notes a little apart. */
  private playBird(): void {
    if (!BEDS[this.time].birds) return;
    const ctx = audioBuses.ensureContext();
    const bus = audioBuses.bus('ambience');
    if (!ctx || !bus) return;
    const now = ctx.currentTime;
    const base = randRange(2400, 3400);
    for (let i = 0; i < 2; i++) {
      const at = now + i * 0.09;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base * (i === 0 ? 1 : 1.16), at);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.05, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0008, at + 0.075);
      osc.connect(gain);
      gain.connect(bus);
      osc.start(at);
      osc.stop(at + 0.1);
    }
  }
}

export const ambience = new AmbienceEngine();
