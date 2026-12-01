/**
 * Small Web Audio primitives shared by every sound in the engine.
 *
 * Nothing here loads a file: noise is generated into a buffer once and
 * oscillators do the rest. Every helper that starts a source also stops it
 * and disconnects the graph, so a sound leaves nothing behind.
 */

export type NoiseTint = 'white' | 'brown';

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

/**
 * The random pitch offset that keeps repeated sounds from sounding identical.
 * The reference project applies it as `pitch * randf_range(1 - jitter, 1 + jitter)`.
 */
export function jitter(base: number, amount: number): number {
  return base * randRange(1 - amount, 1 + amount);
}

/** Generates a noise buffer of the requested length and tint. */
export function createNoiseBuffer(
  ctx: AudioContext,
  seconds: number,
  tint: NoiseTint = 'white',
): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  if (tint === 'brown') {
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.5;
    }
  } else {
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
  }
  return buf;
}

/** A short burst of filtered noise, the workhorse of every impact sound. */
export function noiseBurst(
  ctx: AudioContext,
  dest: AudioNode,
  buffer: AudioBuffer,
  opts: {
    start: number;
    duration: number;
    peak: number;
    filterType: BiquadFilterType;
    frequency: number;
    q?: number;
    frequencyEnd?: number;
    attack?: number;
    highpass?: boolean;
  },
): void {
  const src = ctx.createBufferSource();
  src.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = opts.filterType;
  filter.frequency.setValueAtTime(opts.frequency, opts.start);
  filter.Q.value = opts.q ?? 1;
  if (opts.frequencyEnd !== undefined) {
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(opts.frequencyEnd, 20),
      opts.start + opts.duration,
    );
  }

  const gain = ctx.createGain();
  const attack = opts.attack ?? 0.003;
  gain.gain.setValueAtTime(0.0001, opts.start);
  gain.gain.linearRampToValueAtTime(Math.max(opts.peak, 0.0002), opts.start + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, opts.start + opts.duration);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(dest);
  src.start(opts.start);
  src.stop(opts.start + opts.duration + 0.02);
  src.onended = () => {
    src.disconnect();
    filter.disconnect();
    gain.disconnect();
  };
}

/** A pitched tone with an exponential decay. */
export function toneBurst(
  ctx: AudioContext,
  dest: AudioNode,
  opts: {
    type?: OscillatorType;
    freqStart: number;
    freqEnd?: number;
    start: number;
    duration: number;
    peak: number;
    attack?: number;
    detune?: number;
  },
): void {
  const osc = ctx.createOscillator();
  osc.type = opts.type ?? 'sine';
  osc.detune.value = opts.detune ?? 0;
  osc.frequency.setValueAtTime(Math.max(opts.freqStart, 1), opts.start);
  if (opts.freqEnd !== undefined && opts.freqEnd !== opts.freqStart) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(opts.freqEnd, 1),
      opts.start + opts.duration,
    );
  }

  const gain = ctx.createGain();
  const attack = opts.attack ?? 0.004;
  gain.gain.setValueAtTime(0.0001, opts.start);
  gain.gain.linearRampToValueAtTime(Math.max(opts.peak, 0.0002), opts.start + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, opts.start + opts.duration);

  osc.connect(gain);
  gain.connect(dest);
  osc.start(opts.start);
  osc.stop(opts.start + opts.duration + 0.02);
  osc.onended = () => {
    osc.disconnect();
    gain.disconnect();
  };
}

/**
 * A short resonant knock: a couple of ringing partials with a noisy strike
 * in front of them. Used for wood, and for the hollow body of the interface
 * click.
 */
export function knock(
  ctx: AudioContext,
  dest: AudioNode,
  buffer: AudioBuffer,
  opts: {
    start: number;
    partials: number[];
    duration: number;
    peak: number;
    strike?: number;
    strikeFrequency?: number;
  },
): void {
  const strike = opts.strike ?? 0.05;
  noiseBurst(ctx, dest, buffer, {
    start: opts.start,
    duration: strike,
    peak: opts.peak * 0.6,
    filterType: 'bandpass',
    frequency: opts.strikeFrequency ?? 1200,
    q: 1.2,
  });
  opts.partials.forEach((freq, i) => {
    toneBurst(ctx, dest, {
      type: 'triangle',
      freqStart: freq,
      freqEnd: freq * 0.94,
      start: opts.start,
      duration: opts.duration * (1 - i * 0.28),
      peak: opts.peak * (i === 0 ? 1 : 0.45),
    });
  });
}
