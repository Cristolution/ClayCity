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
import {
  DIRS_X,
  DIRS_Z,
  DIR_ROT_Y,
  DIR_NORTH,
  oppositeDir,
  ZONE_AUTO,
  ZONE_EMPTY,
  ZONE_GARDEN,
  ZONE_LOW,
  ZONE_PLAZA,
  ZONE_STREET,
  ZONE_TALL,
  applyConeHill,
  applyZoneTerrain,
  buildConstraints,
  type ConstraintGrid,
} from './constraints.ts';
import {
  LAYOUT_N,
  decorHash,
  makeStructuralRng,
  normalizePlaceParams,
  parseLayout,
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
// Rules
// ---------------------------------------------------------------------------

/**
 * How tall a step the player can take. The reference uses the same limit: a
 * one metre step is vaulted, a two metre wall is jumped and caught.
 */
const CLIMB_LIMIT = 2;

/** How many stair flights a city of this size gets: one per 40 cells. */
const STAIR_BUDGET_DIVISOR = 40;

/**
 * The zone codes of the painted layout. They mirror `constraints.ts`, which
 * applies them to the terrain.
 */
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

// ---------------------------------------------------------------------------
// The generation context
// ---------------------------------------------------------------------------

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
  /** Painted layout zone code per cell. */
  layout: Uint8Array;
  /** Chance that an open cell away from the buildings gets a shrub. */
  plantScatter: number;
  /** Every building plot, in the order they were planned. */
  plots: Plot[];
  /** The wall faces a ladder hangs on (cell * 4 + direction). */
  ladderEdges: Set<number>;
}

/** One building: a rectangle of columns that share a single roof. */
interface Plot {
  x: number;
  z: number;
  w: number;
  d: number;
  /** The shared roof: the top of every column of the plot. */
  top: number;
  /** The highest ground under the plot. */
  base: number;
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

// ---------------------------------------------------------------------------
// The pipeline
// ---------------------------------------------------------------------------

function buildSingleWorld(
  place: PlaceDefinition,
  preset: GeneratorPreset,
  params: PlaceParams,
  seed: number,
): { grid: WorldTileGrid; crates: Vec3[] } {
  const width = place.gridWidth || preset.gridWidth;
  const depth = place.gridDepth || preset.gridDepth;
  const layout = buildLayoutMap(params.layout, width, depth);
  const layoutRects = layoutTiles(width, depth);
  const constraints = buildConstraints(width, depth, place.heightProfile, place.zones, place.paths);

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
    layout,
    plantScatter: 0.05,
    plots: [],
    ladderEdges: new Set<number>(),
  };

  if (preset.algorithm === 'flat') {
    applyOverrides(grid, place.overrides);
    return { grid, crates: ctx.crates };
  }

  // 1. The hill: a cone with its peak at the painted marker, the summit of
  //    the place, or wherever the seed puts it.
  const peak = pickPeak(ctx);
  const slope = coneSlope(ctx);
  applyConeHill(ctx.c, peak.x, peak.z, slope);

  // 2. The painted layout bends the terrain: a plaza flattens, an empty
  //    patch drops to the ground, a street becomes an alley.
  applyZoneTerrain(ctx.c, ctx.layout, layoutRects);

  // The ground under the city is now settled: this is the baseline every
  // plot stands on and the level every clearing is cut back to.
  ctx.c.terrain = ctx.c.heights.slice();

  // 3. The city itself.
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

  // 4. The clearings and the details that live on the ground. They change
  //    the ground level, so they have to settle before the access routes
  //    are planned.
  carveZoneClearings(ctx);
  scatterPlants(ctx);
  scatterLanterns(ctx);
  if (preset.id === 'MarketTerraces') placeMarketStairs(ctx);

  // 5. The summit platform, so the stairs and ladders can use it.
  buildSummitPlatform(ctx);

  // 6. Access: stairs first, then the ladders that make the city reachable.
  placeStairs(ctx);
  connectWithLadders(ctx);
  addEscapeLadders(ctx);
  addExtraLadders(ctx);

  // 7. The tiles, derived from the column heightmap.
  emitWorld(ctx);
  addRoofDetails(ctx);

