import type { DataRegistry } from '../core/data_registry.ts';
import { SeededRNG } from '../core/rng.ts';
import { tileKey } from '../core/serialization.ts';
import type {
  GeneratorPreset,
  PlaceDefinition,
  TilePlacement,
  Vec3,
  WorldTileGrid,
} from '../core/types.ts';
import { buildConstraints, type ConstraintGrid } from './constraints.ts';
import {
  LAYOUT_N,
  decorHash,
  makeStructuralRng,
  normalizePlaceParams,
  parseLayout,
  peakToCell,
  zoneFromChar,
  type PlaceParams,
  type Zone,
} from './place_params.ts';
import { validateWorldConnectivity } from './validator.ts';

export interface GeneratedWorldResult {
  grid: WorldTileGrid;
  crates: Vec3[];
  actualSeed: number;
  attempts: number;
}

// ---------------------------------------------------------------------------
// Zones painted on the 16x16 map-maker layout
// ---------------------------------------------------------------------------

const ZONE_AUTO = 0;
const ZONE_PLAZA = 1;
const ZONE_STREET = 2;
const ZONE_LOW = 3;
const ZONE_TALL = 4;
const ZONE_GARDEN = 5;
const ZONE_EMPTY = 6;

const ZONE_CODE: Record<Zone, number> = {
  auto: ZONE_AUTO,
  plaza: ZONE_PLAZA,
  street: ZONE_STREET,
  low: ZONE_LOW,
  tall: ZONE_TALL,
  garden: ZONE_GARDEN,
  empty: ZONE_EMPTY,
};

/** Zones that never receive a building, whatever the density says. */
const ZONE_NO_BUILD = new Set<number>([ZONE_PLAZA, ZONE_STREET, ZONE_GARDEN, ZONE_EMPTY]);

// ---------------------------------------------------------------------------
// Facade directions
//
// The tile mesh convention is "rotY = 0 faces +Z". Rotating by 90 degrees per
// step gives south(+Z)=0, east(+X)=1, north(-Z)=2, west(-X)=3.
// ---------------------------------------------------------------------------

const FACE_SOUTH = 0;
const FACE_EAST = 1;
const FACE_NORTH = 2;
const FACE_WEST = 3;

const FACE_DX = [0, 1, 0, -1];
const FACE_DZ = [1, 0, -1, 0];

// ---------------------------------------------------------------------------
// Decoration salts
//
// Every salt separates an independent decision made at the same position.
// They are mixed into the position hash, so the decisions stay order
// independent: adding a structural draw never moves a window.
// ---------------------------------------------------------------------------

const SALT_BASE = 0x51ed2701;
const SALT_ARCH = 0x2f19a3b7;
const SALT_DOOR = 0x7a3b11d5;
const SALT_WINDOW = 0x13c5f00d;
const SALT_RAILING = 0x6d21c4e9;
const SALT_TINT = 0x4ab73391;
const SALT_PARITY = 0x08f3aa55;
const SALT_CRATE = 0x9c5e6b17;
const SALT_PLANT = 0x2b91d3e7;
const SALT_LANTERN = 0x77c0d21f;
const SALT_WALL = 0x1d4b8f03;
const SALT_DOME = 0x3ab5c1d7;

/**
 * The reference generator raises a plot by one or two floors and lets the
 * "towers" knob add two or three more. This divisor scales that rise with
 * the map-maker's height knob, so a taller city is one knob away.
 */
const REFERENCE_RISE_SCALE = 5;

interface GenCtx {
  grid: WorldTileGrid;
  place: PlaceDefinition;
  preset: GeneratorPreset;
  params: PlaceParams;
  /** World seed; the decoration channel derives every salt from it. */
  seed: number;
  /** The structural channel: an ordered stream that defines the world's shape. */
  rng: SeededRNG;
  c: ConstraintGrid;
  crates: Vec3[];
  /** Absolute top Y of the structure standing on each column (0 = none). */
  tops: Int16Array;
  /** 1 when a building plot already owns the cell. */
  claimed: Uint8Array;
  /** Painted layout zone code per cell. */
  layout: Uint8Array;
  /** Chance that an open cell away from the buildings gets a shrub. */
  plantScatter: number;
}

interface Plot {
  x: number;
  z: number;
  w: number;
  d: number;
  /** Ground level of the plot (the terrain top under it). */
  baseY: number;
  /** Number of floors; the roof sits at baseY + floors. */
  floors: number;
  /** 0 = light clay body, 1 = the second, marginally darker clay body. */
  tint: number;
  /** Per-building bit that decides which floors carry windows. */
  parity: number;
  /** Canonical (unmirrored) origin used for decoration hashes. */
  hx: number;
  hz: number;
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/**
 * Generates a world for a place.
 *
 * `params` is the map-maker's `PlaceParams` (or anything that
 * `normalizePlaceParams` accepts). When it is omitted the generator falls
 * back to the parameters carried by the preset/place JSON, and finally to a
 * baseline derived from the generator preset itself.
 */
export function generatePlaceWorld(
  place: PlaceDefinition,
  preset: GeneratorPreset,
  registry: DataRegistry,
  seed: number,
  params?: unknown,
): GeneratedWorldResult {
  const resolved = resolveParams(place, preset, params);
  const effectivePlace = scalePlace(place, resolved.params.size);
  const maxAttempts = 6;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const attemptSeed = seed + attempt * 7919;
    const result = buildSingleWorld(effectivePlace, preset, resolved.params, attemptSeed);
    const validation = validateWorldConnectivity(result.grid, registry, effectivePlace.zones);
    if (validation.valid || attempt === maxAttempts - 1) {
      if (!validation.valid) {
        carveFallbackPaths(result.grid, effectivePlace);
      }
      return {
        grid: result.grid,
        crates: result.crates,
        actualSeed: attemptSeed,
        attempts: attempt + 1,
      };
    }
  }
  const fallback = buildSingleWorld(effectivePlace, preset, resolved.params, seed);
  return { grid: fallback.grid, crates: fallback.crates, actualSeed: seed, attempts: 1 };
}

/**
 * Where the map-maker knobs come from, in priority order:
 *
 *  1. the `params` argument (what the map-maker UI hands over),
 *  2. `placeParams` on the place JSON,
 *  3. `placeParams` on the generator preset JSON,
 *  4. a baseline derived from the generator preset.
 *
 * Steps 2 and 3 travel through the JSON so a place (or a whole algorithm)
 * can ship with a curated parameter set without the UI having to be
 * involved.
 */
function resolveParams(
  place: PlaceDefinition,
  preset: GeneratorPreset,
  raw: unknown,
): { params: PlaceParams } {
  const base = presetBaseline(place, preset);
  if (raw !== undefined && raw !== null) {
    return { params: normalizePlaceParams(raw) };
  }
  const placeParams = (place as PlaceDefinition & { placeParams?: unknown }).placeParams;
  if (placeParams !== undefined && placeParams !== null) {
    return { params: normalizePlaceParams(mergeParams(base, placeParams)) };
  }
  const presetParams = (preset as GeneratorPreset & { placeParams?: unknown }).placeParams;
  if (presetParams !== undefined && presetParams !== null) {
    return { params: normalizePlaceParams(mergeParams(base, presetParams)) };
  }
  return { params: normalizePlaceParams(base) };
}

/** Layers a JSON parameter block over the preset baseline. */
function mergeParams(base: Record<string, unknown>, over: unknown): Record<string, unknown> {
  if (!over || typeof over !== 'object') return base;
  const src = over as Record<string, unknown>;
  const out = { ...base };
  for (const key of Object.keys(src)) {
    const value = src[key];
    if (value === undefined || value === null) continue;
    out[key] = value;
  }
  return out;
}

/** The parameter set a place gets when nobody painted one: the preset's own numbers. */
function presetBaseline(place: PlaceDefinition, preset: GeneratorPreset): Record<string, unknown> {
  return {
    size: place.gridWidth || preset.gridWidth,
    steepness: 0.5,
    density: preset.buildingDensity,
    height: preset.maxHeight,
    towers: 0.15,
    alleys: 3,
    ladders: 6,
    windows: 0.42,
    arches: 1,
    domes: 1,
    railings: 1,
    scaffolds: 1,
    stairs: 1,
    doors: 1,
    plants: 1,
    lanterns: 1,
    time: 0,
    layout: '',
    peak: { x: -1, y: -1 },
  };
}

