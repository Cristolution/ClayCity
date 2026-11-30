import { EventBus } from './events.ts';
import { SeededRNG } from './rng.ts';
import { tileKey } from './serialization.ts';
import type {
  ActorState,
  AIRole,
  ModeHudSnapshot,
  ProjectileState,
  PropState,
  TeamId,
  TilePlacement,
  Vec2,
  Vec3,
  VehicleState,
  WorldTileGrid,
  ZoneDef,
} from './types.ts';
import type { DataRegistry } from './data_registry.ts';

/* ------------------------------------------------------------------ tile index */

/**
 * The tile grid is probed millions of times a second: every ray step, every
 * support probe, every collision box. A string key costs three number
 * conversions and a concatenation per lookup, so the grid carries a packed
 * integer index alongside the string map.
 *
 * The packed key covers x,z in [-4096, 4095] and y in [-2048, 2047]. That
 * keeps the value below 2^38, so it is still an exact integer as a double.
 */
const TILE_XZ_BIAS = 4096;
const TILE_XZ_SPAN = 8192;
const TILE_Y_BIAS = 2048;
const TILE_Y_SPAN = 4096;

export function packTileKey(x: number, y: number, z: number): number {
  return (
    ((x + TILE_XZ_BIAS) * TILE_XZ_SPAN + (z + TILE_XZ_BIAS)) * TILE_Y_SPAN +
    (y + TILE_Y_BIAS)
  );
}

/** True when a coordinate fits the packed key's range. */
export function tileKeyFitsPacked(x: number, y: number, z: number): boolean {
  return (
    x >= -TILE_XZ_BIAS &&
    x < TILE_XZ_BIAS &&
    z >= -TILE_XZ_BIAS &&
    z < TILE_XZ_BIAS &&
    y >= -TILE_Y_BIAS &&
    y < TILE_Y_BIAS
  );
}

/**
 * The tile map, with a packed integer index kept in step with it.
 *
 * The index lives inside the map rather than beside it because the
 * generators, the editor and the place loader all write straight into
 * `grid.tiles`; an index maintained by the callers that happen to use
 * `WorldState.setTile` would drift away from the map the moment one of them
 * touched a tile directly.
 *
 * The packed key is taken from the *string key* rather than from the
 * placement, because a placement's own x/y/z are not always the cell it is
 * filed under — the generator moves a road tile down to the new terrain
 * height while keeping the old placement.
 */
export class TileMap extends Map<string, TilePlacement> {
  /** Same entries as the map itself, keyed by a packed integer. */
  readonly packed = new Map<number, TilePlacement>();
  /** Set when a key could not be parsed, so the packed index cannot be trusted. */
  hasUnpackedKey = false;

  constructor(entries?: Iterable<readonly [string, TilePlacement]> | null) {
    // The entries are copied in by hand: `super(entries)` would call the
    // overridden `set` before the packed index exists.
    super();
    if (entries) {
      for (const [key, placement] of entries) {
        Map.prototype.set.call(this, key, placement);
        this.indexKey(key, placement);
      }
    }
  }

  override set(key: string, placement: TilePlacement): this {
    Map.prototype.set.call(this, key, placement);
    this.indexKey(key, placement);
    return this;
  }

  override delete(key: string): boolean {
    const packed = this.packedKey(key);
    if (packed !== null) this.packed.delete(packed);
    return super.delete(key);
  }

  override clear(): void {
    super.clear();
    this.packed.clear();
    this.hasUnpackedKey = false;
  }

  private indexKey(key: string, placement: TilePlacement): void {
    const packed = this.packedKey(key);
    if (packed === null) {
      this.hasUnpackedKey = true;
      return;
    }
    this.packed.set(packed, placement);
  }

  private packedKey(key: string): number | null {
    const first = key.indexOf(',');
    if (first < 0) return null;
    const second = key.indexOf(',', first + 1);
    if (second < 0) return null;
    const x = Number(key.slice(0, first));
    const y = Number(key.slice(first + 1, second));
    const z = Number(key.slice(second + 1));
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) return null;
    if (!tileKeyFitsPacked(x, y, z)) return null;
    return packTileKey(x, y, z);
  }
}

/* ---------------------------------------------------------------- spatial hash */

/** Which kind of entity a hash item is. */
export const HASH_ACTOR = 0;
export const HASH_VEHICLE = 1;
export const HASH_PROP = 2;

/** The narrowest a hash cell is allowed to be, in metres. */
const HASH_CELL_SIZE = 2;