  // 8. The crates, which are props rather than tiles.
  scatterRoofCrates(ctx);
  scatterGroundCrates(ctx);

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

/** The rectangles the painted layout stretches over. */
function layoutTiles(
  width: number,
  depth: number,
): { x0: number; x1: number; z0: number; z1: number }[] {
  const out: { x0: number; x1: number; z0: number; z1: number }[] = [];
  for (let ly = 0; ly < LAYOUT_N; ly++) {
    for (let lx = 0; lx < LAYOUT_N; lx++) {
      const x0 = Math.floor((lx * width) / LAYOUT_N);
      const x1 = Math.max(x0 + 1, Math.floor(((lx + 1) * width) / LAYOUT_N));
      const z0 = Math.floor((ly * depth) / LAYOUT_N);
      const z1 = Math.max(z0 + 1, Math.floor(((ly + 1) * depth) / LAYOUT_N));
      out.push({ x0, x1, z0, z1 });
    }
  }
  return out;
}

/**
 * Where the hill's peak stands.
 *
 * The painted `^` marker is authoritative: it wins over everything else.
 * Without one, the summit of the place is the peak, so a parkour map climbs
 * to the summit the mode asks for. Failing that the seed decides.
 */
function pickPeak(ctx: GenCtx): { x: number; z: number } {
  const { grid, params, place } = ctx;
  const width = grid.width;
  const depth = grid.depth;
  if (params.peak.x >= 0 && params.peak.y >= 0) {
    return { x: params.peak.x * width, z: params.peak.y * depth };
  }
  const summit = place.zones.find((z) => z.kind === 'summit');
  if (summit) return { x: Math.round(summit.x), z: Math.round(summit.z) };
  return {
    x: width * ctx.rng.range(0.38, 0.5),
    z: depth * ctx.rng.range(0.38, 0.5),
  };
}

/** How fast the hill falls away: the steepness knob, plus the seed's jitter. */
function coneSlope(ctx: GenCtx): number {
  const steep = 0.4 + (1.6 - 0.4) * ctx.params.steepness;
  return ctx.rng.range(0.3, 0.4) * steep;
}

// ---------------------------------------------------------------------------
// The city
// ---------------------------------------------------------------------------

/**
 * Grows a clay city out of 1-3 x 1-3 plots.
 *
 * A plot is a rectangle of columns that share one roof. The roof sits one or
 * two metres above the highest ground under the plot, and a small plot that
 * wins the tower roll shoots up two or three metres higher.
 */
function buildCity(ctx: GenCtx): void {
  const blocked = new Uint8Array(ctx.grid.width * ctx.grid.depth);
  for (let i = 0; i < blocked.length; i++) {
    if (ctx.c.protectedWalkable[i] === 1) blocked[i] = 1;
  }
  carveAlleys(ctx, blocked);
  growPlots(ctx, blocked, 1);
}

/**
 * Places plots until the density budget runs out.
 *
 * The budget is the reference's: one attempt per cell of the map times the
 * density knob. A rejected attempt costs nothing but a roll of the dice.
 */
function growPlots(ctx: GenCtx, blocked: Uint8Array, scale: number): Plot[] {
  const { grid, params } = ctx;
  const attempts = Math.max(4, Math.round(grid.width * grid.depth * params.density * scale));
  const plots: Plot[] = [];
  for (let i = 0; i < attempts; i++) {
    const w = ctx.rng.int(1, 3);
    const d = ctx.rng.int(1, 3);
    const x = ctx.rng.int(1, Math.max(1, grid.width - w - 1));
    const z = ctx.rng.int(1, Math.max(1, grid.depth - d - 1));
    const plot = planPlot(ctx, x, z, w, d, blocked);
    if (!plot) continue;
    plots.push(plot);
    claimPlot(ctx, plot, blocked);
  }
  commitPlots(ctx, plots);
  return plots;
}

/**
 * Turns a candidate rectangle into a plot, or rejects it.
 *
 * A plot is rejected when it crosses a protected corridor, a painted no-build
 * zone, a column another plot already owns, or when its top breaks the height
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

  let base = 0;
  let ground = Number.POSITIVE_INFINITY;
  for (let dz = 0; dz < d; dz++) {
    for (let dx = 0; dx < w; dx++) {
      const i = (z + dz) * grid.width + (x + dx);
      if (i < 0 || i >= blocked.length) return null;
      if (blocked[i] === 1) return null;
      if (ZONE_NO_BUILD.has(ctx.layout[i])) return null;
      const h = ctx.c.heights[i];
      base = Math.max(base, h);
      ground = Math.min(ground, h);
    }
  }

  let cap = params.height;
  if (zone === ZONE_LOW) cap = Math.min(cap, 2);
  else if (zone === ZONE_TALL) cap += 6;

  // The reference raises a plot by one or two metres, and lets a small plot
  // that wins the tower roll shoot up two or three metres higher.
  let rise = ctx.rng.int(1, 2);
  const towerChance = zone === ZONE_TALL ? 0.6 : zone === ZONE_LOW ? 0 : params.towers;
  if (w * d <= 4 && ctx.rng.chance(towerChance)) {
    rise += ctx.rng.int(2, 3);
  }
  if (base + rise - ground > cap) return null;

  const top = base + rise;
  return { x, z, w, d, top, base, tint: 0, parity: 0, hx: x, hz: z };
}

function claimPlot(ctx: GenCtx, plot: Plot, blocked: Uint8Array): void {
  const { width } = ctx.grid;
  for (let dz = 0; dz < plot.d; dz++) {
    for (let dx = 0; dx < plot.w; dx++) {
      const i = (plot.z + dz) * width + (plot.x + dx);
      blocked[i] = 1;
      ctx.c.keepClear[i] = 0;
      ctx.c.owners[i] = ctx.plots.length + 1;
      // A building is a prism: every column of the footprint is solid from
      // the ground up to the shared roof.
      ctx.c.heights[i] = plot.top;
    }
  }
}

/**
 * Gives every plot its clay body and its decoration bits.
 *
 * The bodies are not drawn here: the tiles come out of the column heightmap
 * at the end, so the roof of a building is always the top of its columns.
 */
function commitPlots(ctx: GenCtx, plots: Plot[]): void {
  for (const plot of plots) {
    plot.tint = decor(ctx, plot.hx, 0, plot.hz, SALT_TINT) < 0.3 ? 1 : 0;
    plot.parity = decor(ctx, plot.hx, 1, plot.hz, SALT_PARITY) < 0.5 ? 0 : 1;
  }
  ctx.plots.push(...plots);
}

// ---------------------------------------------------------------------------
// The emission: tiles out of the column heightmap
// ---------------------------------------------------------------------------

/**
 * Draws every column of the world.
 *
 * The column height is the truth: the cubes of a column are drawn from the
 * ground up, and the roof of a building is the top face of its highest
 * cube. Nothing floats, nothing hangs and no two heights share a roof.
 */
function emitWorld(ctx: GenCtx): void {
  const { grid } = ctx;
  for (let z = 0; z < grid.depth; z++) {
    for (let x = 0; x < grid.width; x++) {
      emitColumn(ctx, x, z);
    }
  }
}

function emitColumn(ctx: GenCtx, x: number, z: number): void {
  const { grid, c } = ctx;
  const i = z * grid.width + x;
  const h = c.heights[i];
  if (h <= 0) return;
  const owner = c.owners[i];
  const plot = owner > 0 ? ctx.plots[owner - 1] : undefined;
  const ground = c.terrain[i];
  const perimeter = plot ? isPerimeterCell(plot, x, z) : false;

  for (let y = 0; y < h; y++) {
    const key = tileKey(x, y, z);
    if (grid.tiles.has(key)) continue;

    // A column without a building is bare terrace: the top cube is the
    // surface, the rest is the mass under it.
    if (!plot) {
      grid.tiles.set(key, {
        x,
        y,
        z,
        tileId: y === h - 1 ? 'ground' : 'block',
        rotY: 0,
      });
      continue;
    }
    // Under the ground the building is still solid, but it is never seen.
    if (y < ground) {
      grid.tiles.set(key, { x, y, z, tileId: 'block', rotY: 0 });
      continue;
    }

    const body = plot.tint === 1 ? 'ground' : 'block';
    const faces = exposedFaces(ctx, x, z, y);
    const hx = plot.hx + (x - plot.x);
    const hz = plot.hz + (z - plot.z);

    if (faces.length > 0 && y === ground) {
      // The base course carries the doorway or the arch.
      const roll = decor(ctx, hx, y, hz, SALT_BASE);
      const archChance = 0.14 * ctx.params.arches;
      const doorChance = 0.12 * ctx.params.doors;
      if (roll < archChance) {
        grid.tiles.set(key, {
          x,
          y,
          z,
          tileId: 'arch',
          rotY: pickFace(ctx, hx, y, hz, faces, SALT_ARCH),
        });
        continue;
      }
      if (roll < archChance + doorChance) {
        grid.tiles.set(key, {
          x,
          y,
          z,
          tileId: 'door_block',
          rotY: pickFace(ctx, hx, y, hz, faces, SALT_DOOR),
        });
        continue;
      }
    }

    if (perimeter && (y === ground || y === h - 1)) {
      // The plinth course at the foot and the cornice course at the top of
      // the wall. Both are derived from the column, so they line up with it.
      grid.tiles.set(key, { x, y, z, tileId: 'ground', rotY: 0 });
      continue;
    }

    if (faces.length > 0 && (y + plot.parity) % 2 === 1) {
      if (decor(ctx, hx, y, hz, SALT_WINDOW) < ctx.params.windows) {
        grid.tiles.set(key, {
          x,
          y,
          z,
          tileId: 'window_block',
          rotY: pickFace(ctx, hx, y, hz, faces, SALT_WINDOW),
        });
        continue;
      }
    }

    grid.tiles.set(key, { x, y, z, tileId: body, rotY: 0 });
  }
}

/** The faces of a cell that are not covered by a taller neighbour. */
function exposedFaces(ctx: GenCtx, cx: number, cz: number, y: number): number[] {
  const { grid, c } = ctx;
  const out: number[] = [];
  for (let f = 0; f < 4; f++) {
    const nx = cx + FACE_DX[f];
    const nz = cz + FACE_DZ[f];
    if (nx < 0 || nx >= grid.width || nz < 0 || nz >= grid.depth) {
      out.push(f);
      continue;
    }
    if (c.heights[nz * grid.width + nx] <= y) out.push(f);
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

function isPerimeterCell(plot: Plot, x: number, z: number): boolean {
  return (
    x === plot.x ||
    x === plot.x + plot.w - 1 ||
    z === plot.z ||
    z === plot.z + plot.d - 1
  );
}

// ---------------------------------------------------------------------------
// Access: stairs
// ---------------------------------------------------------------------------

/**
 * Places the stair flights of the city.
 *
 * The budget is the reference's: one flight per 40 cells of the map, times
 * the stairs knob. A cell in an alley is far more likely to grow one than a
 * cell in the open.
 */
function placeStairs(ctx: GenCtx): void {
  const { grid, c } = ctx;
  const n = grid.width * grid.depth;
  let budget = Math.floor((n / STAIR_BUDGET_DIVISOR) * ctx.params.stairs);
  if (budget <= 0) return;
  const order = ctx.rng.shuffle(Array.from({ length: n }, (_, i) => i));
  for (const i of order) {
    if (budget <= 0) return;
    const x = i % grid.width;
    const z = Math.floor(i / grid.width);
    const chance = c.alley[i] === 1 ? 0.55 : 0.06;
    if (!ctx.rng.chance(chance)) continue;
    const dirs = ctx.rng.shuffle([0, 1, 2, 3]);
    for (const dir of dirs) {
      if (tryStair(ctx, x, z, dir)) {
        budget -= 1;
        break;
      }
    }
  }
}

/**
 * Tries to grow a stair flight from a cell towards a higher neighbour.
 *
 * The reference's rules, one by one: the rise must be one or two metres, the
 * cells the flight runs over must all stand at the lower level, the wall
 * face must be free, and the whole flight is marked so that nothing else can
 * claim it. A flight always spans `rise` cells, so two stair tiles can never
 * end up in the same cell.
 *
 * The flight is a ramp: every cell of it stands one metre higher than the
 * one before it, and carries a single stair tile that climbs from its own
 * ground to the ground of the next cell.
 */
function tryStair(ctx: GenCtx, x: number, z: number, dir: number): boolean {
  const { grid, c } = ctx;
  const w = grid.width;
  const d = grid.depth;
  const bx = x + DIRS_X[dir];
  const bz = z + DIRS_Z[dir];
  if (bx < 0 || bx >= w || bz < 0 || bz >= d) return false;
  const bi = bz * w + bx;
  const base = c.heights[z * w + x];
  const rise = c.heights[bi] - base;
  if (rise < 1 || rise > 2) return false;
  if (c.keepClear[bi] === 1) return false;
  if (c.reservedFaces[bi * 4 + oppositeDir(dir)]) return false;

  for (let k = 0; k < rise; k++) {
    const sx = x - DIRS_X[dir] * k;
    const sz = z - DIRS_Z[dir] * k;
    if (sx < 0 || sx >= w || sz < 0 || sz >= d) return false;
    const si = sz * w + sx;
    if (c.keepClear[si] === 1) return false;
    if (c.owners[si] !== 0) return false;
    if (c.heights[si] !== base) return false;
  }

  const fx = x - DIRS_X[dir] * rise;
  const fz = z - DIRS_Z[dir] * rise;
  if (fx >= 0 && fx < w && fz >= 0 && fz < d) {
    if (c.heights[fz * w + fx] > base) return false;
  }

  const rotY = DIR_ROT_Y[dir];
  for (let k = 0; k < rise; k++) {
    const sx = x - DIRS_X[dir] * k;
    const sz = z - DIRS_Z[dir] * k;
    const si = sz * w + sx;
    const h = base + (rise - 1 - k);
    c.heights[si] = h;
    c.keepClear[si] = 1;
    c.stairCells[si] = 1;
    grid.tiles.set(tileKey(sx, h, sz), { x: sx, y: h, z: sz, tileId: 'stairs', rotY });
  }
  c.keepClear[bi] = 1;
  c.reservedFaces[bi * 4 + oppositeDir(dir)] = 1;
  return true;
}

// ---------------------------------------------------------------------------
// Access: ladders
// ---------------------------------------------------------------------------

/**
 * Hangs a ladder on a wall face.
 *
 * The ladder stands in the lower cell and climbs to the top of the wall, so
 * the player can step off onto the roof.
 */
function addLadder(ctx: GenCtx, x: number, z: number, dir: number): void {
  const { grid, c } = ctx;
  const w = grid.width;
  const d = grid.depth;
  const bx = x + DIRS_X[dir];
  const bz = z + DIRS_Z[dir];
  if (bx < 0 || bx >= w || bz < 0 || bz >= d) return;
  const si = z * w + x;
  const bi = bz * w + bx;
  const bottom = c.heights[si];
  const top = c.heights[bi];
  if (top - bottom < 1) return;
  const rotY = DIR_ROT_Y[dir];
  for (let y = bottom; y < top; y++) {
    grid.tiles.set(tileKey(x, y, z), { x, y, z, tileId: 'ladder', rotY });
  }
  c.keepClear[si] = 1;
  c.keepClear[bi] = 1;
  c.reservedFaces[bi * 4 + oppositeDir(dir)] = 1;
  ctx.ladderEdges.add(si * 4 + dir);
}

/**
 * Makes the whole city reachable from the spawn.
 *
 * The flood fills everything the player can walk to (a step of at most two
 * metres up, any drop down). Whatever it cannot reach gets a ladder on the
 * shallowest wall that leads to it, until nothing is left out.
 */
function connectWithLadders(ctx: GenCtx): void {
  const { grid, c } = ctx;
  const n = grid.width * grid.depth;
  const start = spawnCellIndex(ctx);
  if (start < 0) return;
  const reached = new Uint8Array(n);
  reached[start] = 1;
  const queue: number[] = [start];
  floodReach(ctx, reached, queue);

  let pending: number[] = [];
  for (let i = 0; i < n; i++) if (reached[i] === 0) pending.push(i);

  for (let guard = 0; guard < 400 && pending.length > 0; guard++) {
    let bestRise = Number.POSITIVE_INFINITY;
    let bestCell = -1;
    let bestDir = 0;
    for (const i of pending) {
      if (c.keepClear[i] === 1) continue;
      const x = i % grid.width;
      const z = Math.floor(i / grid.width);
      for (let dir = 0; dir < 4; dir++) {
        const bx = x + DIRS_X[dir];
        const bz = z + DIRS_Z[dir];
        if (bx < 0 || bx >= grid.width || bz < 0 || bz >= grid.depth) continue;
        const j = bz * grid.width + bx;
        if (reached[j] === 1) continue;
        if (c.reservedFaces[j * 4 + oppositeDir(dir)]) continue;
        const rise = c.heights[j] - c.heights[i];
        if (rise > bestRise) continue;
        if (rise < bestRise) {
          bestRise = rise;
          bestCell = i;
          bestDir = dir;
        }
      }
    }
    if (bestCell < 0) return;
    const bx = (bestCell % grid.width) + DIRS_X[bestDir];
    const bz = Math.floor(bestCell / grid.width) + DIRS_Z[bestDir];
    addLadder(ctx, bestCell % grid.width, Math.floor(bestCell / grid.width), bestDir);
    const target = bz * grid.width + bx;
    reached[target] = 1;
    floodReach(ctx, reached, [target]);
    pending = [];
    for (let i = 0; i < n; i++) if (reached[i] === 0) pending.push(i);
  }
}

/** Floods everything that can be walked to from the given cells. */
function floodReach(ctx: GenCtx, reached: Uint8Array, queue: number[]): void {
  const { grid, c } = ctx;
  while (queue.length > 0) {
    const i = queue.pop() as number;
    const x = i % grid.width;
    const z = Math.floor(i / grid.width);
    for (let dir = 0; dir < 4; dir++) {
      const bx = x + DIRS_X[dir];
      const bz = z + DIRS_Z[dir];
      if (bx < 0 || bx >= grid.width || bz < 0 || bz >= grid.depth) continue;
      const j = bz * grid.width + bx;
      if (reached[j] === 1) continue;
      if (c.heights[j] - c.heights[i] <= CLIMB_LIMIT) {
        reached[j] = 1;
        queue.push(j);
      }
    }
  }
}

/**
 * Makes sure no cell is a dead end.
 *
 * A pit between two tall walls cannot climb out, so it gets the shortest
 * ladder out; when every wall face around it is taken, the pit floor is
 * raised instead.
 */
function addEscapeLadders(ctx: GenCtx): void {
  const { grid, c } = ctx;
  const n = grid.width * grid.depth;
  const escape = new Uint8Array(n);
  const start = spawnCellIndex(ctx);
  if (start < 0) return;
  escape[start] = 1;
  reverseFlood(ctx, escape, [start]);

  let pending: number[] = [];
  for (let i = 0; i < n; i++) if (escape[i] === 0) pending.push(i);

  for (let guard = 0; guard < 400 && pending.length > 0; guard++) {
    let bestRise = Number.POSITIVE_INFINITY;
    let bestCell = -1;
    let bestDir = 0;
    let raise = -1;
    for (const i of pending) {
      const x = i % grid.width;
      const z = Math.floor(i / grid.width);
      let open = false;
      for (let dir = 0; dir < 4; dir++) {
        const bx = x + DIRS_X[dir];
        const bz = z + DIRS_Z[dir];
        if (bx < 0 || bx >= grid.width || bz < 0 || bz >= grid.depth) continue;
        const j = bz * grid.width + bx;
        if (escape[j] === 0) continue;
        if (c.keepClear[i] === 1 || c.reservedFaces[j * 4 + oppositeDir(dir)]) {
          if (c.keepClear[i] === 0) raise = i;
          continue;
        }
        open = true;
        const rise = c.heights[j] - c.heights[i];
        if (rise > bestRise) continue;
        if (rise < bestRise) {
          bestRise = rise;
          bestCell = i;
          bestDir = dir;
        }
      }
      if (!open && c.keepClear[i] === 0 && raise < 0) raise = i;
    }
    let freed = -1;
    if (bestCell >= 0) {
      addLadder(ctx, bestCell % grid.width, Math.floor(bestCell / grid.width), bestDir);
      freed = bestCell;
    } else if (raise >= 0) {
      raisePit(ctx, raise);
      freed = raise;
    } else {
      return;
    }
    escape[freed] = 1;
    reverseFlood(ctx, escape, [freed]);
    pending = [];
    for (let i = 0; i < n; i++) if (escape[i] === 0) pending.push(i);
  }
}

/** Cells from which the spawn can be reached (a reverse flood over legal moves). */
function reverseFlood(ctx: GenCtx, escape: Uint8Array, queue: number[]): void {
  const { grid, c } = ctx;
  while (queue.length > 0) {
    const b = queue.pop() as number;
    const bx = b % grid.width;
    const bz = Math.floor(b / grid.width);
    for (let dir = 0; dir < 4; dir++) {
      const ax = bx - DIRS_X[dir];
      const az = bz - DIRS_Z[dir];
      if (ax < 0 || ax >= grid.width || az < 0 || az >= grid.depth) continue;
      const a = az * grid.width + ax;
      if (escape[a] === 1) continue;
      if (c.heights[b] - c.heights[a] <= CLIMB_LIMIT || ctx.ladderEdges.has(a * 4 + dir)) {
        escape[a] = 1;
        queue.push(a);
      }
    }
  }
}

/**
 * Lifts a pit cell whose wall faces are all taken to within climbing reach
 * of its lowest escapable neighbour.
 */
function raisePit(ctx: GenCtx, i: number): void {
  const { grid, c } = ctx;
  const x = i % grid.width;
  const z = Math.floor(i / grid.width);
  let lowestExit = Number.POSITIVE_INFINITY;
  for (let dir = 0; dir < 4; dir++) {
    const bx = x + DIRS_X[dir];
    const bz = z + DIRS_Z[dir];
    if (bx < 0 || bx >= grid.width || bz < 0 || bz >= grid.depth) continue;
    const j = bz * grid.width + bx;
    lowestExit = Math.min(lowestExit, c.heights[j]);
  }
  if (!Number.isFinite(lowestExit)) return;
  c.heights[i] = Math.max(c.heights[i], lowestExit - CLIMB_LIMIT);
}

/**
 * The map-maker's "extra ladders" knob: decorative ladders past the useful
 * ones.
 */
function addExtraLadders(ctx: GenCtx): void {
  const { grid, c, params } = ctx;
  const n = grid.width * grid.depth;
  const wanted = Math.max(0, Math.round(params.ladders));
  if (wanted === 0) return;
  const order = ctx.rng.shuffle(Array.from({ length: n }, (_, i) => i));
  let placed = 0;
  for (const i of order) {
    if (placed >= wanted) return;
    if (c.keepClear[i] === 1) continue;
    if (placeLadderOnFace(ctx, i, 3, 7)) placed++;
  }

  // A scaffold stands around a tall ladder, so only the high faces are
  // worth one. The engine has no scaffold mesh, so a scaffold is a ladder
  // with the poles and the planks it stands on.
  const scaffolds = Math.round(wanted * 0.5 * params.scaffolds);
  let built = 0;
  for (const i of order) {
    if (built >= scaffolds) return;
    if (c.keepClear[i] === 1) continue;
    if (placeLadderOnFace(ctx, i, 4, 7)) built++;
  }
}

/**
 * Hangs a ladder on the first free face of a cell whose wall stands between
 * `minRise` and `maxRise` metres above it.
 */
function placeLadderOnFace(
  ctx: GenCtx,
  i: number,
  minRise: number,
  maxRise: number,
): boolean {
  const { grid, c } = ctx;
  const x = i % grid.width;
  const z = Math.floor(i / grid.width);
  for (let dir = 0; dir < 4; dir++) {
    const bx = x + DIRS_X[dir];
    const bz = z + DIRS_Z[dir];
    if (bx < 0 || bx >= grid.width || bz < 0 || bz >= grid.depth) continue;
    const j = bz * grid.width + bx;
    if (c.keepClear[j] === 1) continue;
    if (c.reservedFaces[j * 4 + oppositeDir(dir)]) continue;
    const rise = c.heights[j] - c.heights[i];
    if (rise < minRise || rise > maxRise) continue;
    addLadder(ctx, x, z, dir);
    return true;
  }
  return false;
}

/** The cell the player starts from: the primary spawn of the place. */
function spawnCellIndex(ctx: GenCtx): number {
  const { grid, place } = ctx;
  const spawn = place.zones.find((z) => z.kind === 'spawn_a') ?? place.zones[0];
  if (!spawn) return Math.floor((grid.depth * grid.width) / 2);
  const x = Math.max(0, Math.min(grid.width - 1, Math.round(spawn.x)));
  const z = Math.max(0, Math.min(grid.depth - 1, Math.round(spawn.z)));
  return z * grid.width + x;
}

// ---------------------------------------------------------------------------
// The summit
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
  const summitIdx =
    Math.min(width - 1, Math.max(0, sx)) + Math.min(depth - 1, Math.max(0, sz)) * width;
  // The platform stands on the peak of the hill, never below it.
  const targetTop = Math.max(3, Math.round(summit.y), c.heights[summitIdx]);

  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const px = sx + dx;
      const pz = sz + dz;
      if (px < 1 || px >= width - 1 || pz < 1 || pz >= depth - 1) continue;
      const i = pz * width + px;
      c.heights[i] = targetTop;
      c.owners[i] = 0;
      c.terrain[i] = Math.min(c.terrain[i], targetTop);
      c.keepClear[i] = 1;
    }
  }

