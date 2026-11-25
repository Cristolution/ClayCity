import * as THREE from 'three';
import type { Vec3 } from '../core/types.ts';

export interface RoadRibbonOptions {
  /**
   * The ground height under a point, so the road sits on the terrain instead
   * of floating above it or sinking into it.
   */
  groundY?: (x: number, z: number) => number;
  /** Segments per chunk. The road is split so the frustum can cull it. */
  chunkSize?: number;
}

export interface RoadRibbonChunk {
  /** The tarmac surface. */
  asphalt: THREE.BufferGeometry;
  /** The kerbs down both edges, with their vertical risers. */
  kerbs: THREE.BufferGeometry;
  /** The dashed centre line. */
  dashes: THREE.BufferGeometry;
}

const KERB_WIDTH = 0.75;
const KERB_HEIGHT = 0.09;
/** A dash is long along the track and narrow across it. */
const DASH_LENGTH = 0.5;
const DASH_WIDTH = 0.12;
/** One dash every N samples along the centre line. */
const DASH_PERIOD = 5;
/** How far the tarmac sits above the ground it is laid on. */
const SURFACE_LIFT = 0.02;

class RibbonBuilder {
  private positions: number[] = [];
  private normals: number[] = [];
  private indices: number[] = [];

  addQuad(
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
  ): void {
    const base = this.positions.length / 3;
    for (const v of [a, b, c, d]) {
      this.positions.push(v[0], v[1], v[2]);
      this.normals.push(0, 1, 0);
    }
    this.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setIndex(this.indices);
    geo.computeVertexNormals();
    return geo;
  }
}

type P = [number, number, number];

/**
 * Builds the ribbon geometry for a road following a closed polyline.
 *
 * The road is a smooth spline that does not follow the tile grid and runs
 * well outside the town's footprint, so it is drawn as a surface rather than
 * stamped into the world as road tiles.
 *
 * Three things this gets right that a naive ribbon does not:
 * - the loop **closes**: the last sample is joined back to the first, so
 *   there is no hole in the tarmac at the start/finish line;
 * - the height follows the **terrain**, section by section, so the road
 *   neither floats above the ground nor sinks into the town's clay;
 * - the ribbon is **split into chunks**, so the frustum can cull the part of
 *   the circuit that is behind you instead of submitting the whole lap.
 */
