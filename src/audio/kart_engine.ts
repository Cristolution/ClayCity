import { audioBuses } from './audio_buses.ts';
import { clamp01 } from './synth.ts';

/**
 * The engine note.
 *
 * The reference synthesises it live from the kart's speed: a saw mixed with
 * a square, the pitch rising with the speed, and a brighter note while
 * boosting.
 */
class KartEngineSound {
  private saw: OscillatorNode | null = null;
  private square: OscillatorNode | null = null;
  private gain: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private running = false;

  /** The mix of the two oscillators: a saw for the body, a square for the edge. */
  private static readonly TONE_MIX = 0.55;

  start(): void {
    if (this.running) return;
    // The frame loop is not a user gesture, so the context is only used if
    // something else has already created it.
    const ctx = audioBuses.context();
    const bus = audioBuses.existingBus('sfx');
    if (!ctx || !bus) return;

    const gain = ctx.createGain();
    gain.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    filter.Q.value = 1.1;
    gain.connect(filter);
    filter.connect(bus);

    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    const sawGain = ctx.createGain();
    sawGain.gain.value = KartEngineSound.TONE_MIX;

    const square = ctx.createOscillator();
    square.type = 'square';
    const squareGain = ctx.createGain();
    squareGain.gain.value = 1 - KartEngineSound.TONE_MIX;

    saw.connect(sawGain);
    sawGain.connect(gain);
    square.connect(squareGain);
    squareGain.connect(gain);
    saw.start();
    square.start();

    this.saw = saw;
    this.square = square;
    this.gain = gain;
    this.filter = filter;
    this.running = true;
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    try {
      this.saw?.stop();
      this.square?.stop();
    } catch {
      // Already stopped.
    }
    this.saw?.disconnect();
    this.square?.disconnect();
    this.gain?.disconnect();
    this.filter?.disconnect();
    this.saw = null;
    this.square = null;
    this.gain = null;
    this.filter = null;
  }

  /**
   * Follows the car.
   *
   * @param speed01 how fast the car is going, from zero to one
   * @param boosting whether the boost is lit
   * @param throttle how hard the throttle is down
   * @param tone the character of the engine: a car is lower than a bike
   */
  update(speed01: number, boosting: boolean, throttle: number, tone = 0.85): void {
    if (!this.running) return;
    const ctx = audioBuses.context();
    if (!ctx || !this.saw || !this.square || !this.gain || !this.filter) return;

    const speed = clamp01(speed01);
    const now = ctx.currentTime;
    const hz = (46 + 105 * speed + (boosting ? 18 : 0)) * tone;
    this.saw.frequency.setTargetAtTime(hz, now, 0.08);
    this.square.frequency.setTargetAtTime(hz * 0.5, now, 0.08);
    this.filter.frequency.setTargetAtTime(600 + 1400 * speed, now, 0.12);
    this.gain.gain.setTargetAtTime(
      0.14 * (0.35 + 0.65 * speed) + 0.1 * clamp01(throttle) + (boosting ? 0.05 : 0),
      now,
      0.1,
    );
  }
}

export const kartEngine = new KartEngineSound();