  const ladX = Math.min(width - 2, Math.max(1, sx));
  const ladZ = Math.min(depth - 2, sz + 2);
  const bottom = c.heights[ladZ * width + ladX];
  if (targetTop - bottom >= 1) {
    const rotY = DIR_ROT_Y[DIR_NORTH];
    for (let y = bottom; y < targetTop; y++) {
      grid.tiles.set(tileKey(ladX, y, ladZ), { x: ladX, y, z: ladZ, tileId: 'ladder', rotY });
    }
    c.keepClear[ladZ * width + ladX] = 1;
  }
}

// ---------------------------------------------------------------------------
// Decoration
// ---------------------------------------------------------------------------

/** Scrub and planters: the "plants" knob. */
function scatterPlants(ctx: GenCtx): void {
  const { grid, c, params } = ctx;
  for (let z = 1; z < grid.depth - 1; z++) {
    for (let x = 1; x < grid.width - 1; x++) {
      const idx = z * grid.width + x;
      if (c.owners[idx] !== 0) continue;
      if (c.keepClear[idx] === 1) continue;
      if (c.protectedWalkable[idx] === 1) continue;
      const zone = ctx.layout[idx];
      const y = c.heights[idx];
      if (grid.tiles.has(tileKey(x, y, z))) continue;
      // Painted gardens and plazas get a thicket; open ground only a sprig.
      const rate = zone === ZONE_GARDEN || zone === ZONE_PLAZA ? 0.3 : ctx.plantScatter;
      if (decor(ctx, x, y, z, SALT_PLANT) > rate * params.plants) continue;
      grid.tiles.set(tileKey(x, y, z), { x, y, z, tileId: 'obstacle', rotY: 0 });
    }
  }
}