/**
 * Resizes a place to the map-maker's "city size" knob.
 *
 * The authored zones and paths are scaled with the grid so that a bigger
 * city keeps the same relative layout instead of pushing the spawns into a
 * corner.
 */
function scalePlace(place: PlaceDefinition, size: number): PlaceDefinition {
  const w = place.gridWidth || size;
  const d = place.gridDepth || size;
  if (size === w) return place;
  const fx = size / Math.max(1, w);
  const fz = size / Math.max(1, d);
  return {
    ...place,
    gridWidth: size,
    gridDepth: size,
    zones: place.zones.map((z) => ({
      ...z,
      x: z.x * fx,
      z: z.z * fz,
      radius: z.radius * ((fx + fz) / 2),
    })),
    paths: place.paths.map((p) => p.map((pt) => ({ x: pt.x * fx, y: pt.y * fz }))),
  };
}

function buildSingleWorld(
  place: PlaceDefinition,
  preset: GeneratorPreset,
  params: PlaceParams,
  seed: number,
): { grid: WorldTileGrid; crates: Vec3[] } {
  const width = place.gridWidth || preset.gridWidth;
  const depth = place.gridDepth || preset.gridDepth;
  const layout = buildLayoutMap(params.layout, width, depth);
  const constraints = prepareConstraints(place, params, layout, width, depth);

  const grid: WorldTileGrid = {
    width,
    depth,
    maxHeight: Math.max(preset.maxHeight, params.height + 4),
    originX: 0,
    originZ: 0,
    openWorld: Boolean(place.openWorld),
    tiles: new Map(),
  };

  const ctx: GenCtx = {
    grid,
    place,
    preset,
    params,
    seed,
    rng: makeStructuralRng(seed),
    c: constraints,
    crates: [],
    tops: new Int16Array(width * depth),
    claimed: new Uint8Array(width * depth),
    layout,
    plantScatter: 0.05,
  };

  if (preset.algorithm === 'flat') {
    applyOverrides(grid, place.overrides);
    return { grid, crates: ctx.crates };
  }

  if (place.heightProfile !== 'flat') {
    fillTerraceBase(grid, constraints);
  }

  if (preset.id === 'RoadFirstCity') {
    buildRoadFirstCity(ctx);
  } else if (preset.id === 'MarketTerraces') {
    buildMarketTerraces(ctx);
  } else if (preset.id === 'GeneralsValley') {
    buildGeneralsValley(ctx);
  } else if (preset.id === 'LaneMap') {
    buildLaneMap(ctx);
  } else if (preset.id === 'OpenSurvivalField') {
    buildOpenSurvivalField(ctx);
  } else if (preset.id === 'ArenaSymmetric') {
    buildArenaSymmetric(ctx);
  } else {
    buildCity(ctx);
  }

  buildSummitPlatform(ctx);
  carveZoneClearings(grid, place, constraints);
  applyOverrides(grid, place.overrides);

  return { grid, crates: ctx.crates };
}

// ---------------------------------------------------------------------------
// Layout, terrain
// ---------------------------------------------------------------------------

/** Expands the painted 16x16 layout onto the world grid. */
function buildLayoutMap(layout: string, width: number, depth: number): Uint8Array {
  const map = new Uint8Array(width * depth);
  const flat = parseLayout(layout);
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const lx = Math.min(LAYOUT_N - 1, Math.floor((x * LAYOUT_N) / width));
      const ly = Math.min(LAYOUT_N - 1, Math.floor((z * LAYOUT_N) / depth));
      map[z * width + x] = ZONE_CODE[zoneFromChar(flat.charAt(ly * LAYOUT_N + lx))];
    }
  }
  return map;
}

/**
 * Builds the terrain and applies the painted zones to it:
 * PLAZA flattens to the lowest point of its region, EMPTY drops to ground
 * level, and a painted peak raises a hill around it.
 */
function prepareConstraints(
  place: PlaceDefinition,
  params: PlaceParams,
  layout: Uint8Array,
  width: number,
  depth: number,
): ConstraintGrid {
  const c = buildConstraints(width, depth, place.heightProfile, place.zones, place.paths);

  // PLAZA: flatten the region to its lowest point.
  for (let ly = 0; ly < LAYOUT_N; ly++) {
    for (let lx = 0; lx < LAYOUT_N; lx++) {
      const rect = layoutRect(lx, ly, width, depth);
      let min = Number.POSITIVE_INFINITY;
      let allPlaza = true;
      for (let z = rect.z0; z < rect.z1; z++) {
        for (let x = rect.x0; x < rect.x1; x++) {
          const i = z * width + x;
          if (layout[i] !== ZONE_PLAZA) {
            allPlaza = false;
            continue;
          }
          min = Math.min(min, c.baseHeight[i]);
        }
      }
      if (!allPlaza || !Number.isFinite(min)) continue;
      for (let z = rect.z0; z < rect.z1; z++) {
        for (let x = rect.x0; x < rect.x1; x++) {
          c.baseHeight[z * width + x] = min;
        }
      }
      // A plaza that sits below its surroundings would wall itself in, so the
      // ring around it is pulled down to a single step.
      smoothPlazaRim(c, layout, rect, min, width, depth);
    }
  }

  // EMPTY: drop the region to ground level.
  for (let i = 0; i < layout.length; i++) {
    if (layout[i] === ZONE_EMPTY) c.baseHeight[i] = 0;
  }

  applyPeakBump(c, params, place, width, depth);

  return c;
}

function layoutRect(
  lx: number,
  ly: number,
  width: number,
  depth: number,
): { x0: number; x1: number; z0: number; z1: number } {
  const x0 = Math.floor((lx * width) / LAYOUT_N);
  const x1 = Math.max(x0 + 1, Math.floor(((lx + 1) * width) / LAYOUT_N));
  const z0 = Math.floor((ly * depth) / LAYOUT_N);
  const z1 = Math.max(z0 + 1, Math.floor(((ly + 1) * depth) / LAYOUT_N));
  return { x0, x1, z0, z1 };
}

/** Pulls the ring around a plaza down so the plaza is never a pit. */
function smoothPlazaRim(
  c: ConstraintGrid,
  layout: Uint8Array,
  rect: { x0: number; x1: number; z0: number; z1: number },
  plazaHeight: number,
  width: number,
  depth: number,
): void {
  for (let z = rect.z0 - 1; z <= rect.z1; z++) {
    for (let x = rect.x0 - 1; x <= rect.x1; x++) {
      if (x < 0 || x >= width || z < 0 || z >= depth) continue;
      const inside = x >= rect.x0 && x < rect.x1 && z >= rect.z0 && z < rect.z1;
      if (inside) continue;
      const i = z * width + x;
      if (layout[i] === ZONE_EMPTY) continue;
      const h = c.baseHeight[i];
      if (h - plazaHeight > 1) c.baseHeight[i] = plazaHeight + 1;
      else if (plazaHeight - h > 1) c.baseHeight[i] = plazaHeight - 1;
    }
  }
}

/**
 * Raises a hill around the painted peak. The height changes by at most one
 * metre per cell, so the slope stays walkable.
 */
function applyPeakBump(
  c: ConstraintGrid,
  params: PlaceParams,
  place: PlaceDefinition,
  width: number,
  depth: number,
): void {
  if (place.heightProfile === 'flat') return;
  const peak = peakToCell(params.peak);
  if (!peak) return;
  const px = ((peak.x + 0.5) / LAYOUT_N) * width;
  const pz = ((peak.y + 0.5) / LAYOUT_N) * depth;
  const radius = Math.max(4, 0.35 * Math.min(width, depth));
  const amp = 1 + Math.round(params.steepness * 3);
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const dist = Math.hypot(x - px, z - pz);
      const f = Math.max(0, 1 - dist / radius);
      const bump = Math.floor(amp * f * f);
      if (bump > 0) c.baseHeight[z * width + x] += bump;
    }
  }
}