/** The widest a hash cell is allowed to be, in metres. */
const HASH_MAX_CELL_SIZE = 8;

/**
 * How far an entity can have moved since the hash was built.
 *
 * The hash is built once per simulation step, but the entities in it keep
 * moving while the step runs. A query therefore looks a little wider than
 * the radius it wants, or an entity that has just crossed a cell border
 * would be missed.
 */
const HASH_DRIFT = 1.5;

/** The most cells the grid may have before the cell size grows instead. */
const HASH_MAX_CELLS = 16384;

/**
 * A uniform grid over the actors, vehicles and props.
 *
 * The per-frame "what is near me" searches were quadratic: every AI looked
 * at every actor, every projectile looked at every entity. The hash turns
 * those into a handful of cell lookups.
 *
 * The grid is dense and typed rather than a map of arrays, because the
 * searches are short and frequent: an array index costs a fraction of a map
 * lookup. It is rebuilt once per simulation step, and the entities it holds
 * are read live, so a query returns a superset of what is asked for and the
 * caller still does the exact test.
 */
export class SpatialHash {
  /** The items, grouped by cell. */
  private itemKind = new Uint8Array(0);
  private itemIndex = new Int32Array(0);
  /** The first item of each cell. */
  private cellStart = new Int32Array(0);
  /** How many items each cell holds. */
  private cellCount = new Int32Array(0);
  /** The cells that were touched by the last build, so they can be cleared. */
  private usedCells = new Int32Array(0);
  private usedCount = 0;
  /** Where the next item of each cell is written during the build. */
  private cursor = new Int32Array(0);

  private cols = 0;
  private rows = 0;
  private minX = 0;
  private minZ = 0;
  private cellSize = HASH_CELL_SIZE;

  /** The result of the last query. */
  resultKind = new Uint8Array(0);
  resultIndex = new Int32Array(0);

  private tick = -1;
  private elapsed = -1;
  private actorCount = -1;
  private vehicleCount = -1;
  private propCount = -1;
  private lastActorIndex = -1;
  private lastVehicleIndex = -1;

  /**
   * Rebuilds the hash if the world has moved on since it was built.
   *
   * `actor` and `vehicle` are the things being stepped. They are used to
   * notice the start of a new pass over the actors when the world is stepped
   * directly rather than through the frame loop, where the frame counter
   * does not move.
   */
  refresh(world: WorldState, actor?: ActorState, vehicle?: VehicleState): void {
    if (
      this.tick !== world.tickCount ||
      this.elapsed !== world.elapsedTime ||
      this.actorCount !== world.actors.length ||
      this.vehicleCount !== world.vehicles.length ||
      this.propCount !== world.props.length
    ) {
      this.rebuild(world);
      return;
    }
    if (actor) this.noteActor(world, actor);
    else if (vehicle) this.noteVehicle(world, vehicle);
  }

  private noteActor(world: WorldState, actor: ActorState): void {
    const actors = world.actors;
    if (
      this.lastActorIndex >= 0 &&
      this.lastActorIndex + 1 < actors.length &&
      actors[this.lastActorIndex + 1] === actor
    ) {
      this.lastActorIndex += 1;
      return;
    }
    const index = actors.indexOf(actor);
    if (index <= this.lastActorIndex) {
      // A new pass over the actors: the world has moved on since the last one.
      this.rebuild(world);
    }
    this.lastActorIndex = index;
  }

  private noteVehicle(world: WorldState, vehicle: VehicleState): void {
    const vehicles = world.vehicles;
    if (
      this.lastVehicleIndex >= 0 &&
      this.lastVehicleIndex + 1 < vehicles.length &&
      vehicles[this.lastVehicleIndex + 1] === vehicle
    ) {
      this.lastVehicleIndex += 1;
      return;
    }
    const index = vehicles.indexOf(vehicle);
    if (index <= this.lastVehicleIndex) {
      this.rebuild(world);
    }
    this.lastVehicleIndex = index;
  }