/** Street lanterns: a post with a glowing head. */
function scatterLanterns(ctx: GenCtx): void {
  const { grid, c, params } = ctx;
  if (params.lanterns <= 0) return;
  for (const plot of ctx.plots) {
    if (decor(ctx, plot.hx, 4, plot.hz, SALT_LANTERN) > 0.22 * params.lanterns) continue;
    const cand = freeWallCell(ctx, plot);
    if (!cand) continue;
    const idx = cand.z * grid.width + cand.x;
    const y = c.heights[idx];
    if (grid.tiles.has(tileKey(cand.x, y, cand.z))) continue;
    grid.tiles.set(tileKey(cand.x, y, cand.z), { x: cand.x, y, z: cand.z, tileId: 'block', rotY: 0 });
    grid.tiles.set(tileKey(cand.x, y + 1, cand.z), {
      x: cand.x,
      y: y + 1,
      z: cand.z,
      tileId: 'window_block',
      rotY: 0,
    });
    // The lamp post stands on the column, so the column grows with it.
    c.heights[idx] = y + 2;
    c.keepClear[idx] = 1;
  }
}

/** A free cell next to a building, where a lamp post or a ladder can stand. */
function freeWallCell(
  ctx: GenCtx,
  plot: Plot,
): { x: number; z: number; face: number } | null {
  const { grid, c } = ctx;
  const candidates: { x: number; z: number; face: number }[] = [];
  for (let dz = 0; dz < plot.d; dz++) {
    for (let dx = 0; dx < plot.w; dx++) {
      const cx = plot.x + dx;
      const cz = plot.z + dz;
      for (const f of outwardFaces(plot, dx, dz)) {
        const nx = cx + FACE_DX[f];
        const nz = cz + FACE_DZ[f];
        if (nx < 0 || nx >= grid.width || nz < 0 || nz >= grid.depth) continue;
        const i = nz * grid.width + nx;
        if (c.owners[i] !== 0) continue;
        if (c.keepClear[i] === 1) continue;
        if (c.protectedWalkable[i] === 1) continue;
        candidates.push({ x: nx, z: nz, face: f });
      }
    }
  }
  if (candidates.length === 0) return null;
  return candidates[ctx.rng.int(0, candidates.length - 1)];
}

