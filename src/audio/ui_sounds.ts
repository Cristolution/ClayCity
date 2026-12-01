/**
 * Interface sounds.
 *
 * The reference project walks the scene tree and hangs a click and a hover on
 * every button it finds. A React tree is rebuilt whenever a component
 * re-renders, so the equivalent is to listen on the document once and let
 * the events bubble up from whatever is under the pointer.
 *
 * `useUiSounds` is the whole contract: mount it once, near the root of the
 * app, and every button in the game gets a click on press and a hover when
 * the pointer or the keyboard reaches it.
 */

import { useEffect } from 'react';
import { audioBuses } from './audio_buses.ts';
import { createNoiseBuffer, jitter, noiseBurst, toneBurst } from './synth.ts';

const INTERACTIVE =
  'button, [role="button"], a[href], select, summary, input[type="button"], input[type="submit"], input[type="checkbox"], input[type="radio"]';

let noiseBuf: AudioBuffer | null = null;
let noiseCtx: AudioContext | null = null;

function ensureNoise(ctx: AudioContext): AudioBuffer {
  if (!noiseBuf || noiseCtx !== ctx) {
    noiseBuf = createNoiseBuffer(ctx, 0.2);
    noiseCtx = ctx;
  }
  return noiseBuf;
}

/** The click a button makes when it is pressed. */
export function playUiClick(): void {
  const ctx = audioBuses.ensureContext();
  const dest = audioBuses.bus('sfx');
  if (!ctx || !dest) return;

  const now = ctx.currentTime;
  const buf = ensureNoise(ctx);
  const pitch = jitter(1, 0.05);

  // A short wooden tick with a click of noise on the front.
  noiseBurst(ctx, dest, buf, {
    start: now,
    duration: 0.012,
    peak: 0.07,
    filterType: 'bandpass',
    frequency: 3200 * pitch,
    q: 1.2,
  });
  toneBurst(ctx, dest, {
    type: 'triangle',
    freqStart: 620 * pitch,
    freqEnd: 420 * pitch,
    start: now,
    duration: 0.055,
    peak: 0.075,
  });
}

/** The quiet sound a button makes when it is pointed at or focused. */
export function playUiHover(): void {
  // A hover is not a user gesture, so this must not create the context.
  const ctx = audioBuses.context();
  const dest = audioBuses.existingBus('sfx');
  if (!ctx || !dest) return;

  const now = ctx.currentTime;
  const buf = ensureNoise(ctx);
  const pitch = jitter(1, 0.04);

  noiseBurst(ctx, dest, buf, {
    start: now,
    duration: 0.016,
    peak: 0.03,
    filterType: 'highpass',
    frequency: 4200 * pitch,
  });
  toneBurst(ctx, dest, {
    type: 'sine',
    freqStart: 1180 * pitch,
    freqEnd: 1180 * pitch,
    start: now,
    duration: 0.035,
    peak: 0.022,
  });
}

/**
 * The closest interactive element under a pointer event, if there is one.
 */
function interactiveTarget(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null;
  return target.closest(INTERACTIVE);
}

/**
 * Gives every button in the game a click and a hover.
 *
 * Mount this once, at the root of the app. It listens on the document, so
 * buttons that appear and disappear are covered without any bookkeeping.
 */
export function useUiSounds(): void {
  useEffect(() => {
    let lastHovered: Element | null = null;

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (!interactiveTarget(e.target)) return;
      playUiClick();
    };

    const onPointerOver = (e: PointerEvent) => {
      const el = interactiveTarget(e.target);
      if (!el || el === lastHovered) return;
      lastHovered = el;
      playUiHover();
    };

    const onPointerOut = (e: PointerEvent) => {
      const el = interactiveTarget(e.target);
      if (el && el === lastHovered) lastHovered = null;
    };

    const onFocusIn = (e: FocusEvent) => {
      if (!interactiveTarget(e.target)) return;
      lastHovered = null;
      playUiHover();
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointerover', onPointerOver, true);
    document.addEventListener('pointerout', onPointerOut, true);
    document.addEventListener('focusin', onFocusIn, true);

    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointerover', onPointerOver, true);
      document.removeEventListener('pointerout', onPointerOut, true);
      document.removeEventListener('focusin', onFocusIn, true);
    };
  }, []);
}