  /** Rebuilds the grid from the world's current contents. */
  rebuild(world: WorldState): void {
    const actors = world.actors;
    const vehicles = world.vehicles;
    const props = world.props;
    const total = actors.length + vehicles.length + props.length;

    this.tick = world.tickCount;
    this.elapsed = world.elapsedTime;
    this.actorCount = actors.length;
    this.vehicleCount = vehicles.length;
    this.propCount = props.length;
    this.lastActorIndex = -1;
    this.lastVehicleIndex = -1;

    if (total === 0) {
      this.cols = 0;
      this.rows = 0;
      return;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const a of actors) {
      if (a.position.x < minX) minX = a.position.x;
      if (a.position.x > maxX) maxX = a.position.x;
      if (a.position.z < minZ) minZ = a.position.z;
      if (a.position.z > maxZ) maxZ = a.position.z;
    }
    for (const v of vehicles) {
      if (v.position.x < minX) minX = v.position.x;
      if (v.position.x > maxX) maxX = v.position.x;
      if (v.position.z < minZ) minZ = v.position.z;
      if (v.position.z > maxZ) maxZ = v.position.z;
    }
    for (const p of props) {
      if (p.position.x < minX) minX = p.position.x;
      if (p.position.x > maxX) maxX = p.position.x;
      if (p.position.z < minZ) minZ = p.position.z;
      if (p.position.z > maxZ) maxZ = p.position.z;
    }

    // The cell is sized so that it holds about one entity. A cell that is
    // too small means a search has to walk a great many of them to cover the
    // area around it, and a cell that is too big means every search is handed
    // half the world to sift through.
    const area = Math.max(1, (maxX - minX) * (maxZ - minZ));
    let cell = Math.sqrt(area / total);
    if (cell < HASH_CELL_SIZE) cell = HASH_CELL_SIZE;
    else if (cell > HASH_MAX_CELL_SIZE) cell = HASH_MAX_CELL_SIZE;
    let cols = Math.max(1, Math.ceil((maxX - minX) / cell) + 1);
    let rows = Math.max(1, Math.ceil((maxZ - minZ) / cell) + 1);
    while (cols * rows > HASH_MAX_CELLS) {
      cell *= 2;
      cols = Math.max(1, Math.ceil((maxX - minX) / cell) + 1);
      rows = Math.max(1, Math.ceil((maxZ - minZ) / cell) + 1);
    }

    this.cellSize = cell;
    this.minX = minX;
    this.minZ = minZ;
    this.cols = cols;
    this.rows = rows;

    const cells = cols * rows;
    if (this.cellCount.length < cells) {
      this.cellCount = new Int32Array(cells);
      this.cellStart = new Int32Array(cells + 1);
      this.cursor = new Int32Array(cells);
      this.usedCells = new Int32Array(Math.max(cells, total));
    }
    for (let i = 0; i < this.usedCount; i++) this.cellCount[this.usedCells[i]] = 0;
    this.usedCount = 0;

    if (this.itemKind.length < total) {
      this.itemKind = new Uint8Array(total);
      this.itemIndex = new Int32Array(total);
      this.resultKind = new Uint8Array(total);
      this.resultIndex = new Int32Array(total);
    }

    const cellIndex = (x: number, z: number): number => {
      let cx = Math.floor((x - minX) / cell);
      let cz = Math.floor((z - minZ) / cell);
      if (cx < 0) cx = 0;
      else if (cx >= cols) cx = cols - 1;
      if (cz < 0) cz = 0;
      else if (cz >= rows) cz = rows - 1;
      return cz * cols + cx;
    };

    const count = (kind: number, index: number, x: number, z: number): void => {
      const c = cellIndex(x, z);
      if (this.cellCount[c] === 0) this.usedCells[this.usedCount++] = c;
      this.cellCount[c] += 1;
    };

    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      count(HASH_ACTOR, i, a.position.x, a.position.z);
    }
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      count(HASH_VEHICLE, i, v.position.x, v.position.z);
    }
    for (let i = 0; i < props.length; i++) {
      const p = props[i];
      count(HASH_PROP, i, p.position.x, p.position.z);
    }

    // Group the items by cell with a counting sort.
    let acc = 0;
    for (let c = 0; c < cells; c++) {
      this.cellStart[c] = acc;
      this.cursor[c] = acc;
      acc += this.cellCount[c];
    }
    this.cellStart[cells] = acc;

    const scatter = (kind: number, index: number, x: number, z: number): void => {
      const at = this.cursor[cellIndex(x, z)]++;
      this.itemKind[at] = kind;
      this.itemIndex[at] = index;
    };
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      scatter(HASH_ACTOR, i, a.position.x, a.position.z);
    }
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      scatter(HASH_VEHICLE, i, v.position.x, v.position.z);
    }
    for (let i = 0; i < props.length; i++) {
      const p = props[i];
      scatter(HASH_PROP, i, p.position.x, p.position.z);
    }
  }

  /**
   * Collects everything whose cell is within `radius` of (x, z).
   *
   * The result is a superset: the entities are read live, so the caller
   * still has to make the exact test.
   */
  query(x: number, z: number, radius: number): number {
    const r = radius + HASH_DRIFT;
    return this.queryBox(x - r, z - r, x + r, z + r);
  }

  /** Collects everything whose cell is near the path of a ray. */
  queryRay(ox: number, oz: number, dx: number, dz: number, maxDist: number, radius: number): number {
    const r = radius + HASH_DRIFT;
    const ex = ox + dx * maxDist;
    const ez = oz + dz * maxDist;
    return this.queryBox(
      Math.min(ox, ex) - r,
      Math.min(oz, ez) - r,
      Math.max(ox, ex) + r,
      Math.max(oz, ez) + r,
    );
  }

  /** Collects everything whose cell is inside the given box. */
  queryBox(minX: number, minZ: number, maxX: number, maxZ: number): number {
    const kinds = this.resultKind;
    const indexes = this.resultIndex;
    let n = 0;
    if (this.cols > 0) {
      const cell = this.cellSize;
      let minCx = Math.floor((minX - this.minX) / cell);
      let maxCx = Math.floor((maxX - this.minX) / cell);
      let minCz = Math.floor((minZ - this.minZ) / cell);
      let maxCz = Math.floor((maxZ - this.minZ) / cell);
      if (minCx < 0) minCx = 0;
      if (minCz < 0) minCz = 0;
      if (maxCx > this.cols - 1) maxCx = this.cols - 1;
      if (maxCz > this.rows - 1) maxCz = this.rows - 1;
      for (let cz = minCz; cz <= maxCz; cz++) {
        const row = cz * this.cols;
        for (let cx = minCx; cx <= maxCx; cx++) {
          const c = row + cx;
          const start = this.cellStart[c];
          const end = start + this.cellCount[c];
          for (let i = start; i < end; i++) {
            kinds[n] = this.itemKind[i];
            indexes[n] = this.itemIndex[i];
            n++;
          }
        }
      }
    }
    this.resultCount = n;
    return n;
  }

  /**
   * Puts the last query's results back into the order the entities have in
   * the world, so a scan that sums over them adds them up the same way.
   */
  sortResults(): void {
    const kinds = this.resultKind;
    const indexes = this.resultIndex;
    const n = this.resultCount;
    for (let i = 1; i < n; i++) {
      const kind = kinds[i];
      const index = indexes[i];
      let j = i - 1;
      while (j >= 0 && indexes[j] > index) {
        kinds[j + 1] = kinds[j];
        indexes[j + 1] = indexes[j];
        j--;
      }
      kinds[j + 1] = kind;
      indexes[j + 1] = index;
    }
  }

  /** How many entries the last query returned. */
  resultCount = 0;
}