export function buildRoadRibbon(
  points: Vec3[],
  width: number,
  options: RoadRibbonOptions = {},
): RoadRibbonChunk[] {
  const chunkSize = Math.max(4, options.chunkSize ?? 24);
  const n = points.length;
  if (n < 3) return [];

  const half = width * 0.5;

  // The tangent at each sample comes from its neighbours, and it **wraps** at
  // the seam so the ribbon's frame matches the spline the kart drives on.
  const tangents: { x: number; z: number }[] = [];
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const next = points[(i + 1) % n];
    const tx = next.x - prev.x;
    const tz = next.z - prev.z;
    const len = Math.hypot(tx, tz) || 1;
    tangents.push({ x: tx / len, z: tz / len });
  }

  // The height of the road at each sample, taken from the ground it is laid
  // on rather than from the highest point of the whole circuit.
  const heights: number[] = [];
  for (const p of points) {
    const ground = options.groundY ? options.groundY(p.x, p.z) : p.y;
    heights.push(ground + SURFACE_LIFT);
  }

  const left: P[] = [];
  const right: P[] = [];
  for (let i = 0; i < n; i++) {
    const p = points[i];
    const t = tangents[i];
    const rx = t.z;
    const rz = -t.x;
    const y = heights[i];
    left.push([p.x - rx * half, y, p.z - rz * half]);
    right.push([p.x + rx * half, y, p.z + rz * half]);
  }

  const chunks: RoadRibbonChunk[] = [];

  for (let start = 0; start < n; start += chunkSize) {
    const end = Math.min(start + chunkSize, n);
    const asphalt = new RibbonBuilder();
    const kerbs = new RibbonBuilder();
    const dashes = new RibbonBuilder();

    for (let i = start; i < end; i++) {
      const j = (i + 1) % n;
      const t = tangents[i];
      const rx = t.z;
      const rz = -t.x;

      // --- Tarmac -----------------------------------------------------------
      asphalt.addQuad(left[i], right[i], right[j], left[j]);

      // --- Kerbs ------------------------------------------------------------
      // Each kerb is a strip beside the road with a vertical riser on its
      // outer face, so it reads as a raised kerb rather than a floating sheet.
      const lInner: P = [left[i][0], left[i][1] + KERB_HEIGHT, left[i][2]];
      const lOuter: P = [
        left[i][0] - rx * KERB_WIDTH,
        left[i][1] + KERB_HEIGHT,
        left[i][2] - rz * KERB_WIDTH,
      ];
      const lInner2: P = [left[j][0], left[j][1] + KERB_HEIGHT, left[j][2]];
      const lOuter2: P = [
        left[j][0] - rx * KERB_WIDTH,
        left[j][1] + KERB_HEIGHT,
        left[j][2] - rz * KERB_WIDTH,
      ];
      const lFoot: P = [left[i][0] - rx * KERB_WIDTH, left[i][1], left[i][2] - rz * KERB_WIDTH];
      const lFoot2: P = [
        left[j][0] - rx * KERB_WIDTH,
        left[j][1],
        left[j][2] - rz * KERB_WIDTH,
      ];
      const lTop: P = [left[i][0] - rx * KERB_WIDTH, left[i][1] + KERB_HEIGHT, left[i][2] - rz * KERB_WIDTH];
      const lTop2: P = [
        left[j][0] - rx * KERB_WIDTH,
        left[j][1] + KERB_HEIGHT,
        left[j][2] - rz * KERB_WIDTH,
      ];
      // Wound so the face points up and outwards.
      kerbs.addQuad(lInner, lInner2, lOuter2, lOuter);
      kerbs.addQuad(lOuter, lTop, lTop2, lFoot2);

      const rInner: P = [right[i][0], right[i][1] + KERB_HEIGHT, right[i][2]];
      const rOuter: P = [
        right[i][0] + rx * KERB_WIDTH,
        right[i][1] + KERB_HEIGHT,
        right[i][2] + rz * KERB_WIDTH,
      ];
      const rInner2: P = [right[j][0], right[j][1] + KERB_HEIGHT, right[j][2]];
      const rOuter2: P = [
        right[j][0] + rx * KERB_WIDTH,
        right[j][1] + KERB_HEIGHT,
        right[j][2] + rz * KERB_WIDTH,
      ];
      const rFoot: P = [
        right[i][0] + rx * KERB_WIDTH,
        right[i][1],
        right[i][2] + rz * KERB_WIDTH,
      ];
      const rFoot2: P = [
        right[j][0] + rx * KERB_WIDTH,
        right[j][1],
        right[j][2] + rz * KERB_WIDTH,
      ];
      const rTop: P = [
        right[i][0] + rx * KERB_WIDTH,
        right[i][1] + KERB_HEIGHT,
        right[i][2] + rz * KERB_WIDTH,
      ];
      const rTop2: P = [
        right[j][0] + rx * KERB_WIDTH,
        right[j][1] + KERB_HEIGHT,
        right[j][2] + rz * KERB_WIDTH,
      ];
      kerbs.addQuad(rInner, rOuter, rOuter2, rInner2);
      kerbs.addQuad(rFoot2, rTop2, rTop, rFoot);

      // --- Centre dashes ----------------------------------------------------
      // One dash every DASH_PERIOD segments, running along the track for
      // DASH_LENGTH metres and DASH_WIDTH wide across it.
      if (i % DASH_PERIOD === 0) {
        const dashY = heights[i] + 0.025;
        const halfLen = DASH_LENGTH * 0.5;
        const halfWide = DASH_WIDTH * 0.5;
        const here = points[i];
        const along: P = [here.x, dashY, here.z];
        const along2: P = [
          here.x + t.x * DASH_LENGTH,
          dashY,
          here.z + t.z * DASH_LENGTH,
        ];
        dashes.addQuad(
          [along[0] - t.x * halfLen, along[1], along[2] - t.z * halfLen],
          [along[0] + rx * halfWide, along[1], along[2] + rz * halfWide],
          [along2[0] + rx * halfWide, along2[1], along2[2] + rz * halfWide],
          [along2[0] - t.x * halfLen, along2[1], along2[2] - t.z * halfLen],
        );
      }
    }

    chunks.push({
      asphalt: asphalt.build(),
      kerbs: kerbs.build(),
      dashes: dashes.build(),
    });
  }

  return chunks;
}