function fillTerraceBase(grid: WorldTileGrid, c: ConstraintGrid): void {
  for (let z = 0; z < c.depth; z++) {
    for (let x = 0; x < c.width; x++) {
      const h = c.baseHeight[z * c.width + x];
      for (let y = 0; y < h; y++) {
        grid.tiles.set(tileKey(x, y, z), {
          x,
          y,
          z,
          tileId: y === h - 1 ? 'ground' : 'block',
          rotY: 0,
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// The city generator (CityGrowth and the default algorithm)
// ---------------------------------------------------------------------------

/**
 * Grows a clay city out of 1-3 x 1-3 plots.
 *
 * Structure follows the reference rules: a plot is a rectangle at one
 * uniform height, the rise comes from the map-maker's height knob, and a
 * small plot that wins the tower roll grows two or three floors higher.
 */
function buildCity(ctx: GenCtx): void {
  const { grid, params } = ctx;
  const { width, depth } = grid;
  const blocked = new Uint8Array(width * depth);
  for (let i = 0; i < blocked.length; i++) {
    if (ctx.c.protectedWalkable[i] === 1) blocked[i] = 1;
  }

  carveAlleys(ctx, blocked);

  const attempts = Math.max(4, Math.round(width * depth * params.density * 0.45));
  const plots: Plot[] = [];
  for (let i = 0; i < attempts; i++) {
    const w = ctx.rng.int(1, 3);
    const d = ctx.rng.int(1, 3);
    const x = ctx.rng.int(1, Math.max(1, width - w - 1));
    const z = ctx.rng.int(1, Math.max(1, depth - d - 1));
    const plot = planPlot(ctx, x, z, w, d, blocked);
    if (!plot) continue;
    plots.push(plot);
    claimPlot(ctx, plot, blocked);
  }

  commitPlots(ctx, plots);
}

/**
 * Turns a candidate rectangle into a plot, or rejects it.
 *
 * A plot is rejected when it crosses a protected corridor, a painted no-build
 * zone, a terrain step it cannot bridge, or when its top exceeds the height
 * cap that its zone allows.
 */
function planPlot(
  ctx: GenCtx,
  x: number,
  z: number,
  w: number,
  d: number,
  blocked: Uint8Array,
): Plot | null {
  const { grid, params } = ctx;
  const zone = ctx.layout[z * grid.width + x];
  if (ZONE_NO_BUILD.has(zone)) return null;

  let baseY = 0;
  let minH = Number.POSITIVE_INFINITY;
  for (let dz = 0; dz < d; dz++) {
    for (let dx = 0; dx < w; dx++) {
      const i = (z + dz) * grid.width + (x + dx);
      if (i < 0 || i >= blocked.length) return null;
      if (blocked[i] === 1) return null;
      if (ZONE_NO_BUILD.has(ctx.layout[i])) return null;
      const h = ctx.c.baseHeight[i];
      baseY = Math.max(baseY, h);
      minH = Math.min(minH, h);
    }
  }
  // A plot may not span a terrain step it cannot bridge.
  if (baseY - minH > 1) return null;

  let cap = params.height;
  if (zone === ZONE_LOW) cap = Math.min(cap, 2);
  else if (zone === ZONE_TALL) cap += 6;

  const rise = ctx.rng.int(1, 2);
  let floors = Math.round((rise * cap) / REFERENCE_RISE_SCALE);
  floors = Math.max(1, Math.min(cap, floors));

  // A tall zone always offers a tower, a low zone never does, and anywhere
  // else the towers knob decides. A plot whose top would break the cap is
  // rejected rather than shortened.
  const towerChance = zone === ZONE_TALL ? 0.6 : zone === ZONE_LOW ? 0 : params.towers;
  if (w * d <= 4 && ctx.rng.chance(towerChance)) {
    floors += ctx.rng.int(2, 3);
    if (floors > cap) return null;
  }

  return { x, z, w, d, baseY, floors, tint: 0, parity: 0, hx: x, hz: z };
}

function claimPlot(ctx: GenCtx, plot: Plot, blocked: Uint8Array): void {
  const { width } = ctx.grid;
  for (let dz = 0; dz < plot.d; dz++) {
    for (let dx = 0; dx < plot.w; dx++) {
      const i = (plot.z + dz) * width + (plot.x + dx);
      blocked[i] = 1;
      ctx.claimed[i] = 1;
    }
  }
}

/**
 * Places every plot: bodies first (tallest first, so that a short building
 * still shows its facade against a tall neighbour), then the roof trim.
 */
function commitPlots(ctx: GenCtx, plots: Plot[]): void {
  const ordered = [...plots].sort((a, b) => b.floors - a.floors);
  for (const plot of ordered) {
    plot.tint = decor(ctx, plot.hx, 0, plot.hz, SALT_TINT) < 0.3 ? 1 : 0;
    plot.parity = decor(ctx, plot.hx, 1, plot.hz, SALT_PARITY) < 0.5 ? 0 : 1;
    placeBuilding(ctx, plot);
  }
  for (const plot of ordered) {
    addRoofTrim(ctx, plot);
    attachAccess(ctx, plot);
  }
  for (const plot of ordered) {
    addDome(ctx, plot);
  }
  for (const plot of ordered) {
    scatterRoofCrate(ctx, plot);
  }
  scatterGroundCrates(ctx);
  scatterPlants(ctx);
  scatterLanterns(ctx, ordered);
  addExtraLadders(ctx, ordered);
  addScaffolds(ctx, ordered);
}

// ---------------------------------------------------------------------------
// Buildings
// ---------------------------------------------------------------------------

/**
 * Builds one building.
 *
 * The facade rule comes from the reference: doors and arches only sit at the
 * base level of an exposed face, windows only on alternating floors, and a
 * per-building parity bit decides which floors those are.
 */
function placeBuilding(ctx: GenCtx, plot: Plot): void {
  const { grid } = ctx;
  const bodyTile = plot.tint === 1 ? 'ground' : 'block';

  for (let dz = 0; dz < plot.d; dz++) {
    for (let dx = 0; dx < plot.w; dx++) {
      const cx = plot.x + dx;
      const cz = plot.z + dz;
      const perimeter = dx === 0 || dz === 0 || dx === plot.w - 1 || dz === plot.d - 1;
      for (let s = 0; s < plot.floors; s++) {
        const y = plot.baseY + s;
        const hx = plot.hx + dx;
        const hz = plot.hz + dz;
        // The base course reads as a plinth: the second, marginally darker clay.
        let tileId = s === 0 && perimeter ? 'ground' : bodyTile;
        let rotY = 0;

        const faces = exposedFaces(ctx, cx, cz, y, plot);
        if (faces.length > 0) {
          if (s === 0) {
            const h = decor(ctx, hx, y, hz, SALT_BASE);
            const archChance = 0.14 * ctx.params.arches;
            const doorChance = 0.12 * ctx.params.doors;
            if (h < archChance) {
              tileId = 'arch';
              rotY = pickFace(ctx, hx, y, hz, faces, SALT_ARCH);
            } else if (h < archChance + doorChance) {
              tileId = 'door_block';
              rotY = pickFace(ctx, hx, y, hz, faces, SALT_DOOR);
            }
          } else if ((y + plot.parity) % 2 === 1) {
            if (decor(ctx, hx, y, hz, SALT_WINDOW) < ctx.params.windows) {
              tileId = 'window_block';
              rotY = pickFace(ctx, hx, y, hz, faces, SALT_WINDOW);
            }
          }
        }

        grid.tiles.set(tileKey(cx, y, cz), { x: cx, y, z: cz, tileId, rotY });
      }
    }
  }

  const top = plot.baseY + plot.floors;
  for (let dz = 0; dz < plot.d; dz++) {
    for (let dx = 0; dx < plot.w; dx++) {
      ctx.tops[(plot.z + dz) * grid.width + (plot.x + dx)] = top;
    }
  }
}

/** The faces of a cell that are not covered by a taller neighbour. */
function exposedFaces(
  ctx: GenCtx,
  cx: number,
  cz: number,
  y: number,
  plot: Plot,
): number[] {
  const out: number[] = [];
  for (let f = 0; f < 4; f++) {
    const nx = cx + FACE_DX[f];
    const nz = cz + FACE_DZ[f];
    if (nx >= plot.x && nx < plot.x + plot.w && nz >= plot.z && nz < plot.z + plot.d) continue;
    if (nx < 0 || nx >= ctx.grid.width || nz < 0 || nz >= ctx.grid.depth) {
      out.push(f);
      continue;
    }
    const i = nz * ctx.grid.width + nx;
    const nTop = Math.max(ctx.c.baseHeight[i], ctx.tops[i]);
    if (nTop <= y) out.push(f);
  }
  return out;
}

function pickFace(
  ctx: GenCtx,
  hx: number,
  y: number,
  hz: number,
  faces: number[],
  salt: number,
): number {
  const h = decor(ctx, hx, y, hz, salt);
  return faces[Math.min(faces.length - 1, Math.floor(h * faces.length))];
}

/**
 * The roof edge: a cornice band of roof slabs, or a wire railing where the
 * roof drops away sharply.
 */
function addRoofTrim(ctx: GenCtx, plot: Plot): void {
  const topY = plot.baseY + plot.floors;
  for (let dz = 0; dz < plot.d; dz++) {
    for (let dx = 0; dx < plot.w; dx++) {
      const cx = plot.x + dx;
      const cz = plot.z + dz;
      const outs = outwardFaces(plot, dx, dz);
      if (outs.length === 0) continue;
      let bestFace = outs[0];
      let bestDrop = -Infinity;
      for (const f of outs) {
        const drop = dropBeyond(ctx, cx, cz, f, topY);
        if (drop > bestDrop) {
          bestDrop = drop;
          bestFace = f;
        }
      }
      const key = tileKey(cx, topY, cz);
      if (ctx.grid.tiles.has(key)) continue;
      const railingChance = 0.45 * ctx.params.railings;
      if (bestDrop >= 2 && decor(ctx, plot.hx + dx, topY, plot.hz + dz, SALT_RAILING) < railingChance) {
        ctx.grid.tiles.set(key, { x: cx, y: topY, z: cz, tileId: 'railing', rotY: (bestFace + 2) % 4 });
      } else {
        ctx.grid.tiles.set(key, { x: cx, y: topY, z: cz, tileId: 'roof_slab', rotY: 0 });
      }
    }
  }
}

/**
 * A stepped dome cap on a roof. The engine has no dome mesh, so the cap is
 * two stacked roof slabs: a raised terrace with a smaller crown on top.
 */
function addDome(ctx: GenCtx, plot: Plot): void {
  if (ctx.params.domes <= 0) return;
  if (decor(ctx, plot.hx, 5, plot.hz, SALT_DOME) > 0.18 * ctx.params.domes) return;
  const topY = plot.baseY + plot.floors;
  const cx = plot.x + Math.floor((plot.w - 1) / 2);
  const cz = plot.z + Math.floor((plot.d - 1) / 2);
  const baseKey = tileKey(cx, topY, cz);
  if (ctx.grid.tiles.has(baseKey)) {
    // A one-cell roof already carries its cornice, so the crown sits above it.
    const crownKey = tileKey(cx, topY + 1, cz);
    if (!ctx.grid.tiles.has(crownKey)) {
      ctx.grid.tiles.set(crownKey, { x: cx, y: topY + 1, z: cz, tileId: 'roof_slab', rotY: 0 });
    }
    return;
  }
  ctx.grid.tiles.set(baseKey, { x: cx, y: topY, z: cz, tileId: 'roof_slab', rotY: 0 });
  ctx.grid.tiles.set(tileKey(cx, topY + 1, cz), {
    x: cx,
    y: topY + 1,
    z: cz,
    tileId: 'roof_slab',
    rotY: 0,
  });
}

function outwardFaces(plot: Plot, dx: number, dz: number): number[] {  const out: number[] = [];
  if (dx === 0) out.push(FACE_WEST);
  if (dx === plot.w - 1) out.push(FACE_EAST);
  if (dz === 0) out.push(FACE_NORTH);
  if (dz === plot.d - 1) out.push(FACE_SOUTH);
  return out;
}

/** How far the ground falls away from a cell in one direction. */
function dropBeyond(ctx: GenCtx, cx: number, cz: number, face: number, topY: number): number {
  const nx = cx + FACE_DX[face];
  const nz = cz + FACE_DZ[face];
  if (nx < 0 || nx >= ctx.grid.width || nz < 0 || nz >= ctx.grid.depth) return 99;
  const i = nz * ctx.grid.width + nx;
  const nTop = Math.max(ctx.c.baseHeight[i], ctx.tops[i]);
  return topY - nTop;
}

/**
 * Attaches a stair or a ladder so the roof can be reached.
 *
 * Stairs only reach a few floors; anything taller gets a ladder. Both are
 * structural, so they come from the ordered stream.
 */
function attachAccess(ctx: GenCtx, plot: Plot): void {
  const candidates: { x: number; z: number; face: number }[] = [];
  for (let dz = 0; dz < plot.d; dz++) {
    for (let dx = 0; dx < plot.w; dx++) {
      const cx = plot.x + dx;
      const cz = plot.z + dz;
      for (const f of outwardFaces(plot, dx, dz)) {
        const nx = cx + FACE_DX[f];
        const nz = cz + FACE_DZ[f];
        if (nx < 0 || nx >= ctx.grid.width || nz < 0 || nz >= ctx.grid.depth) continue;
        const i = nz * ctx.grid.width + nx;
        if (ctx.claimed[i] === 1) continue;
        if (ctx.c.protectedWalkable[i] === 1) continue;
        if (Math.abs(ctx.c.baseHeight[i] - plot.baseY) > 1) continue;
        candidates.push({ x: nx, z: nz, face: f });
      }
    }
  }
  if (candidates.length === 0) return;
  const pick = candidates[ctx.rng.int(0, candidates.length - 1)];
  const useStairs = plot.floors <= 3 && ctx.rng.chance(0.55 * ctx.params.stairs);
  for (let s = 0; s < plot.floors; s++) {
    const y = plot.baseY + s;
    const key = tileKey(pick.x, y, pick.z);
    if (ctx.grid.tiles.has(key)) continue;
    ctx.grid.tiles.set(key, {
      x: pick.x,
      y,
      z: pick.z,
      tileId: useStairs ? 'stairs' : 'ladder',
      rotY: pick.face,
    });
  }
}

/** The map-maker's "extra ladders" knob: decorative ladders past the useful ones. */
function addExtraLadders(ctx: GenCtx, plots: Plot[]): void {
  const wanted = Math.max(0, Math.round(ctx.params.ladders));
  if (wanted === 0 || plots.length === 0) return;
  const step = Math.max(1, Math.floor(plots.length / wanted));
  let placed = 0;
  for (let i = 0; i < plots.length && placed < wanted; i += step) {
    const plot = plots[i];
    const cand = freeWallCell(ctx, plot);
    if (!cand) continue;
    for (let s = 0; s < plot.floors; s++) {
      const y = plot.baseY + s;
      const key = tileKey(cand.x, y, cand.z);
      if (ctx.grid.tiles.has(key)) continue;
      ctx.grid.tiles.set(key, { x: cand.x, y, z: cand.z, tileId: 'ladder', rotY: cand.face });
    }
    placed++;
  }
}

/** A scaffold is a ladder plus a plank that hangs off the wall at the top. */
function addScaffolds(ctx: GenCtx, plots: Plot[]): void {
  if (ctx.params.scaffolds <= 0) return;
  for (const plot of plots) {
    if (decor(ctx, plot.hx, 2, plot.hz, SALT_PLANT) > 0.25 * ctx.params.scaffolds) continue;
    const cand = freeWallCell(ctx, plot);
    if (!cand) continue;
    for (let s = 0; s < plot.floors; s++) {
      const y = plot.baseY + s;
      const key = tileKey(cand.x, y, cand.z);
      if (ctx.grid.tiles.has(key)) continue;
      ctx.grid.tiles.set(key, { x: cand.x, y, z: cand.z, tileId: 'ladder', rotY: cand.face });
    }
    const plankY = plot.baseY + plot.floors;
    const plankKey = tileKey(cand.x, plankY, cand.z);
    if (!ctx.grid.tiles.has(plankKey)) {
      ctx.grid.tiles.set(plankKey, {
        x: cand.x,
        y: plankY,
        z: cand.z,
        tileId: 'roof_slab',
        rotY: 0,
      });
    }
  }
}

function freeWallCell(
  ctx: GenCtx,
  plot: Plot,
): { x: number; z: number; face: number } | null {
  const candidates: { x: number; z: number; face: number }[] = [];
  for (let dz = 0; dz < plot.d; dz++) {
    for (let dx = 0; dx < plot.w; dx++) {
      const cx = plot.x + dx;
      const cz = plot.z + dz;
      for (const f of outwardFaces(plot, dx, dz)) {
        const nx = cx + FACE_DX[f];
        const nz = cz + FACE_DZ[f];
        if (nx < 0 || nx >= ctx.grid.width || nz < 0 || nz >= ctx.grid.depth) continue;
        const i = nz * ctx.grid.width + nx;
        if (ctx.claimed[i] === 1) continue;
        if (ctx.c.protectedWalkable[i] === 1) continue;
        candidates.push({ x: nx, z: nz, face: f });
      }
    }
  }
  if (candidates.length === 0) return null;
  return candidates[ctx.rng.int(0, candidates.length - 1)];
}

// ---------------------------------------------------------------------------
// Decoration
// ---------------------------------------------------------------------------

/** A crate on the roof of a building. */
function scatterRoofCrate(ctx: GenCtx, plot: Plot): void {
  if (decor(ctx, plot.hx, 3, plot.hz, SALT_CRATE) > ctx.preset.crateDensity) return;
  const cx = plot.x + ctx.rng.int(0, plot.w - 1);
  const cz = plot.z + ctx.rng.int(0, plot.d - 1);
  const y = plot.baseY + plot.floors;
  if (ctx.grid.tiles.has(tileKey(cx, y, cz))) return;
  ctx.crates.push({ x: cx + 0.5, y, z: cz + 0.5 });
}

/** Crates on open ground, where a survival run can actually pick them up. */
function scatterGroundCrates(ctx: GenCtx): void {
  const { width, depth } = ctx.grid;
  const target = Math.round(width * depth * 0.004 * ctx.preset.crateDensity * 6);
  for (let i = 0; i < target; i++) {
    const x = ctx.rng.int(1, width - 2);
    const z = ctx.rng.int(1, depth - 2);
    const idx = z * width + x;
    if (ctx.claimed[idx] === 1) continue;
    if (ctx.c.protectedWalkable[idx] === 1) continue;
    if (ctx.tops[idx] > 0) continue;
    if (decor(ctx, x, 0, z, SALT_CRATE) > 0.5) continue;
    const y = ctx.c.baseHeight[idx];
    if (ctx.grid.tiles.has(tileKey(x, y, z))) continue;
    ctx.crates.push({ x: x + 0.5, y, z: z + 0.5 });
  }
}

/** Scrub and planters: the "plants" knob. */
function scatterPlants(ctx: GenCtx): void {
  const { width, depth } = ctx.grid;
  for (let z = 1; z < depth - 1; z++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = z * width + x;
      const zone = ctx.layout[idx];
      if (ctx.claimed[idx] === 1 || ctx.tops[idx] > 0) continue;
      if (ctx.c.protectedWalkable[idx] === 1) continue;
      const y = ctx.c.baseHeight[idx];
      if (ctx.grid.tiles.has(tileKey(x, y, z))) continue;
      // Painted gardens and plazas get a thicket; open ground only a sprig.
      const rate = zone === ZONE_GARDEN || zone === ZONE_PLAZA ? 0.3 : ctx.plantScatter;
      if (decor(ctx, x, 0, z, SALT_PLANT) > rate * ctx.params.plants) continue;
      ctx.grid.tiles.set(tileKey(x, y, z), { x, y, z, tileId: 'obstacle', rotY: 0 });
    }
  }
}

/** Street lanterns: a post with a glowing head. */
function scatterLanterns(ctx: GenCtx, plots: Plot[]): void {
  if (ctx.params.lanterns <= 0) return;
  for (const plot of plots) {
    if (decor(ctx, plot.hx, 4, plot.hz, SALT_LANTERN) > 0.22 * ctx.params.lanterns) continue;
    const cand = freeWallCell(ctx, plot);
    if (!cand) continue;
    const y = ctx.c.baseHeight[cand.z * ctx.grid.width + cand.x];
    const postKey = tileKey(cand.x, y, cand.z);
    if (ctx.grid.tiles.has(postKey)) continue;
    ctx.grid.tiles.set(postKey, { x: cand.x, y, z: cand.z, tileId: 'block', rotY: 0 });
    const headKey = tileKey(cand.x, y + 1, cand.z);
    if (!ctx.grid.tiles.has(headKey)) {
      ctx.grid.tiles.set(headKey, { x: cand.x, y: y + 1, z: cand.z, tileId: 'window_block', rotY: 0 });
    }
  }
}

/**
 * Carves the map-maker's alleys: corridors through the city that no building
 * may occupy.
 */
function carveAlleys(ctx: GenCtx, blocked: Uint8Array): void {
  const count = Math.max(0, Math.round(ctx.params.alleys));
  const { width, depth } = ctx.grid;
  for (let i = 0; i < count; i++) {
    const horizontal = ctx.rng.chance(0.5);
    const wide = ctx.rng.chance(0.35) ? 1 : 0;
    if (horizontal) {
      const z = ctx.rng.int(2, depth - 3);
      for (let x = 1; x < width - 1; x++) {
        for (let dz = 0; dz <= wide; dz++) blocked[(z + dz) * width + x] = 1;
      }
    } else {
      const x = ctx.rng.int(2, width - 3);
      for (let z = 1; z < depth - 1; z++) {
        for (let dx = 0; dx <= wide; dx++) blocked[z * width + (x + dx)] = 1;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Road-first city (Harbour Loop, Old Town Ring, Cliff Road)
// ---------------------------------------------------------------------------

function buildRoadFirstCity(ctx: GenCtx): void {
  const { grid, params } = ctx;
  const { width, depth } = grid;
  const wideRoad = new Uint8Array(width * depth);

  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      if (ctx.c.roadMask[z * width + x] !== 1) continue;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const nz = z + dz;
          if (nx < 0 || nx >= width || nz < 0 || nz >= depth) continue;
          wideRoad[nz * width + nx] = 1;
        }
      }
    }
  }

  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      if (wideRoad[z * width + x] !== 1) continue;
      const y = ctx.c.baseHeight[z * width + x];
      ctx.grid.tiles.set(tileKey(x, y, z), { x, y, z, tileId: 'road_cross', rotY: 0 });
    }
  }

  const blocked = new Uint8Array(width * depth);
  for (let i = 0; i < blocked.length; i++) {
    if (ctx.c.protectedWalkable[i] === 1) blocked[i] = 1;
    if (wideRoad[i] === 1) blocked[i] = 1;
  }
  carveAlleys(ctx, blocked);

  const plots: Plot[] = [];
  const attempts = Math.max(4, Math.round(width * depth * params.density * 0.4));
  for (let i = 0; i < attempts; i++) {
    const w = ctx.rng.int(1, 3);
    const d = ctx.rng.int(1, 3);
    const x = ctx.rng.int(1, Math.max(1, width - w - 1));
    const z = ctx.rng.int(1, Math.max(1, depth - d - 1));
    const plot = planPlot(ctx, x, z, w, d, blocked);
    if (!plot) continue;
    plots.push(plot);
    claimPlot(ctx, plot, blocked);
  }

  commitPlots(ctx, plots);
}

// ---------------------------------------------------------------------------
// Market terraces (Market Steps, Market Run)
// ---------------------------------------------------------------------------

function buildMarketTerraces(ctx: GenCtx): void {
  const { grid, params } = ctx;
  const { width, depth } = grid;

  // Perimeter colonnade: an arch at the base of every border cell, a window
  // course above it.
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const isBorder = x === 0 || x === width - 1 || z === 0;
      if (!isBorder) continue;
      const baseY = ctx.c.baseHeight[z * width + x];
      const archRot = z === 0 ? 0 : x === 0 ? 1 : 3;
      ctx.grid.tiles.set(tileKey(x, baseY, z), { x, y: baseY, z, tileId: 'arch', rotY: archRot });
      const upper = baseY + 1;
      const hasWindow = (x + z + upper) % 2 === 1 && decor(ctx, x, upper, z, SALT_WINDOW) < params.windows;
      ctx.grid.tiles.set(tileKey(x, upper, z), {
        x,
        y: upper,
        z,
        tileId: hasWindow ? 'window_block' : 'block',
        rotY: archRot,
      });
    }
  }

  // Three north-south avenues with continuous stairs up every terrace jump.
  const leftAx = Math.max(3, Math.round(width * 0.19));
  const midAx = Math.round(width * 0.5);
  const rightAx = Math.min(width - 4, Math.round(width * 0.78));
  const streetCols = [leftAx, leftAx + 1, midAx - 1, midAx, rightAx, rightAx + 1];
  for (let z = 2; z < depth - 1; z++) {
    for (const x of streetCols) {
      if (x <= 0 || x >= width - 1) continue;
      const hCurr = ctx.c.baseHeight[z * width + x];
      const hNext = ctx.c.baseHeight[(z - 1) * width + x];
      if (hNext <= hCurr) continue;
      const steps = hNext - hCurr;
      for (let s = 0; s < steps; s++) {
        const sz = z + (steps - 1 - s);
        const sy = hCurr + s;
        if (sz >= depth - 1) continue;
        ctx.grid.tiles.set(tileKey(x, sy, sz), { x, y: sy, z: sz, tileId: 'stairs', rotY: 0 });
      }
    }
  }

  // Market houses and stalls between the avenues.
  const blocked = new Uint8Array(width * depth);
  for (let i = 0; i < blocked.length; i++) {
    if (ctx.c.protectedWalkable[i] === 1) blocked[i] = 1;
  }
  for (const x of streetCols) {
    for (let z = 0; z < depth; z++) blocked[z * width + x] = 1;
  }
  for (let z = 0; z < depth; z++) {
    blocked[z * width] = 1;
    blocked[z * width + (width - 1)] = 1;
  }
  for (let x = 0; x < width; x++) blocked[x] = 1;
  for (const x of streetCols) {
    for (let z = 0; z < depth; z++) blocked[z * width + x] = 1;
  }

  const plots: Plot[] = [];
  const attempts = Math.max(4, Math.round(width * depth * params.density * 0.42));
  for (let i = 0; i < attempts; i++) {
    const w = ctx.rng.int(1, 3);
    const d = ctx.rng.int(1, 3);
    const x = ctx.rng.int(1, Math.max(1, width - w - 1));
    const z = ctx.rng.int(1, Math.max(1, depth - d - 1));
    const plot = planPlot(ctx, x, z, w, d, blocked);
    if (!plot) continue;
    plots.push(plot);
    claimPlot(ctx, plot, blocked);
  }

  commitPlots(ctx, plots);
}

// ---------------------------------------------------------------------------
// Generals valley (RTS, tank battles, gladiator)
// ---------------------------------------------------------------------------

function buildGeneralsValley(ctx: GenCtx): void {
  const { grid, params } = ctx;
  const { width, depth } = grid;
  // Armour needs clear ground, so the valley stays free of street planting.
  ctx.plantScatter = 0;

  // Broad armour highways along the authored paths. The tarmac is three cells
  // wide; the reserved apron around it keeps the columns clear so tanks can
  // pull off the road without clipping a wall.
  const highway = new Uint8Array(width * depth);
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      if (ctx.c.roadMask[z * width + x] !== 1) continue;
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx;
          const nz = z + dz;
          if (nx < 1 || nx >= width - 1 || nz < 1 || nz >= depth - 1) continue;
          if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1) {
            ctx.grid.tiles.set(tileKey(nx, 0, nz), { x: nx, y: 0, z: nz, tileId: 'road_cross', rotY: 0 });
          } else if (Math.abs(dx) + Math.abs(dz) <= 2) {
            highway[nz * width + nx] = 1;
          }
        }
      }
    }
  }

  const blocked = new Uint8Array(width * depth);
  for (let i = 0; i < blocked.length; i++) {
    if (ctx.c.protectedWalkable[i] === 1) blocked[i] = 1;
    if (highway[i] === 1) blocked[i] = 1;
  }

  // Spaced outposts. On a map whose two bases mirror each other the cover is
  // mirrored too, so both sides of the fight are equal.
  const symmetry = detectSymmetry(ctx.place);
  const attempts = Math.max(32, Math.round(width * depth * params.density * 2.2));
  const plots: Plot[] = [];
  const centers: { x: number; z: number }[] = [];
  const half = Math.floor(depth / 2);
  for (let i = 0; i < attempts; i++) {
    const w = ctx.rng.int(2, 3);
    const d = ctx.rng.int(2, 3);
    // The compounds live in the central band; the border stays clear so the
    // supply crates the mode drops near the map edge stay reachable.
    const x = ctx.rng.int(9, Math.max(10, width - 10 - w));
    const z =
      symmetry === 'mirror-z'
        ? ctx.rng.int(9, Math.max(10, half - 1 - d))
        : ctx.rng.int(9, Math.max(10, depth - 10 - d));
    const plot = planPlot(ctx, x, z, w, d, blocked);
    if (!plot) continue;
    if (plotTooCloseToZone(ctx, plot)) continue;
    // Tanks need room to turn, so the outposts stand well apart.
    const cx = plot.x + plot.w / 2;
    const cz = plot.z + plot.d / 2;
    if (centers.some((p) => Math.hypot(p.x - cx, p.z - cz) < 6)) continue;
    centers.push({ x: cx, z: cz });
    plots.push(plot);
    claimPlot(ctx, plot, blocked);
    if (symmetry === 'mirror-z') {
      const mirrored = mirrorPlotZ(plot, depth);
      const mPlot = planPlot(ctx, mirrored.x, mirrored.z, mirrored.w, mirrored.d, blocked);
      if (mPlot) {
        mPlot.hx = plot.hx;
        mPlot.hz = plot.hz;
        plots.push(mPlot);
        claimPlot(ctx, mPlot, blocked);
      }
    }
  }

  commitPlots(ctx, plots);

  // Low tactical cover scattered between the outposts.
  for (let i = 0; i < Math.floor(width * 0.2); i++) {
    const ox = ctx.rng.int(6, width - 7);
    const oz = ctx.rng.int(6, depth - 7);
    const idx = oz * width + ox;
    if (ctx.c.protectedWalkable[idx] === 1 || highway[idx] === 1) continue;
    if (ctx.claimed[idx] === 1 || ctx.tops[idx] > 0) continue;
    if (tooCloseToZone(ctx, ox, oz)) continue;
    ctx.grid.tiles.set(tileKey(ox, 0, oz), { x: ox, y: 0, z: oz, tileId: 'obstacle', rotY: ctx.rng.int(0, 1) });
  }
}