export class WorldState {
  readonly events = new EventBus();
  /**
   * The spatial hash over the actors, vehicles and props.
   *
   * It is rebuilt once per simulation step and shared by the AI and the
   * combat code, so the "what is near me" searches do not each walk the
   * whole world.
   */
  readonly hash = new SpatialHash();
  rng: SeededRNG;
  registry: DataRegistry;

  placeId = 'olive_press';
  placeName = 'Olive Press';
  seed = 7;

  private _grid: WorldTileGrid = {
    width: 32,
    depth: 32,
    maxHeight: 12,
    originX: 0,
    originZ: 0,
    openWorld: true,
    tiles: new TileMap(),
  };

  /**
   * The tile grid.
   *
   * Assigning a grid swaps in a different tile map, so the packed index has
   * to be rebuilt from whatever the incoming map already holds.
   */
  get grid(): WorldTileGrid {
    return this._grid;
  }

  set grid(value: WorldTileGrid) {
    this._grid = value;
    if (!(this._grid.tiles instanceof TileMap)) {
      this._grid.tiles = new TileMap(this._grid.tiles);
    }
    this.navVersion += 1;
  }

  zones: ZoneDef[] = [];
  paths: Vec2[][] = [];
  actors: ActorState[] = [];
  vehicles: VehicleState[] = [];
  projectiles: ProjectileState[] = [];
  props: PropState[] = [];

  /**
   * Road surfaces drawn as meshes rather than tiles.
   *
   * A racing circuit does not follow the tile grid — it is a smooth spline
   * that can run well outside the town's footprint — so it is drawn as a
   * ribbon mesh rather than stamped into the world as road tiles.
   */
  roadRibbons: { points: Vec3[]; width: number }[] = [];
  /** Bumped whenever `roadRibbons` changes, so the renderer knows to rebuild. */
  roadVersion = 0;

