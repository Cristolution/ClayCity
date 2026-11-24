import { Eraser, PenLine, Undo2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Vec3 } from '../core/types.ts';
import {
  PATH_DRAW_DEFAULTS,
  PathDrawer as PathDrawEngine,
  polylineLength,
  type PathCutReason,
} from '../gen/path_draw.ts';

// ---------------------------------------------------------------------------
// The path drawing surface
//
// Hold the right mouse button (or shift and the left one) and drag: the
// stroke follows the pointer and the ribbon is live while it is drawn.
//
// The keyboard drives the same engine: the arrows move a cursor and holding
// space draws from it. A gamepad, when one is plugged in, does the same with
// the left stick and the right trigger.
//
// The component owns no renderer: the caller projects the pointer onto the
// ground and draws the preview ribbon from `onPreview`.
// ---------------------------------------------------------------------------

export interface PathDrawerProps {
  /** Whether the drawer is listening. */
  open?: boolean;
  /** Projects a screen position onto the ground. Null when the ray misses. */
  projectToGround(clientX: number, clientY: number): { x: number; z: number; y?: number } | null;
  /** Projects a world point back onto the screen, for the live ribbon. */
  projectToScreen?(point: { x: number; z: number }): { x: number; y: number } | null;
  /** Called when a stroke finishes, with the whole path. */
  onComplete(
    points: Vec3[],
    cut: { reason: PathCutReason; at?: { x: number; z: number } } | null,
  ): void;
  /** Called on every change with the live polyline, null when there is none. */
  onPreview?(points: Vec3[] | null): void;
  /** Called when the path is cleared. */
  onClear?(): void;
  /** Called when the drawer closes. */
  onClose?(): void;
  /** Accent colour for the ribbon and the focus ring. */
  accentColor?: string;
  /** Metres between the resampled points. */
  spacing?: number;
  /** Samples in the moving average. */
  smoothingSamples?: number;
  /** True when a point is over water: the stroke is cut there. */
  waterTest?(x: number, z: number): boolean;
  /** The heading shown in the panel. */
  title?: string;
}

const ACCENT = '#19B3A6';

const PANEL =
  'rounded-[12px] border border-[#222526]/12 bg-[#F8F7F4] shadow-lg dark:border-[#EAE8E3]/14 dark:bg-[#1F232D]';
const INK = 'text-[#222526] dark:text-[#EAE8E3]';
const MUTED = 'text-[#686661] dark:text-[#A1A6B3]';
const BTN =
  'flex items-center gap-1.5 rounded-lg border border-[#222526]/15 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#222526] transition hover:bg-[#E6E4DF] dark:border-[#EAE8E3]/14 dark:bg-[#2A2F3D] dark:text-[#EAE8E3] dark:hover:bg-[#353B4C]';

/** Screen pixels a second at full stick. */
const CURSOR_SPEED = 900;
/** Screen pixels an arrow key moves the cursor. */
const KEY_STEP = 24;
/** How far the right trigger must be pulled before it draws. */
const TRIGGER_DEADZONE = 0.35;