/**
 * Keeps a tactical apron around every zone.
 *
 * The RTS needs room: it drops a headquarters, a supply depot, a barracks and
 * a tank around each base and puts supply crates a dozen metres out, so the
 * ground around a zone has to stay open and buildable.
 */
function plotTooCloseToZone(ctx: GenCtx, plot: Plot): boolean {
  const cx = plot.x + plot.w / 2;
  const cz = plot.z + plot.d / 2;
  const scale = Math.min(ctx.grid.width, ctx.grid.depth);
  for (const zone of ctx.place.zones) {
    // A base needs a real apron; a supply marker only needs a little elbow room.
    const isBase = zone.kind === 'spawn_a' || zone.kind === 'spawn_b' || zone.kind === 'base';
    const clearance = isBase
      ? Math.min(Math.max(9, zone.radius + 5), scale * 0.2)
      : Math.min(Math.max(6, zone.radius + 2), scale * 0.15);
    if (Math.hypot(zone.x - cx, zone.z - cz) < clearance) return true;
  }
  return false;
}

function tooCloseToZone(ctx: GenCtx, x: number, z: number): boolean {
  for (const zone of ctx.place.zones) {
    if (Math.hypot(zone.x - x, zone.z - z) < Math.max(7, zone.radius + 2)) return true;
  }
  return false;
}