  /**
   * A path the player drew, in world coordinates.
   *
   * The racing mode turns it into a circuit and the tower defense mode turns
   * it into the creep lane, so the drawn line is the thing both modes play on
   * rather than a decoration.
   */
  customPath: Vec3[] | null = null;

  setRoadRibbons(ribbons: { points: Vec3[]; width: number }[]): void {
    this.roadRibbons = ribbons;
    this.roadVersion += 1;
  }

  setCustomPath(path: Vec3[] | null): void {
    this.customPath = path && path.length >= 2 ? path : null;
  }

  elapsedTime = 0;
  tickCount = 0;
  tilesDirty = true;

  /**
   * Bumped whenever the world gains a tile or a prop.
   *
   * The navigation grid is derived from the tiles and the buildings, so a
   * grid built against an older version is out of date. The version lets a
   * second build for the same world be a no-op without going stale when the
   * world really has changed.
   */
  navVersion = 0;

  hud: ModeHudSnapshot = {};

  private nextId = 1;

  constructor(registry: DataRegistry, seed = 7) {
    this.registry = registry;
    this.seed = seed;
    this.rng = new SeededRNG(seed);
  }

  genId(prefix: string): string {
    return `${prefix}_${this.nextId++}`;
  }

  resetDynamicEntities(seed: number): void {
    this.seed = seed;
    this.rng = new SeededRNG(seed);
    this.actors = [];
    this.vehicles = [];
    this.projectiles = [];
    this.props = [];
    this.navVersion += 1;
    this.elapsedTime = 0;
    this.tickCount = 0;
    this.hud = {};
    this.nextId = 1;
  }

  /**
   * The tile at a grid cell, found through the packed index when possible.
   *
   * Falls back to the string map for coordinates outside the packed range or
   * for a map whose keys were not in the usual `x,y,z` form.
   */
  getTileAt(x: number, y: number, z: number): TilePlacement | undefined {
    const tiles = this._grid.tiles;
    if (tiles instanceof TileMap && !tiles.hasUnpackedKey) {
      const gx = Math.round(x);
      const gy = Math.round(y);
      const gz = Math.round(z);
      if (tileKeyFitsPacked(gx, gy, gz)) {
        return tiles.packed.get(packTileKey(gx, gy, gz));
      }
    }
    return tiles.get(tileKey(x, y, z));
  }

  setTile(x: number, y: number, z: number, tileId: string, rotY = 0): void {
    const rx = Math.round(x);
    const ry = Math.round(y);
    const rz = Math.round(z);
    if (ry < 0) return;
    if (!this.grid.openWorld) {
      if (rx < 0 || rx >= this.grid.width || rz < 0 || rz >= this.grid.depth) return;
    }
    const placement: TilePlacement = { x: rx, y: ry, z: rz, tileId, rotY: ((rotY % 4) + 4) % 4 };
    this.grid.tiles.set(tileKey(rx, ry, rz), placement);
    this.tilesDirty = true;
    this.navVersion += 1;
    this.events.emit('tile:placed', { tile: placement });
  }

  removeTile(x: number, y: number, z: number): boolean {
    const key = tileKey(x, y, z);
    const existing = this.grid.tiles.get(key);
    if (!existing) return false;
    this.grid.tiles.delete(key);
    this.tilesDirty = true;
    this.navVersion += 1;
    this.events.emit('tile:removed', { tile: existing });
    return true;
  }

