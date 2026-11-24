import { Copy, Dices, Eraser, Mountain, RotateCcw, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { SeededRNG } from '../core/rng.ts';
import {
  DEFAULT_PLACE_PARAMS,
  LAYOUT_N,
  PEAK_CHAR,
  PEAK_COLOR,
  PLACE_PARAM_DEFS,
  PLACE_PARAM_GROUPS,
  PLACE_ZONES,
  decodePlaceParams,
  encodePlaceParams,
  normalizePlaceParams,
  parseLayout,
  peakFromLayout,
  peakToCell,
  setZone,
} from '../gen/place_params.ts';
import type { PlaceParamDef, PlaceParams, PlacePeak } from '../gen/place_params.ts';

export {
  SHARE_CODE_PREFIX,
  decodePlaceParams,
  encodePlaceParams,
} from '../gen/place_params.ts';

export interface PlaceMakerProps {
  seed: number;
  params: PlaceParams;
  onChange(next: { seed: number; params: PlaceParams }): void;
  onClose?(): void;
  /** Accent colour used for the focus ring and the peak marker. */
  accentColor?: string;
}

type Brush = string;

interface Cursor {
  x: number;
  y: number;
}

const ACCENT = '#19B3A6';

const PANEL =
  'rounded-[12px] border border-[#222526]/12 bg-[#F8F7F4] shadow-lg dark:border-[#EAE8E3]/14 dark:bg-[#1F232D]';
const INK = 'text-[#222526] dark:text-[#EAE8E3]';
const MUTED = 'text-[#686661] dark:text-[#A1A6B3]';
const INPUT =
  'rounded-lg border border-[#222526]/15 bg-white px-2.5 py-1.5 text-xs text-[#222526] dark:border-[#EAE8E3]/15 dark:bg-[#2A2F3D] dark:text-[#EAE8E3]';
const BTN =
  'rounded-lg border border-[#222526]/15 bg-white px-3 py-1.5 text-xs font-semibold text-[#222526] transition hover:bg-[#E6E4DF] dark:border-[#EAE8E3]/14 dark:bg-[#2A2F3D] dark:text-[#EAE8E3] dark:hover:bg-[#353B4C]';

/**
 * The map maker: a painted 16x16 zone layout plus the knob set that drives
 * the world generator.
 *
 * The layout painter works with a mouse (left-drag paints, right-drag erases)
 * and with the keyboard (arrows move the focus cursor, Enter paints, and
 * pushing the cursor past an edge lets focus leave the grid again).
 */
export function PlaceMaker({
  seed,
  params,
  onChange,
  onClose,
  accentColor = ACCENT,
}: PlaceMakerProps) {
  const [brush, setBrush] = useState<Brush>('P');
  const [cursor, setCursor] = useState<Cursor>({ x: LAYOUT_N / 2, y: LAYOUT_N / 2 });
  const [hover, setHover] = useState<Cursor | null>(null);
  const [gridFocused, setGridFocused] = useState(false);
  const [codeInput, setCodeInput] = useState('');
  const [status, setStatus] = useState<string | null>(null);

  // The drag state lives in a ref: a mouse move must not wait for a re-render
  // to know that a stroke is still in progress.
  const painting = useRef<{ erase: boolean } | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);

  const layout = useMemo(() => parseLayout(params.layout), [params.layout]);
  const peakCell = useMemo(() => peakToCell(params.peak), [params.peak]);
  const currentCode = useMemo(() => encodePlaceParams(seed, params), [seed, params]);

  useEffect(() => {
    const stop = () => {
      painting.current = null;
    };
    window.addEventListener('mouseup', stop);
    window.addEventListener('blur', stop);
    return () => {
      window.removeEventListener('mouseup', stop);
      window.removeEventListener('blur', stop);
    };
  }, []);

  const paintCell = useCallback(
    (x: number, y: number, erase: boolean) => {
      const nextLayout = setZone(layout, x, y, erase ? '.' : brush);
      const nextPeak = peakFromLayout(nextLayout);
      // The peak marker and the peak parameter always agree: painting the
      // marker sets the parameter, and painting over the marker clears it.
      let peak: PlacePeak;
      const before = peakToCell(peakFromLayout(layout));
      if (nextPeak) peak = nextPeak;
      else if (before && before.x === x && before.y === y) peak = { x: -1, y: -1 };
      else peak = params.peak;
      onChange({ seed, params: { ...params, layout: nextLayout, peak } });
    },
    [brush, layout, onChange, params, seed],
  );

  const updateParam = useCallback(
    (def: PlaceParamDef, value: number) => {
      onChange({
        seed,
        params: normalizePlaceParams({ ...params, [def.id]: value }),
      });
    },
    [onChange, params, seed],
  );

  const randomise = useCallback(() => {
    // A deterministic mixer over the clock plus the current seed: the same
    // click always lands somewhere sensible, and two clicks never collide.
    const mixer = new SeededRNG((Date.now() ^ Math.imul(seed + 1, 2654435761)) >>> 0);
    const next: Record<string, number> = {};
    for (const def of PLACE_PARAM_DEFS) {
      const steps = Math.round((def.max - def.min) / def.step);
      next[def.id] = def.min + mixer.int(0, steps) * def.step;
    }
    onChange({ seed, params: normalizePlaceParams({ ...params, ...next }) });
    setStatus('Knobs re-rolled. The painted layout was kept.');
  }, [onChange, params, seed]);

  const reset = useCallback(() => {
    onChange({ seed, params: normalizePlaceParams(DEFAULT_PLACE_PARAMS) });
    setStatus('Reset to the default knobs.');
  }, [onChange, seed]);

  const applyCode = useCallback(() => {
    const decoded = decodePlaceParams(codeInput);
    if (!decoded) {
      setStatus('That is not a Clay Engine map code.');
      return;
    }
    onChange(decoded);
    setStatus('Map code applied.');
  }, [codeInput, onChange]);

  const copyCode = useCallback(() => {
    try {
      void navigator.clipboard?.writeText(currentCode);
      setStatus('Code copied to the clipboard.');
    } catch {
      setStatus('Copy the code from the box below.');
    }
  }, [currentCode]);

  const onGridKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      let dx = 0;
      let dy = 0;
      if (e.key === 'ArrowLeft') dx = -1;
      else if (e.key === 'ArrowRight') dx = 1;
      else if (e.key === 'ArrowUp') dy = -1;
      else if (e.key === 'ArrowDown') dy = 1;

      if (dx !== 0 || dy !== 0) {
        e.preventDefault();
        const nx = cursor.x + dx;
        const ny = cursor.y + dy;
        if (nx < 0 || ny < 0 || nx >= LAYOUT_N || ny >= LAYOUT_N) {
          // Moving past an edge hands focus back to the page.
          gridRef.current?.blur();
          return;
        }
        setCursor({ x: nx, y: ny });
        return;
      }

      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        paintCell(cursor.x, cursor.y, false);
        return;
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        paintCell(cursor.x, cursor.y, true);
      }
    },
    [cursor, paintCell],
  );

  return (
    <div
      className="fixed inset-0 z-30 flex items-start justify-center bg-[#14171d]/45 p-4 backdrop-blur-[2px] md:p-6"
      onClick={onClose}
      role="presentation"
    >
      <div
        className={`${PANEL} pointer-events-auto flex max-h-[92vh] w-full max-w-[980px] flex-col overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#222526]/10 px-5 py-3 dark:border-[#EAE8E3]/12">
          <div>
            <h2 className={`text-sm font-bold ${INK}`}>Map Maker</h2>
            <p className={`text-[11px] ${MUTED}`}>
              Paint the city, then tune the knobs. Same seed + same knobs = same world.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5">
              <label className={`text-[11px] font-semibold ${MUTED}`}>Seed</label>
              <input
                type="number"
                value={seed}
                onChange={(e) => onChange({ seed: Math.trunc(Number(e.target.value) || 0), params })}
                className={`font-mono-num w-24 ${INPUT}`}
              />
              <button
                title="New seed"
                onClick={() =>
                  onChange({ seed: Math.floor(Date.now() % 9999) + 1, params })
                }
                className={BTN}
              >
                <Dices className="h-3.5 w-3.5" />
              </button>
            </div>
            {onClose && (
              <button onClick={onClose} className={`rounded-md px-2 py-1 text-xs font-medium ${MUTED} hover:bg-[#E6E4DF] dark:hover:bg-[#2A2F3D]`}>
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 gap-5 overflow-y-auto p-5 md:grid-cols-[minmax(0,1fr)_320px]">
          {/* Layout painter */}
          <section className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between">
              <h3 className={`text-xs font-semibold ${MUTED}`}>Layout · 16 × 16</h3>
              <span className={`text-[11px] ${MUTED}`}>
                Left-drag paints · right-drag erases · arrows move, Enter paints
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {PLACE_ZONES.map((zone) => (
                <button
                  key={zone.char}
                  onClick={() => setBrush(zone.char)}
                  title={zone.meaning}
                  className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                    brush === zone.char
                      ? 'border-[#222526] bg-[#222526] text-white dark:border-[#EAE8E3] dark:bg-[#EAE8E3] dark:text-[#171A21]'
                      : 'border-[#222526]/12 bg-white text-[#222526] hover:bg-[#E6E4DF] dark:border-[#EAE8E3]/12 dark:bg-[#2A2F3D] dark:text-[#EAE8E3]'
                  }`}
                >
                  <span
                    className="h-3 w-3 rounded-[3px] border border-black/10"
                    style={{ backgroundColor: zone.color }}
                  />
                  {zone.label}
                </button>
              ))}
              <button
                onClick={() => setBrush(PEAK_CHAR)}
                title="Places the hill peak."
                className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                  brush === PEAK_CHAR
                    ? 'border-[#222526] bg-[#222526] text-white dark:border-[#EAE8E3] dark:bg-[#EAE8E3] dark:text-[#171A21]'
                    : 'border-[#222526]/12 bg-white text-[#222526] hover:bg-[#E6E4DF] dark:border-[#EAE8E3]/12 dark:bg-[#2A2F3D] dark:text-[#EAE8E3]'
                }`}
              >
                <Mountain className="h-3.5 w-3.5" style={{ color: PEAK_COLOR }} />
                Peak
              </button>
              <button
                onClick={() => setBrush('.')}
                title="Erases back to automatic."
                className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                  brush === '.'
                    ? 'border-[#222526] bg-[#222526] text-white dark:border-[#EAE8E3] dark:bg-[#EAE8E3] dark:text-[#171A21]'
                    : 'border-[#222526]/12 bg-white text-[#222526] hover:bg-[#E6E4DF] dark:border-[#EAE8E3]/12 dark:bg-[#2A2F3D] dark:text-[#EAE8E3]'
                }`}
              >
                <Eraser className="h-3.5 w-3.5" />
                Auto
              </button>
            </div>

            <div
              ref={gridRef}
              tabIndex={0}
              role="application"
              aria-label="Layout painter grid"
              onKeyDown={onGridKeyDown}
              onFocus={() => setGridFocused(true)}
              onBlur={() => setGridFocused(false)}
              onContextMenu={(e) => e.preventDefault()}
              onMouseLeave={() => setHover(null)}
              className="w-full max-w-[420px] cursor-crosshair select-none rounded-[10px] border border-[#222526]/12 bg-white p-1.5 outline-none focus-visible:ring-2 dark:border-[#EAE8E3]/12 dark:bg-[#141820]"
              style={gridFocused ? { boxShadow: `0 0 0 2px ${accentColor}` } : undefined}
            >
              <div className="grid grid-cols-[repeat(16,minmax(0,1fr))] gap-px">
                {Array.from({ length: LAYOUT_N * LAYOUT_N }, (_, i) => {
                  const x = i % LAYOUT_N;
                  const y = Math.floor(i / LAYOUT_N);
                  const char = layout.charAt(i);
                  const isPeakChar = char === PEAK_CHAR;
                  const zone = PLACE_ZONES.find((z) => z.char === char);
                  const isPeakMarker = peakCell && peakCell.x === x && peakCell.y === y;
                  const isHovered = hover && hover.x === x && hover.y === y;
                  const isCursor = gridFocused && cursor.x === x && cursor.y === y;
                  return (
                    <div
                      key={i}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        const erase = e.button === 2;
                        painting.current = { erase };
                        setCursor({ x, y });
                        paintCell(x, y, erase);
                      }}
                      onMouseEnter={() => {
                        setHover({ x, y });
                        if (painting.current) paintCell(x, y, painting.current.erase);
                      }}
                      className="relative aspect-square"
                      style={{ backgroundColor: isPeakChar ? PEAK_COLOR : zone?.color ?? '#E0DED9' }}
                    >
                      {isPeakChar && (
                        <span className="absolute inset-0 flex items-center justify-center text-[9px] leading-none text-white">
                          ▲
                        </span>
                      )}
                      {!isPeakChar && isPeakMarker && (
                        <span className="absolute inset-0 flex items-center justify-center text-[9px] leading-none text-white">
                          ▲
                        </span>
                      )}
                      {isHovered && (
                        <span className="pointer-events-none absolute inset-0 ring-2 ring-inset ring-black/40" />
                      )}
                      {isCursor && (
                        <span
                          className="pointer-events-none absolute inset-0 ring-2 ring-inset"
                          style={{ boxShadow: `inset 0 0 0 2px ${accentColor}` }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <p className={`text-[11px] leading-relaxed ${MUTED}`}>
              Top of the grid is the back of the city, the bottom is the front.
              Plaza flattens to its lowest point, Street becomes an alley, Empty drops to
              ground level, Low caps buildings at 2, Tall lifts the cap and favours towers.
            </p>
          </section>

          {/* Knobs */}
          <section className="flex flex-col gap-4">
            <div className="flex gap-2">
              <button onClick={randomise} className={`flex-1 ${BTN}`}>
                <span className="inline-flex items-center gap-1.5">
                  <Dices className="h-3.5 w-3.5" />
                  Randomise
                </span>
              </button>
              <button onClick={reset} className={`flex-1 ${BTN}`}>
                <span className="inline-flex items-center gap-1.5">
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </span>
              </button>
            </div>

            {PLACE_PARAM_GROUPS.map((group) => {
              const defs = PLACE_PARAM_DEFS.filter((d) => d.group === group.id);
              if (defs.length === 0) return null;
              return (
                <div key={group.id} className="flex flex-col gap-2.5">
                  <div className={`text-[11px] font-bold uppercase tracking-wide ${MUTED}`}>
                    {group.label}
                  </div>
                  {defs.map((def) => (
                    <div key={def.id} className="flex flex-col gap-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <label className={`text-[11px] font-semibold ${INK}`}>{def.label}</label>
                        <span className={`font-mono-num text-[11px] ${MUTED}`}>
                          {formatValue(def, params[def.id])}
                        </span>
                      </div>
                      {def.choices ? (
                        <div className="flex gap-1">
                          {def.choices.map((choice) => (
                            <button
                              key={choice.value}
                              onClick={() => updateParam(def, choice.value)}
                              className={`flex-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                                Math.round(params[def.id]) === choice.value
                                  ? 'border-[#222526] bg-[#222526] text-white dark:border-[#EAE8E3] dark:bg-[#EAE8E3] dark:text-[#171A21]'
                                  : 'border-[#222526]/12 bg-white text-[#222526] hover:bg-[#E6E4DF] dark:border-[#EAE8E3]/12 dark:bg-[#2A2F3D] dark:text-[#EAE8E3]'
                              }`}
                            >
                              {choice.label}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <input
                          type="range"
                          min={def.min}
                          max={def.max}
                          step={def.step}
                          value={params[def.id]}
                          aria-label={def.label}
                          onChange={(e) => updateParam(def, Number(e.target.value))}
                          className="w-full accent-[#19B3A6]"
                        />
                      )}
                    </div>
                  ))}
                </div>
              );
            })}

            {/* Share code */}
            <div className="flex flex-col gap-2 border-t border-[#222526]/10 pt-3 dark:border-[#EAE8E3]/12">
              <div className={`text-[11px] font-bold uppercase tracking-wide ${MUTED}`}>
                Share code
              </div>
              <div className="flex gap-1.5">
                <input
                  readOnly
                  value={currentCode}
                  onFocus={(e) => e.currentTarget.select()}
                  className={`font-mono-num w-full truncate ${INPUT}`}
                />
                <button onClick={copyCode} title="Copy code" className={BTN}>
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex gap-1.5">
                <input
                  value={codeInput}
                  placeholder="Paste a friend's CLAY1- code"
                  onChange={(e) => setCodeInput(e.target.value)}
                  className={`font-mono-num w-full truncate ${INPUT}`}
                />
                <button onClick={applyCode} className={BTN}>
                  Apply
                </button>
              </div>
            </div>

            {status && <div className={`text-[11px] font-medium ${MUTED}`}>{status}</div>}
          </section>
        </div>
      </div>
    </div>
  );
}

function formatValue(def: PlaceParamDef, value: number): string {
  if (def.integer) return String(Math.round(value));
  const decimals = def.step >= 1 ? 0 : def.step >= 0.1 ? 1 : 2;
  return value.toFixed(decimals);
}