function mirrorPlotZ(plot: Plot, depth: number): { x: number; z: number; w: number; d: number } {
  return { x: plot.x, z: depth - plot.d - plot.z, w: plot.w, d: plot.d };
}

// ---------------------------------------------------------------------------
// Lane map (tower defence)
// ---------------------------------------------------------------------------

/**
 * The creep canal.
 *
 * The lane itself is kept clear, tower pads sit two cells beside it, and a
 * broken wall runs along the third cell so the creeps are funnelled while
 * the ground beyond stays open for building.
 */
function buildLaneMap(ctx: GenCtx): void {
  const { grid, params } = ctx;
  const { width, depth } = grid;
  ctx.plantScatter = 0;

  const center = new Uint8Array(width * depth);
  for (let i = 0; i < center.length; i++) {
    if (ctx.c.roadMask[i] === 1) center[i] = 1;
  }
  const dist = distanceField(center, width, depth);

  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const idx = z * width + x;
      if (dist[idx] < 0.5) continue;
      const y = ctx.c.baseHeight[idx];
      if (dist[idx] <= 2.2 && dist[idx] >= 1.5) {
        // Tower pad right beside the lane.
        if (decor(ctx, x, y, z, SALT_WALL) < 0.35) {
          ctx.grid.tiles.set(tileKey(x, y, z), { x, y, z, tileId: 'tower_pad', rotY: 0 });
        }
      } else if (dist[idx] <= 3.4 && dist[idx] >= 2.4) {
        // Broken channel wall.
        if (decor(ctx, x, y, z, SALT_WALL) < 0.3) {
          ctx.grid.tiles.set(tileKey(x, y, z), { x, y, z, tileId: 'wall', rotY: ctx.rng.int(0, 1) });
        }
      } else if (dist[idx] > 4.5 && decor(ctx, x, y, z, SALT_WALL) < params.density * 0.25) {
        // Sparse ruins in the open ground behind the channel.
        ctx.grid.tiles.set(tileKey(x, y, z), { x, y, z, tileId: 'obstacle', rotY: ctx.rng.int(0, 3) });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Open survival field (Salt Works)
// ---------------------------------------------------------------------------

function buildOpenSurvivalField(ctx: GenCtx): void {
  const { grid, params } = ctx;
  const { width, depth } = grid;

  // The clearing the player starts in stays open.
  const spawn = ctx.place.zones.find((z) => z.kind === 'spawn_a');
  const clearRadius = spawn ? spawn.radius + 3 : 8;

  // Ruined watchposts: small clusters of cover rather than uniform noise.
  const clusters = Math.max(8, Math.round(width * depth * params.density * 0.14));
  for (let i = 0; i < clusters; i++) {
    const cx = ctx.rng.int(3, width - 4);
    const cz = ctx.rng.int(3, depth - 4);
    if (spawn && Math.hypot(cx - spawn.x, cz - spawn.z) < clearRadius) continue;
    const cells = ctx.rng.int(2, 5);
    for (let k = 0; k < cells; k++) {
      const x = Math.max(1, Math.min(width - 2, cx + ctx.rng.int(-1, 1)));
      const z = Math.max(1, Math.min(depth - 2, cz + ctx.rng.int(-1, 1)));
      const idx = z * width + x;
      if (ctx.c.protectedWalkable[idx] === 1) continue;
      const y = ctx.c.baseHeight[idx];
      if (ctx.grid.tiles.has(tileKey(x, y, z))) continue;
      const tall = decor(ctx, x, y, z, SALT_WALL) < 0.3;
      ctx.grid.tiles.set(tileKey(x, y, z), {
        x,
        y,
        z,
        tileId: tall ? 'block' : 'obstacle',
        rotY: ctx.rng.int(0, 3),
      });
    }
  }

  // A broken perimeter wall keeps the survivors inside the basin.
  for (let i = 0; i < width; i++) {
    if (i % 5 === 0) continue;
    ctx.grid.tiles.set(tileKey(i, 0, 0), { x: i, y: 0, z: 0, tileId: 'wall', rotY: 0 });
    ctx.grid.tiles.set(tileKey(i, 0, depth - 1), { x: i, y: 0, z: depth - 1, tileId: 'wall', rotY: 0 });
  }
  for (let j = 0; j < depth; j++) {
    if (j % 5 === 0) continue;
    ctx.grid.tiles.set(tileKey(0, 0, j), { x: 0, y: 0, z: j, tileId: 'wall', rotY: 1 });
    ctx.grid.tiles.set(tileKey(width - 1, 0, j), { x: width - 1, y: 0, z: j, tileId: 'wall', rotY: 1 });
  }

  // Supply crates out in the open.
  const crateTarget = Math.round(width * depth * 0.006);
  for (let i = 0; i < crateTarget; i++) {
    const x = ctx.rng.int(2, width - 3);
    const z = ctx.rng.int(2, depth - 3);
    const idx = z * width + x;
    if (ctx.c.protectedWalkable[idx] === 1) continue;
    if (ctx.grid.tiles.has(tileKey(x, ctx.c.baseHeight[idx], z))) continue;
    ctx.crates.push({ x: x + 0.5, y: ctx.c.baseHeight[idx], z: z + 0.5 });
  }
}

// ---------------------------------------------------------------------------
// Symmetric arena (Bell Hill, Twin Wells)
// ---------------------------------------------------------------------------

/**
 * A competitive arena. Only one half is generated and the other half is a
 * mirror of it, so both teams fight the same map. The mirror axis comes from
 * the spawn pair: two spawns across the map mean a left-right mirror, two
 * spawns along it mean a front-back mirror.
 */
function buildArenaSymmetric(ctx: GenCtx): void {
  const { grid, params } = ctx;
  const { width, depth } = grid;
  const detected = detectSymmetry(ctx.place);
  const symmetry = detected !== 'none' ? detected : ctx.preset.symmetric ? 'mirror-x' : 'none';

  const blocked = new Uint8Array(width * depth);
  for (let i = 0; i < blocked.length; i++) {
    if (ctx.c.protectedWalkable[i] === 1) blocked[i] = 1;
  }
  carveAlleys(ctx, blocked);

  const plots: Plot[] = [];
  const attempts = Math.max(6, Math.round(width * depth * params.density * 0.5));
  for (let i = 0; i < attempts; i++) {
    const w = ctx.rng.int(1, 3);
    const d = ctx.rng.int(1, 3);
    let x = ctx.rng.int(1, Math.max(1, width - w - 1));
    let z = ctx.rng.int(1, Math.max(1, depth - d - 1));
    if (symmetry === 'mirror-x' && x + w > Math.floor(width / 2)) continue;
    if (symmetry === 'mirror-z' && z + d > Math.floor(depth / 2)) continue;
    const plot = planPlot(ctx, x, z, w, d, blocked);
    if (!plot) continue;
    plots.push(plot);
    claimPlot(ctx, plot, blocked);
  }

  if (symmetry === 'mirror-x') {
    for (const plot of [...plots]) {
      const mirrored = { ...plot, x: width - plot.w - plot.x };
      const mPlot = planPlot(ctx, mirrored.x, mirrored.z, mirrored.w, mirrored.d, blocked);
      if (!mPlot) continue;
      mPlot.hx = plot.hx;
      mPlot.hz = plot.hz;
      plots.push(mPlot);
      claimPlot(ctx, mPlot, blocked);
    }
  } else if (symmetry === 'mirror-z') {
    for (const plot of [...plots]) {
      const mirrored = { ...plot, z: depth - plot.d - plot.z };
      const mPlot = planPlot(ctx, mirrored.x, mirrored.z, mirrored.w, mirrored.d, blocked);
      if (!mPlot) continue;
      mPlot.hx = plot.hx;
      mPlot.hz = plot.hz;
      plots.push(mPlot);
      claimPlot(ctx, mPlot, blocked);
    }
  }

  commitPlots(ctx, plots);
  if (symmetry !== 'none') mirrorArena(ctx, symmetry);
}

/**
 * Makes the arena exactly symmetric by copying one half onto the other.
 *
 * The copy is done tile by tile rather than plot by plot, so the two halves
 * match down to the last window and the last stair - which is what a
 * competitive map needs.
 */
function mirrorArena(ctx: GenCtx, axis: 'mirror-x' | 'mirror-z'): void {
  const { grid } = ctx;
  const w = grid.width;
  const d = grid.depth;
  const half = axis === 'mirror-x' ? Math.floor(w / 2) : Math.floor(d / 2);
  const inSource = (x: number, z: number): boolean =>
    axis === 'mirror-x' ? x < half : z < half;
  const mirrorX = (x: number): number => (axis === 'mirror-x' ? w - 1 - x : x);
  const mirrorZ = (z: number): number => (axis === 'mirror-z' ? d - 1 - z : z);
  const mirrorRot = (rotY: number): number =>
    axis === 'mirror-x' ? (4 - rotY) % 4 : (2 - rotY + 4) % 4;

  const source = new Set<string>();
  for (const t of grid.tiles.values()) {
    if (inSource(t.x, t.z)) source.add(tileKey(t.x, t.y, t.z));
  }

  // Anything in the far half that the near half does not have is removed.
  for (const t of [...grid.tiles.values()]) {
    if (inSource(t.x, t.z)) continue;
    if (!source.has(tileKey(mirrorX(t.x), t.y, mirrorZ(t.z)))) {
      grid.tiles.delete(tileKey(t.x, t.y, t.z));
    }
  }

  // The near half is copied onto the far half.
  for (const t of [...grid.tiles.values()]) {
    if (!inSource(t.x, t.z)) continue;
    const dx = mirrorX(t.x);
    const dz = mirrorZ(t.z);
    grid.tiles.set(tileKey(dx, t.y, dz), {
      x: dx,
      y: t.y,
      z: dz,
      tileId: t.tileId,
      rotY: mirrorRot(t.rotY),
    });
  }

  // Crates follow their building across the mirror.
  const mirroredCrates: Vec3[] = [];
  for (const c of ctx.crates) {
    const cx = Math.floor(c.x);
    const cz = Math.floor(c.z);
    if (inSource(cx, cz)) {
      const dx = mirrorX(cx) + (c.x - cx);
      const dz = mirrorZ(cz) + (c.z - cz);
      mirroredCrates.push({ x: dx, y: c.y, z: dz });
    }
  }
  ctx.crates.length = 0;
  ctx.crates.push(...mirroredCrates);
}

/** Which mirror axis the place's two spawns describe. */
function detectSymmetry(place: PlaceDefinition): 'none' | 'mirror-x' | 'mirror-z' {
  const a = place.zones.find((z) => z.kind === 'spawn_a');
  const b = place.zones.find((z) => z.kind === 'spawn_b');
  if (!a || !b) return 'none';
  const dx = Math.abs(a.x - b.x);
  const dz = Math.abs(a.z - b.z);
  if (dx > 2 && dx > dz) return 'mirror-x';
  if (dz > 2) return 'mirror-z';
  return 'none';
}

// ---------------------------------------------------------------------------
// The parkour summit
// ---------------------------------------------------------------------------

/**
 * Raises the summit into a solid platform with a guaranteed ladder on its
 * south face, so a parkour run always has one reachable way up.
 */
function buildSummitPlatform(ctx: GenCtx): void {
  const summit = ctx.place.zones.find((z) => z.kind === 'summit');
  if (!summit) return;
  const { grid, c } = ctx;
  const { width, depth } = grid;
  const sx = Math.round(summit.x);
  const sz = Math.round(summit.z);
  const targetTop = Math.max(3, Math.round(summit.y));

  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const px = sx + dx;
      const pz = sz + dz;
      if (px < 1 || px >= width - 1 || pz < 1 || pz >= depth - 1) continue;
      const baseY = c.baseHeight[pz * width + px];
      for (let y = baseY; y < targetTop; y++) {
        grid.tiles.set(tileKey(px, y, pz), { x: px, y, z: pz, tileId: 'block', rotY: 0 });
      }
      for (let y = targetTop; y < grid.maxHeight + 4; y++) {
        grid.tiles.delete(tileKey(px, y, pz));
      }
      ctx.tops[pz * width + px] = targetTop;
    }
  }

  const ladX = sx;
  const ladZ = Math.min(depth - 2, sz + 2);
  const ladBase = c.baseHeight[ladZ * width + ladX];
  for (let y = ladBase; y < targetTop; y++) {
    grid.tiles.delete(tileKey(ladX, y, ladZ));
    grid.tiles.set(tileKey(ladX, y, ladZ), { x: ladX, y, z: ladZ, tileId: 'ladder', rotY: 0 });
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The decoration channel: a pure function of position, never a stream. */
function decor(ctx: GenCtx, x: number, y: number, z: number, salt: number): number {
  return decorHash(ctx.seed, x, y, z, salt);
}

/** Distance in cells to the nearest set cell (chamfer, 8-neighbour). */
function distanceField(mask: Uint8Array, width: number, depth: number): Float32Array {
  const dist = new Float32Array(width * depth);
  const d1 = 1;
  const d2 = 1.41421356;
  for (let i = 0; i < dist.length; i++) dist[i] = mask[i] === 1 ? 0 : Infinity;
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const i = z * width + x;
      let v = dist[i];
      if (x > 0) v = Math.min(v, dist[i - 1] + d1);
      if (z > 0) v = Math.min(v, dist[i - width] + d1);
      if (x > 0 && z > 0) v = Math.min(v, dist[i - width - 1] + d2);
      if (x < width - 1 && z > 0) v = Math.min(v, dist[i - width + 1] + d2);
      dist[i] = v;
    }
  }
  for (let z = depth - 1; z >= 0; z--) {
    for (let x = width - 1; x >= 0; x--) {
      const i = z * width + x;
      let v = dist[i];
      if (x < width - 1) v = Math.min(v, dist[i + 1] + d1);
      if (z < depth - 1) v = Math.min(v, dist[i + width] + d1);
      if (x < width - 1 && z < depth - 1) v = Math.min(v, dist[i + width + 1] + d2);
      if (x > 0 && z < depth - 1) v = Math.min(v, dist[i + width - 1] + d2);
      dist[i] = v;
    }
  }
  return dist;
}