export function PathDrawer({
  open = true,
  projectToGround,
  projectToScreen,
  onComplete,
  onPreview,
  onClear,
  onClose,
  accentColor = ACCENT,
  spacing = PATH_DRAW_DEFAULTS.spacing,
  smoothingSamples = PATH_DRAW_DEFAULTS.smoothingSamples,
  waterTest,
  title = 'Draw a path',
}: PathDrawerProps) {
  const [finished, setFinished] = useState<Vec3[]>([]);
  const [live, setLive] = useState<Vec3[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [cut, setCut] = useState<{ reason: PathCutReason; at?: { x: number; z: number } } | null>(
    null,
  );
  const [status, setStatus] = useState<string | null>(null);
  const [cursor, setCursor] = useState({ x: 0, y: 0 });
  const [kbdMode, setKbdMode] = useState(false);
  const [history, setHistory] = useState<Vec3[][]>([]);

  // The engine outlives the render, so everything it calls into lives in a
  // ref and the engine itself is built once.
  const waterTestRef = useRef(waterTest);
  waterTestRef.current = waterTest;
  const projectRef = useRef(projectToGround);
  projectRef.current = projectToGround;

  const engineRef = useRef<PathDrawEngine | null>(null);
  if (engineRef.current === null) {
    engineRef.current = new PathDrawEngine({
      spacing,
      smoothingSamples,
      waterTest: (x, z) => waterTestRef.current?.(x, z) ?? false,
    });
  }

  const cursorRef = useRef(cursor);
  const keyDrawingRef = useRef(false);
  const padDrawingRef = useRef(false);

  const pushLive = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    setLive(engine.points.map((p) => ({ ...p })));
  }, []);

  const finishStroke = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const result = engine.endStroke();
    const points = result.points.map((p) => ({ ...p }));
    const cutInfo = result.reason ? { reason: result.reason, at: result.cutAt } : null;
    setDrawing(false);
    setLive([]);
    setCut(cutInfo);
    if (points.length >= 2) {
      setFinished(points);
      setHistory((h) => [...h, points]);
      onPreview?.(points);
      onComplete(points, cutInfo);
    } else {
      onPreview?.(null);
      setStatus('That stroke was too short to keep.');
    }
  }, [onComplete, onPreview]);

  const beginStrokeAt = useCallback((x: number, z: number, y?: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.beginStroke({ x, z, y });
    setDrawing(true);
    setCut(null);
    setStatus(null);
    setLive([]);
  }, []);

  const addPointAt = useCallback(
    (x: number, z: number, y?: number): boolean => {
      const engine = engineRef.current;
      if (!engine) return true;
      const ok = engine.addPoint({ x, z, y });
      if (ok) pushLive();
      return ok;
    },
    [pushLive],
  );

  // --- the mouse ------------------------------------------------------------
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const wantsDraw = e.button === 2 || (e.button === 0 && e.shiftKey);
      if (!wantsDraw) return;
      e.preventDefault();
      const p = projectRef.current?.(e.clientX, e.clientY);
      if (!p) return;
      setKbdMode(false);
      beginStrokeAt(p.x, p.z, p.y);
      addPointAt(p.x, p.z, p.y);
    };
    const onMove = (e: MouseEvent) => {
      const engine = engineRef.current;
      if (!engine?.drawing) return;
      const p = projectRef.current?.(e.clientX, e.clientY);
      if (!p) return;
      if (!addPointAt(p.x, p.z, p.y)) finishStroke();
    };
    const onUp = () => {
      const engine = engineRef.current;
      if (!engine?.drawing) return;
      finishStroke();
    };
    const onContext = (e: Event) => e.preventDefault();
    const onBlur = () => {
      const engine = engineRef.current;
      if (engine?.drawing) finishStroke();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('contextmenu', onContext);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('contextmenu', onContext);
      window.removeEventListener('blur', onBlur);
    };
  }, [open, addPointAt, beginStrokeAt, finishStroke]);

  // --- the keyboard ---------------------------------------------------------
  useEffect(() => {
    if (!open) return;
    const isTyping = (t: EventTarget | null): boolean => {
      const el = t as HTMLElement | null;
      if (!el || !el.tagName) return false;
      const tag = el.tagName.toLowerCase();
      return (
        tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable === true
      );
    };

    const moveCursor = (dx: number, dy: number) => {
      const c = cursorRef.current;
      const next = {
        x: Math.max(0, Math.min(window.innerWidth, c.x + dx)),
        y: Math.max(0, Math.min(window.innerHeight, c.y + dy)),
      };
      cursorRef.current = next;
      setCursor(next);
      setKbdMode(true);
      const engine = engineRef.current;
      if (engine?.drawing) {
        const p = projectRef.current?.(next.x, next.y);
        if (p) addPointAt(p.x, p.z, p.y);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      let dx = 0;
      let dy = 0;
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') dx = -KEY_STEP;
      else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') dx = KEY_STEP;
      else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') dy = -KEY_STEP;
      else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') dy = KEY_STEP;
      if (dx !== 0 || dy !== 0) {
        e.preventDefault();
        moveCursor(dx, dy);
        return;
      }
      if ((e.key === ' ' || e.key === 'Enter') && !keyDrawingRef.current) {
        e.preventDefault();
        const c = cursorRef.current;
        const p = projectRef.current?.(c.x, c.y);
        if (!p) return;
        keyDrawingRef.current = true;
        beginStrokeAt(p.x, p.z, p.y);
        addPointAt(p.x, p.z, p.y);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      if (e.key !== ' ' && e.key !== 'Enter') return;
      if (!keyDrawingRef.current) return;
      keyDrawingRef.current = false;
      const engine = engineRef.current;
      if (engine?.drawing) finishStroke();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [open, addPointAt, beginStrokeAt, finishStroke]);

  // --- the gamepad ----------------------------------------------------------
  useEffect(() => {
    if (!open) return;
    let raf = 0;
    let last = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      const dt = last === 0 ? 0 : (t - last) / 1000;
      last = t;
      const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
      for (const pad of pads) {
        if (!pad) continue;
        const trigger = pad.buttons[7]?.value ?? 0;
        const stickX = pad.axes[0] ?? 0;
        const stickY = pad.axes[1] ?? 0;
        if (Math.abs(stickX) > 0.18 || Math.abs(stickY) > 0.18) {
          const c = cursorRef.current;
          const next = {
            x: Math.max(0, Math.min(window.innerWidth, c.x + stickX * CURSOR_SPEED * dt)),
            y: Math.max(0, Math.min(window.innerHeight, c.y + stickY * CURSOR_SPEED * dt)),
          };
          cursorRef.current = next;
          setCursor(next);
          setKbdMode(true);
          const engine = engineRef.current;
          if (engine?.drawing) {
            const p = projectRef.current?.(next.x, next.y);
            if (p) addPointAt(p.x, p.z, p.y);
          }
        }
        if (trigger > TRIGGER_DEADZONE) {
          const engine = engineRef.current;
          if (!engine) continue;
          if (!padDrawingRef.current) {
            const c = cursorRef.current;
            const p = projectRef.current?.(c.x, c.y);
            if (!p) continue;
            padDrawingRef.current = true;
            beginStrokeAt(p.x, p.z, p.y);
            addPointAt(p.x, p.z, p.y);
          } else {
            const p = projectRef.current?.(cursorRef.current.x, cursorRef.current.y);
            if (p) addPointAt(p.x, p.z, p.y);
          }
        } else if (padDrawingRef.current) {
          padDrawingRef.current = false;
          const engine = engineRef.current;
          if (engine?.drawing) finishStroke();
        }
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [open, addPointAt, beginStrokeAt, finishStroke]);

  // The cursor starts in the middle of the screen when the drawer opens.
  useEffect(() => {
    if (!open) return;
    const c = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    cursorRef.current = c;
    setCursor(c);
  }, [open]);

  // --- the preview ribbon ---------------------------------------------------
  const toPath = useMemo(() => {
    return (points: Vec3[]): string => {
      if (!projectToScreen || points.length < 2) return '';
      let d = '';
      for (const p of points) {
        const s = projectToScreen(p);
        if (!s) continue;
        d += `${d ? 'L' : 'M'}${s.x.toFixed(1)} ${s.y.toFixed(1)}`;
      }
      return d;
    };
  }, [projectToScreen]);

  const finishedPath = useMemo(() => toPath(finished), [finished, toPath]);
  const livePath = useMemo(() => toPath(live), [live, toPath]);

  const clearAll = useCallback(() => {
    engineRef.current?.clear();
    setFinished([]);
    setLive([]);
    setHistory([]);
    setCut(null);
    setStatus('Path cleared.');
    onPreview?.(null);
    onClear?.();
  }, [onClear, onPreview]);

  const undo = useCallback(() => {
    setHistory((h) => {
      if (h.length === 0) return h;
      const next = h.slice(0, -1);
      const last = next[next.length - 1] ?? [];
      setFinished(last);
      onPreview?.(last.length >= 2 ? last : null);
      onComplete(last, null);
      return next;
    });
  }, [onComplete, onPreview]);

  const length = polylineLength(finished);
  const sampleCount = finished.length;

  return (
    <div className="pointer-events-none fixed inset-0 z-30">
      <svg
        className="pointer-events-none absolute inset-0 h-full w-full"
        aria-hidden="true"
        focusable="false"
      >
        {finishedPath && (
          <path
            d={finishedPath}
            fill="none"
            stroke={accentColor}
            strokeOpacity={0.35}
            strokeWidth={12}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {livePath && (
          <path
            d={livePath}
            fill="none"
            stroke={accentColor}
            strokeWidth={5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {kbdMode && (
          <g stroke={accentColor} strokeWidth={1.5} strokeLinecap="round">
            <line x1={cursor.x - 10} y1={cursor.y} x2={cursor.x + 10} y2={cursor.y} />
            <line x1={cursor.x} y1={cursor.y - 10} x2={cursor.x} y2={cursor.y + 10} />
            <circle cx={cursor.x} cy={cursor.y} r={4} fill="none" />
          </g>
        )}
      </svg>

      <div
        className={`${PANEL} pointer-events-auto absolute bottom-4 left-1/2 w-[min(94vw,640px)] -translate-x-1/2 px-4 py-3`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className={`flex items-center gap-1.5 text-sm font-bold ${INK}`}>
              <PenLine className="h-4 w-4" style={{ color: accentColor }} />
              {title}
            </h2>
            <p className={`text-[11px] leading-relaxed ${MUTED}`}>
              Hold the right mouse button and drag to draw. Shift and the left button does the same.
              Arrows move the cursor, hold space to draw from it.
            </p>
          </div>
          {onClose && (
            <button
              onClick={onClose}
              title="Close"
              className={`rounded-md px-2 py-1 text-xs font-medium ${MUTED} hover:bg-[#E6E4DF] dark:hover:bg-[#2A2F3D]`}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className={`font-mono-num text-[11px] ${INK}`}>{length.toFixed(1)} m</span>
          <span className={`font-mono-num text-[11px] ${MUTED}`}>{sampleCount} pts</span>
          <span className={`font-mono-num text-[11px] ${MUTED}`}>{spacing.toFixed(2)} m spacing</span>
          <span className={`font-mono-num text-[11px] ${MUTED}`}>
            {drawing ? 'drawing' : 'idle'}
          </span>
          {cut && (
            <span
              className="font-mono-num text-[11px] font-semibold"
              style={{ color: accentColor }}
            >
              cut: {cut.reason === 'water' ? 'reached the water' : 'crossed itself'}
            </span>
          )}
        </div>

        {status && <div className={`mt-1.5 text-[11px] font-medium ${MUTED}`}>{status}</div>}

        <div className="mt-2.5 flex gap-1.5">
          <button onClick={undo} disabled={history.length === 0} className={`${BTN} disabled:opacity-40`}>
            <Undo2 className="h-3.5 w-3.5" />
            Undo
          </button>
          <button onClick={clearAll} className={BTN}>
            <Eraser className="h-3.5 w-3.5" />
            Clear
          </button>
        </div>
      </div>
    </div>
  );
}
