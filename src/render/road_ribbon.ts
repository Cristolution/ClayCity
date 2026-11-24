import * as THREE from 'three';
import type { Vec3 } from '../core/types.ts';

export interface RoadRibbonGeometry {
  /** The tarmac surface. */
  asphalt: THREE.BufferGeometry;
  /** The raised kerb strips down each edge. */
  kerbs: THREE.BufferGeometry;
  /** The dashed centre line. */
  dashes: THREE.BufferGeometry;
}

const KERB_WIDTH = 0.75;
const KERB_HEIGHT = 0.09;
const DASH_LENGTH = 0.09;
const DASH_SPACING = 0.5;
/** One dash is drawn every N samples along the centre line. */
const DASH_PERIOD = 5;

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

/**
 * Builds the ribbon geometry for a road following a polyline.
 *
 * The road is drawn as a surface rather than as tiles because a racing
 * circuit is a smooth spline that does not follow the tile grid, and it can
 * run well outside the town's footprint.
 */
export function buildRoadRibbon(points: Vec3[], width: number): RoadRibbonGeometry {
  const asphalt = new RibbonBuilder();
  const kerbs = new RibbonBuilder();
  const dashes = new RibbonBuilder();

  if (points.length < 2) {
    return {
      asphalt: asphalt.build(),
      kerbs: kerbs.build(),
      dashes: dashes.build(),
    };
  }

  const half = width * 0.5;
  // The tarmac is lifted a hair off the ground so it does not z-fight with
  // the ground plane it is drawn over.
  const lift = 0.03;
  // The road is planar. Following the terrain sample by sample made it dip
  // below the ground wherever the terrain rose, punching a hole in the
  // surface; a flat circuit reads better anyway, the way a real track is
  // graded rather than draped.
  let roadY = 0;
  for (const p of points) roadY = Math.max(roadY, p.y);
  roadY += lift;

  // The tangent at each sample comes from its neighbours, so the ribbon
  // bends smoothly rather than creasing at every point.
  const tangents: { x: number; z: number }[] = [];
  for (let i = 0; i < points.length; i++) {
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const len = Math.hypot(tx, tz) || 1;
    tangents.push({ x: tx / len, z: tz / len });
  }

  type P = [number, number, number];
  const left: P[] = [];
  const right: P[] = [];

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const t = tangents[i];
    // Right of the direction of travel.
    const rx = t.z;
    const rz = -t.x;
    left.push([p.x - rx * half, roadY, p.z - rz * half]);
    right.push([p.x + rx * half, roadY, p.z + rz * half]);
  }

  for (let i = 0; i < points.length - 1; i++) {
    asphalt.addQuad(left[i], right[i], right[i + 1], left[i + 1]);

    // Kerbs run along both edges, raised a little above the tarmac. They sit
    // outside the road surface, framing it.
    const t = tangents[i];
    const rx = t.z;
    const rz = -t.x;
    const kerbY = KERB_HEIGHT;

    const lIn: P = [left[i][0], left[i][1] + kerbY, left[i][2]];
    const lOut: P = [
      left[i][0] - rx * KERB_WIDTH,
      left[i][1] + kerbY,
      left[i][2] - rz * KERB_WIDTH,
    ];
    const lIn2: P = [left[i + 1][0], left[i + 1][1] + kerbY, left[i + 1][2]];
    const lOut2: P = [
      left[i + 1][0] - rx * KERB_WIDTH,
      left[i + 1][1] + kerbY,
      left[i + 1][2] - rz * KERB_WIDTH,
    ];
    kerbs.addQuad(lIn, lOut, lOut2, lIn2);

    const rIn: P = [right[i][0], right[i][1] + kerbY, right[i][2]];
    const rOut: P = [
      right[i][0] + rx * KERB_WIDTH,
      right[i][1] + kerbY,
      right[i][2] + rz * KERB_WIDTH,
    ];
    const rIn2: P = [right[i + 1][0], right[i + 1][1] + kerbY, right[i + 1][2]];
    const rOut2: P = [
      right[i + 1][0] + rx * KERB_WIDTH,
      right[i + 1][1] + kerbY,
      right[i + 1][2] + rz * KERB_WIDTH,
    ];
    kerbs.addQuad(rIn, rOut, rOut2, rIn2);
  }

  // Dashed centre line, spaced along the length of the road.
  for (let i = 0; i < points.length - 1; i += DASH_PERIOD) {
    const p = points[i];
    const next = points[i + 1];
    const t = tangents[i];
    const rx = t.z;
    const rz = -t.x;
    const halfDash = DASH_LENGTH * 0.5;
    const halfGap = DASH_SPACING * 0.5;
    const dashY = 0.012;

    const a: P = [p.x - t.x * halfGap, roadY + dashY, p.z - t.z * halfGap];
    const b: P = [p.x + rx * halfDash, roadY + dashY, p.z + rz * halfDash];
    const c: P = [p.x + t.x * halfGap, roadY + dashY, p.z + t.z * halfGap];
    const d: P = [p.x - rx * halfDash, roadY + dashY, p.z - rz * halfDash];
    dashes.addQuad(a, b, c, d);

    const a2: P = [next.x - t.x * halfGap, roadY + dashY, next.z - t.z * halfGap];
    const b2: P = [next.x + rx * halfDash, roadY + dashY, next.z + rz * halfDash];
    const c2: P = [next.x + t.x * halfGap, roadY + dashY, next.z + t.z * halfGap];
    const d2: P = [next.x - rx * halfDash, roadY + dashY, next.z - rz * halfDash];
    dashes.addQuad(a2, b2, c2, d2);
  }

  return {
    asphalt: asphalt.build(),
    kerbs: kerbs.build(),
    dashes: dashes.build(),
  };
}
