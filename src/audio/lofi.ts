import { audioBuses } from './audio_buses.ts';

/**
 * Procedural Web Audio Lo-Fi chill synthesizer.
 * Zero external audio files: warm Rhodes electric piano chords, muted sub-bass,
 * soft brushed boom-bap drums, tape wobble LFO, and gentle vinyl warmth.
 */

interface ChordStep {
  notes: number[]; // MIDI note numbers
  bass: number;
}

// Fmaj9 -> Em7 -> Dm9 -> Cmaj9 (warm classic chill Lo-Fi turnaround)
const PROGRESSION: ChordStep[] = [
  { notes: [65, 69, 72, 76, 79], bass: 41 }, // Fmaj9
  { notes: [64, 67, 71, 74, 79], bass: 40 }, // Em7
  { notes: [62, 65, 69, 72, 76], bass: 38 }, // Dm9
  { notes: [60, 64, 67, 71, 74], bass: 36 }, // Cmaj9
];

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export class LoFiAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicBus: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private vinylSource: AudioBufferSourceNode | null = null;
  private vinylGain: GainNode | null = null;
  private timerId: number | null = null;

  private enabled = false;
  private volume = 0.42;
  private stepIndex = 0;

  isEnabled(): boolean {
    return this.enabled;
  }

  getVolume(): number {
    return this.volume;
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.enabled ? this.volume : 0,
        this.ctx.currentTime,
        0.08,
      );
    }
  }

  toggle(): boolean {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (typeof window === 'undefined') return;

    if (on) {
      this.ensureGraph();
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.25);
      }
      if (this.timerId === null) {
        // 74 BPM -> 16th/8th groove step (~202ms per 16th note)
        this.stepIndex = 0;
        this.scheduleStep();
        this.timerId = window.setInterval(() => this.scheduleStep(), 202);
      }
    } else {
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12);
      }
      if (this.timerId !== null) {
        clearInterval(this.timerId);
        this.timerId = null;
      }
    }
  }

  private ensureGraph(): void {
    if (this.ctx) return;
    // The bus system owns the audio context, so there is one context and one
    // mix rather than a separate graph per engine.
    const ctx = audioBuses.ensureContext();
    if (!ctx) return;

    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(audioBuses.bus('music') ?? ctx.destination);
    this.masterGain = master;

    // Warm tape low-pass filter on the whole mix
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1650;
    lp.Q.value = 0.6;
    lp.connect(master);
    this.musicBus = lp;

    // Create 2-second soft vinyl crackle noise buffer
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      // Soft pink-ish hiss + sparse tiny dust pops
      const hiss = (Math.random() * 2 - 1) * 0.015;
      const pop = Math.random() < 0.0007 ? (Math.random() * 2 - 1) * 0.14 : 0;
      data[i] = hiss + pop;
    }
    this.noiseBuffer = buf;

    const vSrc = ctx.createBufferSource();
    vSrc.buffer = buf;
    vSrc.loop = true;

    const vBp = ctx.createBiquadFilter();
    vBp.type = 'bandpass';
    vBp.frequency.value = 1900;
    vBp.Q.value = 0.9;

    const vGain = ctx.createGain();
    vGain.gain.value = 0.11;
    vSrc.connect(vBp);
    vBp.connect(vGain);
    vGain.connect(master);
    vSrc.start();
    this.vinylSource = vSrc;
    this.vinylGain = vGain;
  }

  private scheduleStep(): void {
    if (!this.ctx || !this.musicBus || !this.enabled) return;
    const ctx = this.ctx;
    const stepInBar = this.stepIndex % 16;
    const barIndex = Math.floor(this.stepIndex / 16) % PROGRESSION.length;
    const chord = PROGRESSION[barIndex];

    // Subtle swing on odd 16th steps
    const swing = stepInBar % 2 === 1 ? 0.022 : 0;
    const now = ctx.currentTime + 0.03 + swing;

    // Trigger lush warm Rhodes chord at beat 1 & soft turnaround on beat 3.5
    if (stepInBar === 0) {
      this.playChord(chord.notes, now, 2.8, 0.065);
      this.playBass(chord.bass, now, 1.5, 0.16);
    } else if (stepInBar === 10) {
      this.playChord(chord.notes.slice(0, 4), now, 1.1, 0.04);
      this.playBass(chord.bass + 7, now, 0.65, 0.1);
    }

    // Gentle melodic Rhodes bell note
    if (stepInBar === 6 || stepInBar === 14) {
      const topNote = chord.notes[(barIndex + stepInBar) % chord.notes.length] + 12;
      this.playTone(topNote, now, 0.55, 0.035);
    }

    // Boom-bap Lo-Fi kick on 0, 7, 10
    if (stepInBar === 0 || stepInBar === 7 || stepInBar === 10) {
      this.playKick(now, stepInBar === 0 ? 0.34 : 0.22);
    }
    // Soft brushed snare on 4 & 12
    if (stepInBar === 4 || stepInBar === 12) {
      this.playSnare(now, 0.11);
    }
    // Soft closed hat on even 8ths
    if (stepInBar % 2 === 0) {
      this.playHat(now, stepInBar % 4 === 2 ? 0.045 : 0.025);
    }

    this.stepIndex = (this.stepIndex + 1) % (PROGRESSION.length * 16);
  }

  private playChord(notes: number[], start: number, dur: number, peakGain: number): void {
    if (!this.ctx || !this.musicBus) return;
    notes.forEach((midi, idx) => {
      const strum = idx * 0.028; // warm human finger roll
      const t = start + strum;
      const freq = midiToFreq(midi);

      const osc = this.ctx!.createOscillator();
      osc.type = 'triangle';
      // Slight tape drift detune
      osc.frequency.setValueAtTime(freq, t);
      osc.detune.setValueAtTime((idx % 2 === 0 ? 1 : -1) * 4.5, t);
      osc.detune.linearRampToValueAtTime((idx % 2 === 0 ? -3 : 3), t + dur);

      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peakGain, t + 0.06);
      g.gain.exponentialRampToValueAtTime(peakGain * 0.45, t + dur * 0.45);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      osc.connect(g);
      g.connect(this.musicBus!);
      osc.start(t);
      osc.stop(t + dur + 0.05);
    });
  }

  private playTone(midi: number, start: number, dur: number, peakGain: number): void {
    if (!this.ctx || !this.musicBus) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(midiToFreq(midi), start);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(peakGain, start + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    osc.connect(g);
    g.connect(this.musicBus);
    osc.start(start);
    osc.stop(start + dur + 0.03);
  }

  private playBass(midi: number, start: number, dur: number, peakGain: number): void {
    if (!this.ctx || !this.musicBus) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(midiToFreq(midi), start);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 260;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(peakGain, start + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    osc.connect(lp);
    lp.connect(g);
    g.connect(this.musicBus);
    osc.start(start);
    osc.stop(start + dur + 0.04);
  }

  private playKick(start: number, peakGain: number): void {
    if (!this.ctx || !this.musicBus) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(108, start);
    osc.frequency.exponentialRampToValueAtTime(42, start + 0.11);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(peakGain, start + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);

    osc.connect(g);
    g.connect(this.musicBus);
    osc.start(start);
    osc.stop(start + 0.26);
  }

  private playSnare(start: number, peakGain: number): void {
    if (!this.ctx || !this.musicBus || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1150;
    bp.Q.value = 1.2;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(peakGain, start);
    g.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.musicBus);
    src.start(start);
    src.stop(start + 0.16);
  }

  private playHat(start: number, peakGain: number): void {
    if (!this.ctx || !this.musicBus || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3400;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(peakGain, start);
    g.gain.exponentialRampToValueAtTime(0.0001, start + 0.045);

    src.connect(hp);
    hp.connect(g);
    g.connect(this.musicBus);
    src.start(start);
    src.stop(start + 0.06);
  }

  dispose(): void {
    this.setEnabled(false);
    try {
      this.vinylSource?.stop();
    } catch {
      // ignore
    }
    this.vinylGain?.disconnect();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}

export const lofiAudio = new LoFiAudioEngine();
