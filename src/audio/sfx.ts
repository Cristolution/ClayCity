import { audioBuses } from './audio_buses.ts';

/**
 * Lightweight Web Audio synthesizer for crisp shooter SFX:
 * weapon shots, hitmarkers, headshot chimes, reloads, and explosions.
 */
class CombatSfxEngine {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;
  enabled = true;

  private ensureCtx(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      // The bus system owns the audio context, so the whole game shares one
      // mix and one set of faders.
      this.ctx = audioBuses.ensureContext();
      if (!this.ctx) return null;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (!this.noiseBuf && this.ctx) {
      const len = Math.floor(this.ctx.sampleRate * 0.35);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuf = buf;
    }
    return this.ctx;
  }

  playShot(gearId: string): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.noiseBuf) return;
    const now = ctx.currentTime;

    // Punchy filtered noise burst
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    const gain = ctx.createGain();

    let dur = 0.09;
    let vol = 0.16;
    if (gearId === 'sniper') {
      filter.frequency.setValueAtTime(1600, now);
      filter.Q.value = 0.9;
      dur = 0.22;
      vol = 0.24;
    } else if (gearId === 'shotgun') {
      filter.frequency.setValueAtTime(750, now);
      filter.Q.value = 0.6;
      dur = 0.2;
      vol = 0.24;
    } else if (gearId === 'pistol') {
      filter.frequency.setValueAtTime(1400, now);
      filter.Q.value = 1.1;
      dur = 0.08;
      vol = 0.14;
    } else {
      // ak_rifle
      filter.frequency.setValueAtTime(1150, now);
      filter.Q.value = 0.9;
      dur = 0.11;
      vol = 0.16;
    }

    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(audioBuses.bus('sfx') ?? ctx.destination);
    src.start(now);
    src.stop(now + dur);

    // Low thump transient
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(gearId === 'shotgun' ? 140 : 190, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.07);
    oscGain.gain.setValueAtTime(vol * 0.85, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  playHitmarker(crit = false, kill = false): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = crit ? 'sine' : 'triangle';
    const f1 = kill ? 1320 : crit ? 1120 : 780;
    osc.frequency.setValueAtTime(f1, now);
    osc.frequency.exponentialRampToValueAtTime(f1 * (crit ? 1.25 : 0.72), now + 0.06);
    gain.gain.setValueAtTime(crit ? 0.14 : 0.1, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(gain);
    gain.connect(audioBuses.bus('sfx') ?? ctx.destination);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  playReload(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.setValueAtTime(640, now + 0.05);
    gain.gain.setValueAtTime(0.05, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(gain);
    gain.connect(audioBuses.bus('sfx') ?? ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  playExplosion(): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.noiseBuf) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(audioBuses.bus('sfx') ?? ctx.destination);
    src.start(now);
    src.stop(now + 0.35);
  }
}

export const combatSfx = new CombatSfxEngine();