function outwardFaces(plot: Plot, dx: number, dz: number): number[] {
  const out: number[] = [];
  if (dx === 0) out.push(FACE_WEST);
  if (dx === plot.w - 1) out.push(FACE_EAST);
  if (dz === 0) out.push(FACE_NORTH);
  if (dz === plot.d - 1) out.push(FACE_SOUTH);
  return out;
}

/** A crate on the roof of a building. */
function scatterRoofCrates(ctx: GenCtx): void {
  const { grid, c, preset } = ctx;
  for (const plot of ctx.plots) {
    if (decor(ctx, plot.hx, 3, plot.hz, SALT_CRATE) > preset.crateDensity) continue;
    const cx = plot.x + ctx.rng.int(0, plot.w - 1);
    const cz = plot.z + ctx.rng.int(0, plot.d - 1);
    const idx = cz * grid.width + cx;
    if (c.owners[idx] === 0) continue;
    const y = c.heights[idx];
    if (grid.tiles.has(tileKey(cx, y, cz))) continue;
    // The roof is the top of the column, so the crate rests on it.
    ctx.crates.push({ x: cx + 0.5, y, z: cz + 0.5 });
  }
}

/** Crates on open ground, where a survival run can actually pick them up. */
function scatterGroundCrates(ctx: GenCtx): void {
  const { grid, c, preset } = ctx;
  const target = Math.round(grid.width * grid.depth * 0.004 * preset.crateDensity * 6);
  for (let i = 0; i < target; i++) {
    const x = ctx.rng.int(1, grid.width - 2);
    const z = ctx.rng.int(1, grid.depth - 2);
    const idx = z * grid.width + x;
    if (c.owners[idx] !== 0) continue;
    if (c.protectedWalkable[idx] === 1) continue;
    if (decor(ctx, x, 0, z, SALT_CRATE) > 0.5) continue;
    const y = c.heights[idx];
    if (grid.tiles.has(tileKey(x, y, z))) continue;
    ctx.crates.push({ x: x + 0.5, y, z: z + 0.5 });
  }
}

