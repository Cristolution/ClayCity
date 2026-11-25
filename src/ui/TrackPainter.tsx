import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eraser, PenLine, X } from 'lucide-react';
import { drawPath, type PathDrawOptions } from '../gen/path_draw.ts';
import type { Vec3 } from '../core/types.ts';

interface TrackPainterProps {
  /** The world area being drawn, in metres. */
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
  /** The path already drawn, if any, so it can be edited. */
  value: Vec3[] | null;
  /** Paths already in the place, drawn faintly for context. */
  referencePaths?: { x: number; y: number }[][];
  accentColor?: string;
  title: string;
  hint: string;
  onChange(path: Vec3[] | null): void;
  onClose(): void;
}

const ACCENT = '#19B3A6';
const INK = '#222526';
const MUTED = '#686661';

/**
 * A top-down view of a place where the player draws a path.
 *
 * The drawing is a plan view rather than a view inside the 3D world: the
 * place is a plan on a grid, and the drawn line is a plan too. That keeps the
 * mapping exact and makes the stroke readable at any zoom.
 */
export function TrackPainter({
  bounds,
  value,
  referencePaths,
  accentColor = ACCENT,
  title,
  hint,
  onChange,
  onClose,
}: TrackPainterProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [live, setLive] = useState<Vec3[] | null>(null);

  // Escape closes a modal, as it does everywhere else in the interface.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const width = Math.max(1, bounds.maxX - bounds.minX);
  const depth = Math.max(1, bounds.maxZ - bounds.minZ);
  // A square plan view, so a circle drawn on it is a circle in the world.
  const span = Math.max(width, depth);
  const originX = bounds.minX - (span - width) / 2;
  const originZ = bounds.minZ - (span - depth) / 2;

  const options = useMemo<PathDrawOptions>(
    () => ({ spacing: 0.5, smoothingSamples: 5 }),
    [],
  );

  const projectToGround = useCallback(
    (clientX: number, clientY: number): { x: number; z: number } | null => {
      const svg = svgRef.current;
      if (!svg) return null;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const u = (clientX - rect.left) / rect.width;
      const v = (clientY - rect.top) / rect.height;
      if (u < 0 || u > 1 || v < 0 || v > 1) return null;
      return { x: originX + u * span, z: originZ + v * span };
    },
    [originX, originZ, span],
  );

  const projectToScreen = useCallback(
    (point: { x: number; z: number }): { x: number; y: number } | null => {
      const svg = svgRef.current;
      if (!svg) return null;
      const rect = svg.getBoundingClientRect();
      return {
        x: ((point.x - originX) / span) * rect.width,
        y: ((point.z - originZ) / span) * rect.height,
      };
    },
    [originX, originZ, span],
  );

  const toPath = useCallback(
    (points: Vec3[] | null): string => {
      if (!points || points.length === 0) return '';
      const screen = points
        .map((p) => projectToScreen({ x: p.x, z: p.z }))
        .filter((p): p is { x: number; y: number } => p !== null);
      if (screen.length === 0) return '';
      return screen.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    },
    [projectToScreen],
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      const ground = projectToGround(e.clientX, e.clientY);
      if (!ground) return;
      const raw = [{ x: ground.x, z: ground.z }];
      const result = drawPath(raw, options);
      setLive(result.points);
      onPreviewRef.current = raw;
    },
    [options, projectToGround],
  );

  // The raw stroke is kept outside React state so the pointer handler can
  // append to it without re-rendering on every move.
  const rawRef = useRef<{ x: number; z: number }[]>([]);
  const onPreviewRef = useRef<{ x: number; z: number }[]>([]);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const ground = projectToGround(e.clientX, e.clientY);
      if (!ground) return;
      const raw = onPreviewRef.current;
      const last = raw[raw.length - 1];
      if (last && Math.hypot(ground.x - last.x, ground.z - last.z) < 0.2) return;
      raw.push({ x: ground.x, z: ground.z });
      const result = drawPath(raw, options);
      setLive(result.points);
    },
    [options, projectToGround],
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      const raw = onPreviewRef.current;
      onPreviewRef.current = [];
      setLive(null);
      if (raw.length < 2) return;
      const result = drawPath(raw, options);
      onChange(result.points.length >= 2 ? result.points : null);
    },
    [options, onChange],
  );

  const shown = live ?? value;

  return (
    <div
      className="fixed inset-0 z-40 flex items-start justify-center bg-[#14171d]/45 p-4 backdrop-blur-[2px] md:p-6"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="pointer-events-auto flex max-h-[92vh] w-full max-w-[720px] flex-col overflow-hidden rounded-[12px] border border-[#222526]/12 bg-[#F8F7F4] dark:border-[#EAE8E3]/12 dark:bg-[#1F232D]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-[#222526]/10 px-5 py-3 dark:border-[#EAE8E3]/12">
          <div>
            <h3 className="text-sm font-bold text-[#222526] dark:text-[#EAE8E3]">{title}</h3>
            <p className="mt-0.5 text-[11px] text-[#686661] dark:text-[#A1A6B3]">{hint}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                onChange(null);
                setLive(null);
                onPreviewRef.current = [];
              }}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-[#686661] hover:bg-[#E6E4DF] dark:hover:bg-[#2A2F3D]"
            >
              <Eraser className="h-3.5 w-3.5" />
              Clear
            </button>
            <button
              onClick={onClose}
              className="rounded-md p-1 text-[#686661] hover:bg-[#E6E4DF] dark:hover:bg-[#2A2F3D]"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="p-5">
          <svg
            ref={svgRef}
            viewBox="0 0 1000 1000"
            aria-label="Circuit painter"
            className="aspect-square w-full cursor-crosshair touch-none select-none rounded-[10px] border border-[#222526]/12 bg-[#EDEBE5] dark:border-[#EAE8E3]/12 dark:bg-[#141820]"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
          >
            {/* A metre grid, so the plan reads as a plan */}
            {Array.from({ length: Math.floor(span) + 1 }, (_, i) => (
              <g key={i} stroke="#222526" strokeOpacity={0.07} strokeWidth={1}>
                <line
                  x1={((i - (originX - bounds.minX)) / span) * 1000}
                  y1={0}
                  x2={((i - (originX - bounds.minX)) / span) * 1000}
                  y2={1000}
                />
                <line
                  x1={0}
                  y1={((i - (originZ - bounds.minZ)) / span) * 1000}
                  x2={1000}
                  y2={((i - (originZ - bounds.minZ)) / span) * 1000}
                />
              </g>
            ))}

            {/* The place's own streets, for context */}
            {referencePaths?.map((path, i) => (
              <polyline
                key={i}
                points={path
                  .map((p) => {
                    const s = projectToScreen({ x: p.x, z: p.y });
                    return s ? `${s.x.toFixed(1)},${s.y.toFixed(1)}` : '';
                  })
                  .join(' ')}
                fill="none"
                stroke="#9A968C"
                strokeWidth={7}
                strokeLinejoin="round"
              />
            ))}
            {/* The drawn path */}
            <path d={toPath(shown)} fill="none" stroke={accentColor} strokeWidth={10} strokeLinecap="round" strokeLinejoin="round" />
            {shown?.map((p, i) => {
              const s = projectToScreen({ x: p.x, z: p.z });
              if (!s) return null;
              return <circle key={i} cx={s.x} cy={s.y} r={4} fill={accentColor} />;
            })}
          </svg>

          <p className="mt-3 flex items-center gap-1.5 text-[11px] text-[#686661] dark:text-[#A1A6B3]">
            <PenLine className="h-3.5 w-3.5" />
            Drag on the plan to draw. The stroke is smoothed, and it is cut where it crosses
            itself.
          </p>
        </div>
      </div>
    </div>
  );
}
