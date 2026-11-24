// Deterministic seeded PRNG (Mulberry32). Math.random is forbidden in core/sim/gen.

export class SeededRNG {
  private state: number;

  constructor(seed: number | string) {
    this.state = typeof seed === 'string' ? SeededRNG.hashString(seed) : (seed >>> 0) || 1;
  }

  static hashString(str: string): number {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0 || 1;
  }

  /** Returns float in [0, 1) */
  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** Inclusive integer in [min, max] */
  int(min: number, max: number): number {
    return Math.floor(this.range(min, max + 1));
  }

  chance(prob: number): boolean {
    return this.next() < prob;
  }

  pick<T>(arr: readonly T[]): T {
    if (arr.length === 0) {
      throw new Error('SeededRNG.pick called on empty array');
    }
    return arr[Math.floor(this.next() * arr.length)];
  }

  weightedPick<T>(items: readonly T[], weightFn: (item: T) => number): T {
    let total = 0;
    for (const item of items) {
      total += Math.max(0, weightFn(item));
    }
    if (total <= 0) return items[0];
    let r = this.next() * total;
    for (const item of items) {
      r -= Math.max(0, weightFn(item));
      if (r <= 0) return item;
    }
    return items[items.length - 1];
  }

  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  derive(salt: number | string): SeededRNG {
    const s = typeof salt === 'string' ? SeededRNG.hashString(salt) : salt >>> 0;
    return new SeededRNG((this.state ^ Math.imul(s, 2654435761)) >>> 0 || 1);
  }
}