// ---------------------------------------------------------------------------
// Road-first city (Harbour Loop, Old Town Ring, Cliff Road)
// ---------------------------------------------------------------------------

function buildRoadFirstCity(ctx: GenCtx): void {
  const { grid } = ctx;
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

  // The road slab lies on top of the terrain column it crosses.
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      if (wideRoad[z * width + x] !== 1) continue;
      const y = ctx.c.heights[z * width + x];
      ctx.grid.tiles.set(tileKey(x, y, z), { x, y, z, tileId: 'road_cross', rotY: 0 });
    }
  }

  const blocked = new Uint8Array(width * depth);
  for (let i = 0; i < blocked.length; i++) {
    if (ctx.c.protectedWalkable[i] === 1) blocked[i] = 1;
    if (wideRoad[i] === 1) blocked[i] = 1;
  }
  carveAlleys(ctx, blocked);
  growPlots(ctx, blocked, 0.45);
}

// ---------------------------------------------------------------------------
// Market terraces (Market Steps, Market Run)
// ---------------------------------------------------------------------------

function buildMarketTerraces(ctx: GenCtx): void {
  const { grid, c } = ctx;
  const { width, depth } = grid;

  // Perimeter colonnade: an arch at the base of every border cell, a window
  // course above it.
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const isBorder = x === 0 || x === width - 1 || z === 0;
      if (!isBorder) continue;
      const idx = z * width + x;
      const baseY = c.heights[idx];
      const archRot = z === 0 ? 0 : x === 0 ? 1 : 3;
      grid.tiles.set(tileKey(x, baseY, z), { x, y: baseY, z, tileId: 'arch', rotY: archRot });
      const upper = baseY + 1;
      const hasWindow =
        (x + z + upper) % 2 === 1 && decor(ctx, x, upper, z, SALT_WINDOW) < ctx.params.windows;
      grid.tiles.set(tileKey(x, upper, z), {
        x,
        y: upper,
        z,
        tileId: hasWindow ? 'window_block' : 'block',
        rotY: archRot,
      });
      c.heights[idx] = upper + 1;
      c.keepClear[idx] = 1;
    }
  }

  // Three north-south avenues. The stairs that climb them are placed later,
  // once the clearings have settled the ground.
  const leftAx = Math.max(3, Math.round(width * 0.19));
  const midAx = Math.round(width * 0.5);
  const rightAx = Math.min(width - 4, Math.round(width * 0.78));
  const streetCols = [leftAx, leftAx + 1, midAx - 1, midAx, rightAx, rightAx + 1];

  const blocked = new Uint8Array(width * depth);
  for (let i = 0; i < blocked.length; i++) {
    if (c.protectedWalkable[i] === 1) blocked[i] = 1;
  }
  for (const x of streetCols) {
    for (let z = 0; z < depth; z++) blocked[z * width + x] = 1;
  }
  for (let z = 0; z < depth; z++) {
    blocked[z * width] = 1;
    blocked[z * width + (width - 1)] = 1;
  }
  for (let x = 0; x < width; x++) blocked[x] = 1;

  growPlots(ctx, blocked, 0.45);
}

