import { SeededRNG } from '../core/rng.ts';

/**
 * MarkovJunior-style grid rewrite-rule engine written from scratch.
 * Operates on an integer 2D grid. Wildcard (-1) matches any cell value.
 */
export interface MarkovRule {
  name?: string;
  pattern: number[][]; // rows (z) x cols (x), -1 = wildcard
  replacement: number[][]; // same dimensions, -1 = keep original
  allowRotations?: boolean;
  probability?: number;
}

export interface MarkovStage {
  mode: 'one' | 'all' | 'prl';
  steps: number;
  rules: MarkovRule[];
}

export class MarkovGrid {
  readonly width: number;
  readonly depth: number;
  readonly data: Int32Array;

  constructor(width: number, depth: number, fill = 0) {
    this.width = width;
    this.depth = depth;
    this.data = new Int32Array(width * depth);
    if (fill !== 0) this.data.fill(fill);
  }

  get(x: number, z: number): number {
    if (x < 0 || x >= this.width || z < 0 || z >= this.depth) return -999;
    return this.data[z * this.width + x];
  }

  set(x: number, z: number, val: number): void {
    if (x < 0 || x >= this.width || z < 0 || z >= this.depth) return;
    this.data[z * this.width + x] = val;
  }
}

interface OrientedRule {
  pat: number[][];
  rep: number[][];
  h: number;
  w: number;
  prob: number;
}

function rotateMatrix90(mat: number[][]): number[][] {
  const h = mat.length;
  const w = mat[0].length;
  const out: number[][] = Array.from({ length: w }, () => Array(h).fill(-1));
  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      out[x][h - 1 - z] = mat[z][x];
    }
  }
  return out;
}

function expandRule(rule: MarkovRule): OrientedRule[] {
  const list: OrientedRule[] = [];
  let p = rule.pattern;
  let r = rule.replacement;
  const count = rule.allowRotations ? 4 : 1;
  const prob = rule.probability ?? 1;
  for (let i = 0; i < count; i++) {
    list.push({ pat: p, rep: r, h: p.length, w: p[0].length, prob });
    p = rotateMatrix90(p);
    r = rotateMatrix90(r);
  }
  return list;
}

function matchesAt(grid: MarkovGrid, ox: number, oz: number, rule: OrientedRule): boolean {
  if (ox + rule.w > grid.width || oz + rule.h > grid.depth) return false;
  for (let dz = 0; dz < rule.h; dz++) {
    for (let dx = 0; dx < rule.w; dx++) {
      const target = rule.pat[dz][dx];
      if (target === -1) continue;
      if (grid.get(ox + dx, oz + dz) !== target) return false;
    }
  }
  return true;
}

function applyAt(grid: MarkovGrid, ox: number, oz: number, rule: OrientedRule): void {
  for (let dz = 0; dz < rule.h; dz++) {
    for (let dx = 0; dx < rule.w; dx++) {
      const val = rule.rep[dz][dx];
      if (val === -1) continue;
      grid.set(ox + dx, oz + dz, val);
    }
  }
}

export function runMarkovStages(
  grid: MarkovGrid,
  stages: MarkovStage[],
  rng: SeededRNG,
  protectedMask?: Uint8Array,
): void {
  const isProtected = (ox: number, oz: number, w: number, h: number): boolean => {
    if (!protectedMask) return false;
    for (let dz = 0; dz < h; dz++) {
      for (let dx = 0; dx < w; dx++) {
        if (protectedMask[(oz + dz) * grid.width + (ox + dx)] === 1) return true;
      }
    }
    return false;
  };

  for (const stage of stages) {
    const oriented = stage.rules.flatMap(expandRule);
    for (let step = 0; step < stage.steps; step++) {
      const matches: { x: number; z: number; rule: OrientedRule }[] = [];
      for (const rule of oriented) {
        for (let z = 0; z <= grid.depth - rule.h; z++) {
          for (let x = 0; x <= grid.width - rule.w; x++) {
            if (!isProtected(x, z, rule.w, rule.h) && matchesAt(grid, x, z, rule)) {
              matches.push({ x, z, rule });
            }
          }
        }
      }

      if (matches.length === 0) break;

      if (stage.mode === 'one') {
        const chosen = rng.pick(matches);
        if (rng.chance(chosen.rule.prob)) {
          applyAt(grid, chosen.x, chosen.z, chosen.rule);
        }
      } else if (stage.mode === 'all') {
        rng.shuffle(matches);
        let appliedAny = false;
        for (const m of matches) {
          if (rng.chance(m.rule.prob) && matchesAt(grid, m.x, m.z, m.rule)) {
            applyAt(grid, m.x, m.z, m.rule);
            appliedAny = true;
          }
        }
        if (!appliedAny) break;
      } else {
        // 'prl': parallel snapshot match
        for (const m of matches) {
          if (rng.chance(m.rule.prob)) {
            applyAt(grid, m.x, m.z, m.rule);
          }
        }
      }
    }
  }
}
