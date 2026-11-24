import { SeededRNG } from '../core/rng.ts';

export interface WfcTileSpec {
  id: string;
  weight: number;
  // Socket tags on +X, -X, +Z, -Z
  px: string;
  nx: string;
  pz: string;
  nz: string;
}

export interface WfcOptions {
  width: number;
  depth: number;
  tiles: WfcTileSpec[];
  rng: SeededRNG;
  fixedCells?: Map<number, string>; // index = z * width + x
  maxBacktracks?: number;
}

export interface WfcResult {
  cells: string[];
  backtracks: number;
  usedFallback: boolean;
}

/**
 * Deterministic socket-based Wave Function Collapse with minimum-entropy selection,
 * constraint propagation, snapshot backtracking, and deterministic fallback.
 */
export function runWfc2D(opts: WfcOptions): WfcResult {
  const { width, depth, tiles, rng, fixedCells } = opts;
  const maxBacktracks = opts.maxBacktracks ?? 40;
  const total = width * depth;
  const tileCount = tiles.length;
  const idToIdx = new Map<string, number>();
  tiles.forEach((t, i) => idToIdx.set(t.id, i));

  // Precompute compatibility bitmasks (or boolean matrices for arbitrary tile counts)
  // compat[dir][tileA][tileB] => can tileB sit at dir neighbor of tileA?
  // dir: 0=+X, 1=-X, 2=+Z, 3=-Z
  const compat: boolean[][][] = [0, 1, 2, 3].map(() =>
    Array.from({ length: tileCount }, () => Array(tileCount).fill(false)),
  );

  for (let a = 0; a < tileCount; a++) {
    for (let b = 0; b < tileCount; b++) {
      compat[0][a][b] = socketsCompatible(tiles[a].px, tiles[b].nx);
      compat[1][a][b] = socketsCompatible(tiles[a].nx, tiles[b].px);
      compat[2][a][b] = socketsCompatible(tiles[a].pz, tiles[b].nz);
      compat[3][a][b] = socketsCompatible(tiles[a].nz, tiles[b].pz);
    }
  }

  // Domain per cell: array of booleans
  let domains: boolean[][] = Array.from({ length: total }, () => Array(tileCount).fill(true));

  if (fixedCells) {
    for (const [idx, tileId] of fixedCells.entries()) {
      const ti = idToIdx.get(tileId);
      if (ti !== undefined && idx >= 0 && idx < total) {
        domains[idx].fill(false);
        domains[idx][ti] = true;
      }
    }
  }

  const cloneDomains = (src: boolean[][]): boolean[][] => src.map((d) => d.slice());

  const propagate = (dom: boolean[][], startQueue: number[]): boolean => {
    const queue = [...startQueue];
    const dirs = [
      { dx: 1, dz: 0, dir: 0 },
      { dx: -1, dz: 0, dir: 1 },
      { dx: 0, dz: 1, dir: 2 },
      { dx: 0, dz: -1, dir: 3 },
    ];

    while (queue.length > 0) {
      const idx = queue.pop()!;
      const x = idx % width;
      const z = Math.floor(idx / width);
      const cellDom = dom[idx];

      for (const { dx, dz, dir } of dirs) {
        const nx = x + dx;
        const nz = z + dz;
        if (nx < 0 || nx >= width || nz < 0 || nz >= depth) continue;
        const nIdx = nz * width + nx;
        const nDom = dom[nIdx];
        let changed = false;
        let remaining = 0;

        for (let b = 0; b < tileCount; b++) {
          if (!nDom[b]) continue;
          let supported = false;
          for (let a = 0; a < tileCount; a++) {
            if (cellDom[a] && compat[dir][a][b]) {
              supported = true;
              break;
            }
          }
          if (!supported) {
            nDom[b] = false;
            changed = true;
          } else {
            remaining++;
          }
        }

        if (remaining === 0) return false; // Contradiction
        if (changed) queue.push(nIdx);
      }
    }
    return true;
  };

  // Initial propagation from fixed cells
  const initialSeeds = fixedCells ? Array.from(fixedCells.keys()) : [];
  if (initialSeeds.length > 0 && !propagate(domains, initialSeeds)) {
    // Relax fixed conflicts gracefully
    domains = Array.from({ length: total }, () => Array(tileCount).fill(true));
  }

  interface Snapshot {
    domains: boolean[][];
    cellIdx: number;
    triedChoice: number;
  }

  const history: Snapshot[] = [];
  let backtracks = 0;
  let usedFallback = false;

  for (let step = 0; step < total * 4; step++) {
    // Find uncollapsed cell with minimum entropy (>1 options)
    let bestIdx = -1;
    let bestCount = Infinity;
    let tieCount = 0;

    for (let i = 0; i < total; i++) {
      let c = 0;
      for (let t = 0; t < tileCount; t++) {
        if (domains[i][t]) c++;
      }
      if (c === 0) {
        bestIdx = -2; // contradiction
        break;
      }
      if (c > 1) {
        if (c < bestCount) {
          bestCount = c;
          bestIdx = i;
          tieCount = 1;
        } else if (c === bestCount) {
          tieCount++;
          if (rng.next() < 1 / tieCount) bestIdx = i;
        }
      }
    }

    if (bestIdx === -1) {
      // All cells collapsed!
      break;
    }

    if (bestIdx === -2 || bestCount === 0) {
      // Backtrack
      if (history.length > 0 && backtracks < maxBacktracks) {
        const snap = history.pop()!;
        domains = snap.domains;
        domains[snap.cellIdx][snap.triedChoice] = false;
        backtracks++;
        if (!propagate(domains, [snap.cellIdx])) {
          continue;
        }
        continue;
      } else {
        usedFallback = true;
        break;
      }
    }

    // Choose weighted tile from domain[bestIdx]
    const candidates: number[] = [];
    for (let t = 0; t < tileCount; t++) {
      if (domains[bestIdx][t]) candidates.push(t);
    }
    const chosen = rng.weightedPick(candidates, (ti) => tiles[ti].weight);

    if (candidates.length > 1 && history.length < maxBacktracks) {
      history.push({
        domains: cloneDomains(domains),
        cellIdx: bestIdx,
        triedChoice: chosen,
      });
    }

    domains[bestIdx].fill(false);
    domains[bestIdx][chosen] = true;

    if (!propagate(domains, [bestIdx])) {
      if (history.length > 0 && backtracks < maxBacktracks) {
        const snap = history.pop()!;
        domains = snap.domains;
        domains[snap.cellIdx][snap.triedChoice] = false;
        backtracks++;
        propagate(domains, [snap.cellIdx]);
      } else {
        usedFallback = true;
        break;
      }
    }
  }

  const cells: string[] = Array(total);
  for (let i = 0; i < total; i++) {
    let picked = 0;
    const valid: number[] = [];
    for (let t = 0; t < tileCount; t++) {
      if (domains[i][t]) valid.push(t);
    }
    if (valid.length > 0) {
      picked = valid.length === 1 ? valid[0] : rng.weightedPick(valid, (ti) => tiles[ti].weight);
    }
    cells[i] = tiles[picked].id;
  }

  return { cells, backtracks, usedFallback };
}

function socketsCompatible(a: string, b: string): boolean {
  if (a === b) return true;
  if (a === 'any' || b === 'any') return true;
  if ((a === 'open' && b === 'street') || (a === 'street' && b === 'open')) return true;
  if ((a === 'wall' && b === 'facade') || (a === 'facade' && b === 'wall')) return true;
  if ((a === 'facade' && b === 'open') || (a === 'open' && b === 'facade')) return true;
  if ((a === 'arch' && b === 'open') || (a === 'open' && b === 'arch')) return true;
  if ((a === 'arch' && b === 'wall') || (a === 'wall' && b === 'arch')) return true;
  return false;
}