// ---------------------------------------------------------------------------
// Generals valley (RTS, tank battles, gladiator)
// ---------------------------------------------------------------------------

function buildGeneralsValley(ctx: GenCtx): void {
  const { grid, c, params } = ctx;
  const { width, depth } = grid;
  // Armour needs clear ground, so the valley stays free of street planting.
  ctx.plantScatter = 0;

  // Broad armour highways along the authored paths. The tarmac is three cells
  // wide; the reserved apron around it keeps the columns clear so tanks can
  // pull off the road without clipping a wall.
  const highway = new Uint8Array(width * depth);
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      if (c.roadMask[z * width + x] !== 1) continue;
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx;
          const nz = z + dz;
          if (nx < 1 || nx >= width - 1 || nz < 1 || nz >= depth - 1) continue;
          if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1) {
            const y = c.heights[nz * width + nx];
            grid.tiles.set(tileKey(nx, y, nz), { x: nx, y, z: nz, tileId: 'road_cross', rotY: 0 });
          } else if (Math.abs(dx) + Math.abs(dz) <= 2) {
            highway[nz * width + nx] = 1;
          }
        }
      }
    }
  }

  const blocked = new Uint8Array(width * depth);
  for (let i = 0; i < blocked.length; i++) {
    if (c.protectedWalkable[i] === 1) blocked[i] = 1;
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
    if (c.protectedWalkable[idx] === 1 || highway[idx] === 1) continue;
    if (c.owners[idx] !== 0) continue;
    if (tooCloseToZone(ctx, ox, oz)) continue;
    const y = c.heights[idx];
    grid.tiles.set(tileKey(ox, y, oz), { x: ox, y, z: oz, tileId: 'obstacle', rotY: ctx.rng.int(0, 1) });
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
  const { grid, c, params } = ctx;
  const { width, depth } = grid;
  ctx.plantScatter = 0;

  const center = new Uint8Array(width * depth);
  for (let i = 0; i < center.length; i++) {
    if (c.roadMask[i] === 1) center[i] = 1;
  }
  const dist = distanceField(center, width, depth);

  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const idx = z * width + x;
      if (dist[idx] < 0.5) continue;
      const y = c.heights[idx];
      if (dist[idx] <= 2.2 && dist[idx] >= 1.5) {
        // Tower pad right beside the lane.
        if (decor(ctx, x, y, z, SALT_WALL) < 0.35) {
          grid.tiles.set(tileKey(x, y, z), { x, y, z, tileId: 'tower_pad', rotY: 0 });
        }
      } else if (dist[idx] <= 3.4 && dist[idx] >= 2.4) {
        // Broken channel wall.
        if (decor(ctx, x, y, z, SALT_WALL) < 0.3) {
          grid.tiles.set(tileKey(x, y, z), { x, y, z, tileId: 'wall', rotY: ctx.rng.int(0, 1) });
        }
      } else if (dist[idx] > 4.5 && decor(ctx, x, y, z, SALT_WALL) < params.density * 0.25) {
        // Sparse ruins in the open ground behind the channel.
        grid.tiles.set(tileKey(x, y, z), { x, y, z, tileId: 'obstacle', rotY: ctx.rng.int(0, 3) });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Open survival field (Salt Works)
// ---------------------------------------------------------------------------

function buildOpenSurvivalField(ctx: GenCtx): void {
  const { grid, c, params } = ctx;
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
      if (c.protectedWalkable[idx] === 1) continue;
      const y = c.heights[idx];
      if (grid.tiles.has(tileKey(x, y, z))) continue;
      const tall = decor(ctx, x, y, z, SALT_WALL) < 0.3;
      grid.tiles.set(tileKey(x, y, z), {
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
    placeWall(ctx, i, 0);
    placeWall(ctx, i, depth - 1);
  }
  for (let j = 0; j < depth; j++) {
    if (j % 5 === 0) continue;
    placeWall(ctx, 0, j);
    placeWall(ctx, width - 1, j);
  }

  // Supply crates out in the open.
  const crateTarget = Math.round(width * depth * 0.006);
  for (let i = 0; i < crateTarget; i++) {
    const x = ctx.rng.int(2, width - 3);
    const z = ctx.rng.int(2, depth - 3);
    const idx = z * width + x;
    if (c.protectedWalkable[idx] === 1) continue;
    const y = c.heights[idx];
    if (grid.tiles.has(tileKey(x, y, z))) continue;
    ctx.crates.push({ x: x + 0.5, y, z: z + 0.5 });
  }
}

function placeWall(ctx: GenCtx, x: number, z: number): void {
  const { grid, c } = ctx;
  const idx = z * grid.width + x;
  const y = c.heights[idx];
  grid.tiles.set(tileKey(x, y, z), { x, y, z, tileId: 'wall', rotY: 0 });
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
    const x = ctx.rng.int(1, Math.max(1, width - w - 1));
    const z = ctx.rng.int(1, Math.max(1, depth - d - 1));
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
// Roof details
// ---------------------------------------------------------------------------

/**
 * The pieces that stand on a roof.
 *
 * A dome is a single cap that rests on the roof deck; it never stacks a
 * second cap above the first. A railing guards a roof edge that drops away
 * sharply, and it stands on the deck rather than floating over it.
 */
function addRoofDetails(ctx: GenCtx): void {
  const { grid, c, params } = ctx;
  for (const plot of ctx.plots) {
    if (params.domes > 0 && decor(ctx, plot.hx, 5, plot.hz, SALT_DOME) <= 0.18 * params.domes) {
      const cx = plot.x + Math.floor((plot.w - 1) / 2);
      const cz = plot.z + Math.floor((plot.d - 1) / 2);
      const idx = cz * grid.width + cx;
      const y = c.heights[idx];
      if (!grid.tiles.has(tileKey(cx, y, cz))) {
        grid.tiles.set(tileKey(cx, y, cz), { x: cx, y, z: cz, tileId: 'roof_slab', rotY: 0 });
      }
    }
    if (params.railings <= 0) continue;
    for (let dz = 0; dz < plot.d; dz++) {
      for (let dx = 0; dx < plot.w; dx++) {
        const cx = plot.x + dx;
        const cz = plot.z + dz;
        const faces = outwardFaces(plot, dx, dz);
        if (faces.length === 0) continue;
        const idx = cz * grid.width + cx;
        const y = c.heights[idx];
        let bestFace = faces[0];
        let bestDrop = Number.NEGATIVE_INFINITY;
        for (const f of faces) {
          const drop = dropBeyond(ctx, cx, cz, f, y);
          if (drop > bestDrop) {
            bestDrop = drop;
            bestFace = f;
          }
        }
        if (bestDrop < 2) continue;
        if (decor(ctx, plot.hx + dx, y, plot.hz + dz, SALT_RAILING) > 0.45 * params.railings) {
          continue;
        }
        if (grid.tiles.has(tileKey(cx, y, cz))) continue;
        grid.tiles.set(tileKey(cx, y, cz), {
          x: cx,
          y,
          z: cz,
          tileId: 'railing',
          rotY: (bestFace + 2) % 4,
        });
      }
    }
  }
}

/** How far the ground falls away from a cell in one direction. */
function dropBeyond(ctx: GenCtx, cx: number, cz: number, face: number, topY: number): number {
  const { grid, c } = ctx;
  const nx = cx + FACE_DX[face];
  const nz = cz + FACE_DZ[face];
  if (nx < 0 || nx >= grid.width || nz < 0 || nz >= grid.depth) return 99;
  return topY - c.heights[nz * grid.width + nx];
}

/**
 * The stairs that climb the market's avenues.
 *
 * Every terrace jump on an avenue gets a flight, so the market can always be
 * walked up from the street.
 */
function placeMarketStairs(ctx: GenCtx): void {
  const { grid, c } = ctx;
  const { width, depth } = grid;
  const leftAx = Math.max(3, Math.round(width * 0.19));
  const midAx = Math.round(width * 0.5);
  const rightAx = Math.min(width - 4, Math.round(width * 0.78));
  const streetCols = [leftAx, leftAx + 1, midAx - 1, midAx, rightAx, rightAx + 1];
  for (const x of streetCols) {
    if (x <= 0 || x >= width - 1) continue;
    for (let z = 2; z < depth - 1; z++) {
      const idx = z * width + x;
      if (c.heights[idx - width] <= c.heights[idx]) continue;
      tryStair(ctx, x, z, DIR_NORTH);
    }
  }
}

// ---------------------------------------------------------------------------
// Alleys
// ---------------------------------------------------------------------------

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

function carveZoneClearings(ctx: GenCtx): void {
  const { grid, c } = ctx;
  for (const zDef of ctx.place.zones) {
    // Keep the summit's raised platform intact.
    if (zDef.kind === 'summit') continue;
    const r = Math.max(1, Math.floor(zDef.radius));
    const cx = Math.round(zDef.x);
    const cz = Math.round(zDef.z);
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const x = cx + dx;
        const z = cz + dz;
        if (x < 0 || x >= grid.width || z < 0 || z >= grid.depth) continue;
        const idx = z * grid.width + x;
        const road = grid.tiles.get(tileKey(x, c.heights[idx], z));
        const isRoad = road?.tileId === 'road_cross' || road?.tileId === 'road_straight';
        // The clearing is cut back to the bare ground.
        for (let y = c.terrain[idx]; y < grid.maxHeight + 4; y++) {
          grid.tiles.delete(tileKey(x, y, z));
        }
        c.heights[idx] = c.terrain[idx];
        c.owners[idx] = 0;
        // The road stays, it only follows the ground down.
        if (isRoad && road) {
          grid.tiles.set(tileKey(x, c.terrain[idx], z), road);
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