function carveZoneClearings(grid: WorldTileGrid, place: PlaceDefinition, c: ConstraintGrid): void {
  for (const zDef of place.zones) {
    // Keep summit raised platform intact!
    if (zDef.kind === 'summit') continue;
    const r = Math.max(1, Math.floor(zDef.radius));
    const cx = Math.round(zDef.x);
    const cz = Math.round(zDef.z);
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const x = cx + dx;
        const z = cz + dz;
        if (x < 0 || x >= grid.width || z < 0 || z >= grid.depth) continue;
        const baseY = c.baseHeight[z * grid.width + x];
        for (let y = baseY; y < grid.maxHeight + 4; y++) {
          const existing = grid.tiles.get(tileKey(x, y, z));
          if (existing?.tileId === 'road_cross' || existing?.tileId === 'road_straight') continue;
          grid.tiles.delete(tileKey(x, y, z));
        }
      }
    }
  }
}

function carveFallbackPaths(grid: WorldTileGrid, place: PlaceDefinition): void {
  if (place.zones.length < 2) return;
  const start = place.zones[0];
  for (let i = 1; i < place.zones.length; i++) {
    const end = place.zones[i];
    if (end.kind === 'summit') continue;
    const steps = Math.max(Math.abs(end.x - start.x), Math.abs(end.z - start.z), 1);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const x = Math.round(start.x + (end.x - start.x) * t);
      const z = Math.round(start.z + (end.z - start.z) * t);
      for (let y = 0; y < grid.maxHeight + 4; y++) {
        grid.tiles.delete(tileKey(x, y, z));
      }
    }
  }
}

function applyOverrides(grid: WorldTileGrid, overrides: TilePlacement[]): void {
  for (const ov of overrides) {
    grid.tiles.set(tileKey(ov.x, ov.y, ov.z), {
      x: ov.x,
      y: ov.y,
      z: ov.z,
      tileId: ov.tileId,
      rotY: ov.rotY,
    });
  }
}
