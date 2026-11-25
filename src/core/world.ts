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

export class WorldState {
  readonly events = new EventBus();
  rng: SeededRNG;
  registry: DataRegistry;

  placeId = 'olive_press';
  placeName = 'Olive Press';
  seed = 7;

  grid: WorldTileGrid = {
    width: 32,
    depth: 32,
    maxHeight: 12,
    originX: 0,
    originZ: 0,
    openWorld: true,
    tiles: new Map(),
  };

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
    this.elapsedTime = 0;
    this.tickCount = 0;
    this.hud = {};
    this.nextId = 1;
  }

  getTileAt(x: number, y: number, z: number): TilePlacement | undefined {
    return this.grid.tiles.get(tileKey(x, y, z));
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
    this.events.emit('tile:placed', { tile: placement });
  }

  removeTile(x: number, y: number, z: number): boolean {
    const key = tileKey(x, y, z);
    const existing = this.grid.tiles.get(key);
    if (!existing) return false;
    this.grid.tiles.delete(key);
    this.tilesDirty = true;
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
    return p;
  }

  getPlayerActor(): ActorState | undefined {
    return this.actors.find((a) => a.isPlayer);
  }
}