  spawnActor(opts: {
    id?: string;
    isPlayer: boolean;
    characterId: string;
    team: TeamId;
    aiRole: AIRole;
    position: Vec3;
    yaw?: number;
    gearIds?: string[];
  }): ActorState {
    const charDef = this.registry.getCharacter(opts.characterId) ?? this.registry.characters[0];
    const gearIds = opts.gearIds ?? [];
    const firstGear = gearIds.length > 0 ? this.registry.getGear(gearIds[0]) : undefined;
    const actor: ActorState = {
      id: opts.id ?? this.genId('actor'),
      isPlayer: opts.isPlayer,
      characterId: charDef.id,
      team: opts.team,
      aiRole: opts.aiRole,
      position: { ...opts.position },
      velocity: { x: 0, y: 0, z: 0 },
      yaw: opts.yaw ?? 0,
      pitch: 0,
      grounded: false,
      coyoteTimer: 0,
      jumpBufferTimer: 0,
      crouching: false,
      sprinting: false,
      climbing: false,
      mantlingTimer: 0,
      mantleTargetY: 0,
      activeMoveId: null,
      activeMoveTimer: 0,
      moveCooldowns: {},
      health: charDef.maxHealth,
      maxHealth: charDef.maxHealth,
      gearIds: [...gearIds],
      activeGearIndex: 0,
      ammoInMag: firstGear ? firstGear.magSize : 0,
      reloadingTimer: 0,
      fireCooldown: 0,
      vehicleId: null,
      selected: false,
      alive: true,
      respawnTimer: 0,
      aiStateTimer: 0,
      aiBurstTimer: 0.4 + this.rng.next() * 0.5,
      aiBurstFiring: true,
      aiSpawnGrace: opts.isPlayer ? 0 : 1.15,
      aiStuckTimer: 0,
      doubleJumpUsed: false,
      recoilPitch: 0,
      recoilYaw: 0,
      adsBlend: 0,
      hasFlagTeam: null,
      kills: 0,
      deaths: 0,
      prevPosition: { ...opts.position },
      prevYaw: opts.yaw ?? 0,
      movePhase: 'free',
      moveKind: '',
      moveT: 0,
      moveTime: 0,
      moveFrom: { ...opts.position },
      moveTo: { ...opts.position },
      moveVRange: [0, 1],
      moveHRange: [0, 1],
      moveArc: 0,
      ladderTravel: 0,
      landStun: 0,
      airPeak: opts.position.y,
      landImpact: 0,
    };
    this.actors.push(actor);
    return actor;
  }

  spawnVehicle(opts: {
    vehicleDefId: string;
    position: Vec3;
    yaw?: number;
    team?: TeamId;
    aiRole?: AIRole;
  }): VehicleState {
    const def = this.registry.getVehicle(opts.vehicleDefId) ?? this.registry.vehicles[0];
    const v: VehicleState = {
      id: this.genId('veh'),
      vehicleDefId: def.id,
      position: { ...opts.position },
      velocity: { x: 0, y: 0, z: 0 },
      yaw: opts.yaw ?? 0,
      turretYaw: opts.yaw ?? 0,
      speed: 0,
      steering: 0,
      boostFuel: 100,
      boosting: false,
      health: def.maxHealth,
      maxHealth: def.maxHealth,
      driverActorId: null,
      team: opts.team ?? 'neutral',
      aiRole: opts.aiRole ?? 'none',
      aiWaypointIndex: 0,
      lap: 1,
      nextCheckpoint: 0,
      fireCooldown: 0,
      selected: false,
      aiStateTimer: 0,
      aiStuckTimer: 0,
      aiFireGrace: opts.aiRole === 'enemy_tank' ? 1.6 : 0,
      prevPosition: { ...opts.position },
      prevYaw: opts.yaw ?? 0,
    };
    this.vehicles.push(v);
    return v;
  }

  /**
   * Records the current transform of every actor and vehicle as the
   * "previous" transform.
   *
   * The simulation advances in fixed 1/60 s steps while the display may run
   * faster. The renderer draws `lerp(previous, current, alpha)` so the world
   * moves at the display's rate instead of snapping between 60 Hz states.
   * Call this at the start of every simulation step.
   */
  snapshotPrevTransforms(): void {
    for (const actor of this.actors) {
      actor.prevPosition.x = actor.position.x;
      actor.prevPosition.y = actor.position.y;
      actor.prevPosition.z = actor.position.z;
      actor.prevYaw = actor.yaw;
    }
    for (const v of this.vehicles) {
      v.prevPosition.x = v.position.x;
      v.prevPosition.y = v.position.y;
      v.prevPosition.z = v.position.z;
      v.prevYaw = v.yaw;
    }
  }

  spawnProp(opts: {
    kind: PropState['kind'];
    position: Vec3;
    team?: TeamId;
    value?: number;
    maxHealth?: number;
    timer?: number;
    level?: number;
    cooldown?: number;
    yaw?: number;
  }): PropState {
    const p: PropState = {
      id: this.genId('prop'),
      kind: opts.kind,
      position: { ...opts.position },
      team: opts.team,
      active: true,
      value: opts.value ?? 1,
      maxHealth: opts.maxHealth,
      timer: opts.timer,
      level: opts.level ?? 1,
      cooldown: opts.cooldown ?? 0,
      yaw: opts.yaw ?? 0,
    };
    this.props.push(p);
    this.navVersion += 1;
    return p;
  }

  getPlayerActor(): ActorState | undefined {
    return this.actors.find((a) => a.isPlayer);
  }
}
