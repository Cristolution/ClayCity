// Core engine-agnostic types for Clay Engine (zero Three.js or DOM imports)

export type Vec2 = { x: number; y: number };
export type Vec3 = { x: number; y: number; z: number };

export type CameraMode = 'overview' | 'isometric' | 'third_person' | 'first_person';

export type InputProfileId =
  | 'parkour'
  | 'shooter'
  | 'racing'
  | 'vehicle'
  | 'creative'
  | 'rts'
  | 'topdown'
  | 'towerDefense';

export type HudWidgetId =
  | 'debug_line'
  | 'minimap'
  | 'timer'
  | 'objective_marker'
  | 'health'
  | 'ammo'
  | 'moves_bar'
  | 'scoreboard'
  | 'resources'
  | 'wave_counter'
  | 'wanted_level'
  | 'lap_counter'
  | 'build_palette'
  | 'round_banner'
  | 'rts_panel'
  | 'crosshair';

export type FaceDir = 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz';

export interface TileSockets {
  px: string;
  nx: string;
  py: string;
  ny: string;
  pz: string;
  nz: string;
}

export type CollisionShape =
  | 'solid'
  | 'none'
  | 'stairs'
  | 'arch'
  | 'ladder'
  | 'low_wall'
  | 'slab';

export interface TileDefinition {
  id: string;
  name: string;
  description: string;
  meshKind:
    | 'block'
    | 'window_block'
    | 'door_block'
    | 'arch'
    | 'stairs'
    | 'ladder'
    | 'railing'
    | 'roof_slab'
    | 'ground'
    | 'road_straight'
    | 'road_corner'
    | 'road_t'
    | 'road_cross'
    | 'wall'
    | 'tower_pad'
    | 'obstacle';
  sockets: TileSockets;
  collision: CollisionShape;
  walkableTop: boolean;
  climbable: boolean;
  tags: string[];
  weight: number;
  starterCreative?: boolean;
}

export interface CharacterDefinition {
  id: string;
  name: string;
  description: string;
  sourceHint: string;
  archetype: 'runner' | 'astronaut' | 'knight' | 'robot';
  speedScale: number;
  jumpScale: number;
  maxHealth: number;
  defaultMoves: string[];
  proportions: {
    torsoWidth: number;
    torsoHeight: number;
    headScale: number;
    limbWidth: number;
  };
}

export interface VehicleDefinition {
  id: string;
  name: string;
  description: string;
  kind: 'motorcycle' | 'car' | 'tank' | 'plane' | 'ship';
  dimensions: Vec3;
  maxSpeed: number;
  acceleration: number;
  turnSpeed: number;
  driftGrip: number;
  boostMultiplier: number;
  maxHealth: number;
  seats: number;
  cameraDistance: number;
  hasTurret?: boolean;
  futureSeam?: boolean;
}

export interface GearDefinition {
  id: string;
  name: string;
  description: string;
  slot: 'primary' | 'secondary' | 'melee' | 'utility';
  behaviour: 'hitscan' | 'projectile' | 'melee' | 'thrown_bomb';
  damage: number;
  fireRate: number; // shots per second
  range: number;
  spread: number;
  pellets: number;
  magSize: number;
  reloadTime: number;
  projectileSpeed: number;
  ricochetBounces?: number;
  splashRadius?: number;
}

export interface MoveDefinition {
  id: string;
  name: string;
  description: string;
  kind:
    | 'front_flip'
    | 'back_flip'
    | 'slide'
    | 'roll'
    | 'dive'
    | 'parkour_vault'
    | 'melee_swing'
    | 'emote_wave'
    | 'air_dash'
    | 'double_jump';
  duration: number;
  cooldown: number;
  forwardImpulse: number;
  upImpulse: number;
  invulnerable: boolean;
  hotkeyHint: string;
}

export type HeightProfile = 'flat' | 'terraced' | 'hillside' | 'canal' | 'ring';

export interface GeneratorPreset {
  id: string;
  name: string;
  description: string;
  algorithm: 'wfc' | 'markov' | 'hybrid' | 'flat';
  gridWidth: number;
  gridDepth: number;
  maxHeight: number;
  heightProfile: HeightProfile;
  buildingDensity: number;
  roadDensity: number;
  stairFrequency: number;
  crateDensity: number;
  symmetric: boolean;
}

export type ZoneKind =
  | 'spawn_a'
  | 'spawn_b'
  | 'zone_a'
  | 'zone_b'
  | 'escape'
  | 'checkpoint'
  | 'base'
  | 'enemy_spawn'
  | 'flag_a'
  | 'flag_b'
  | 'summit';

export interface ZoneDef {
  id: string;
  kind: ZoneKind;
  label: string;
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface TilePlacement {
  x: number;
  y: number;
  z: number;
  tileId: string;
  rotY: number; // 0, 1, 2, 3 (multiples of 90 deg)
}

export interface PlaceDefinition {
  id: string;
  name: string;
  subtitle: string;
  description: string;
  generatorId: string;
  defaultSeed: number;
  gridWidth: number;
  gridDepth: number;
  heightProfile: HeightProfile;
  openWorld?: boolean;
  zones: ZoneDef[];
  paths: Vec2[][];
  overrides: TilePlacement[];
  recommendedModes: string[];
}

export interface GameModeManifest {
  id: string;
  name: string;
  category: 'Sandbox' | 'Movement' | 'Action' | 'Strategy' | 'Shooter';
  summary: string;
  defaultPlaceId: string;
  defaultCharacterId: string;
  defaultGearIds: string[];
  defaultCamera: CameraMode;
  allowedCameras: CameraMode[];
  inputProfile: InputProfileId;
  hudWidgets: HudWidgetId[];
  allowCreativeBuild?: boolean;
}

export interface InputProfileConfig {
  id: InputProfileId;
  name: string;
  pointerLockRecommended: boolean;
  cameraRelativeMove: boolean;
  bindings: Record<string, string>;
}

export type TeamId = 'neutral' | 'blue' | 'red' | 'police' | 'creeps';

export type AIRole =
  | 'none'
  | 'police_chaser'
  | 'patrol'
  | 'defender'
  | 'attacker'
  | 'td_creep'
  | 'rts_worker'
  | 'rts_soldier'
  | 'rts_tank'
  | 'racer'
  | 'enemy_tank'
  | 'gladiator';

export type ActionName =
  | 'moveForward'
  | 'moveBackward'
  | 'moveLeft'
  | 'moveRight'
  | 'jump'
  | 'sprint'
  | 'crouch'
  | 'fire'
  | 'aim'
  | 'reload'
  | 'interact'
  | 'cameraRotateLeft'
  | 'cameraRotateRight'
  | 'move1'
  | 'move2'
  | 'move3'
  | 'cameraCycle'
  | 'pause'
  | 'placeTile'
  | 'removeTile'
  | 'rotateTile';

export interface InputCommand {
  moveX: number; // -1..1
  moveZ: number; // -1..1
  /** Camera pan intent, -1..1. Separate from the move intent so an RTS can
   *  pan with WASD while keeping S free for the Stop order. */
  panX?: number;
  panZ?: number;
  lookDeltaX: number;
  lookDeltaY: number;
  cameraYaw: number;
  cameraPitch: number;
  jumpPressed: boolean;
  jumpHeld: boolean;
  sprintHeld: boolean;
  crouchHeld: boolean;
  firePressed: boolean;
  fireHeld: boolean;
  aimHeld: boolean;
  reloadPressed: boolean;
  interactPressed: boolean;
  moveAbilitySlot: number; // 0 = none, 1..3
  weaponSlot?: number; // 0 = none, 1..4 direct, 9 = cycle next
  pointerNdcX: number;
  pointerNdcY: number;
  selectClick: boolean;
  commandClick: boolean;
  worldRayOrigin?: Vec3;
  worldRayDir?: Vec3;

  // --- Mode-specific orders -------------------------------------------------
  // These follow the conventions players already know from the genre they are
  // playing: Command & Conquer style unit orders, arcade racing, and the
  // top-down builders. Each mode reads the ones that apply to it and ignores
  // the rest, so one input layer serves every mode.

  /** RTS: issue an attack-move order at the pointer. */
  attackMovePressed?: boolean;
  /** RTS: stop the current selection where it stands. */
  stopPressed?: boolean;
  /** RTS: hold position; the units will not chase. */
  holdPositionPressed?: boolean;
  /** RTS: guard; the units hold their ground and return fire. */
  guardPressed?: boolean;
  /** RTS: centre the camera on the current selection. */
  centreSelectionPressed?: boolean;
  /** RTS: select every controllable unit. */
  selectAllPressed?: boolean;
  /** RTS: destroy the current selection. */
  destroySelectionPressed?: boolean;
  /** RTS: control-group slot requested, 1..9. Zero means none. */
  groupSlot?: number;
  /** RTS: the group slot was assigned rather than recalled. */
  groupAssign?: boolean;
  /** RTS: the group slot was recalled by pressing it twice in a row. */
  groupCycle?: boolean;
  /** The order under the pointer should be queued rather than replacing the last. */
  queueOrder?: boolean;
  /** Shift is held. */
  shiftHeld?: boolean;
  /** Ctrl is held. */
  ctrlHeld?: boolean;
  /** A selection drag is in progress. */
  dragging?: boolean;
  /** Corners of the selection rectangle, in normalised device coordinates. */
  dragStartNdcX?: number;
  dragStartNdcY?: number;
  dragEndNdcX?: number;
  dragEndNdcY?: number;
  /** A double click, which conventionally selects every unit of that type. */
  doubleClickPressed?: boolean;
  /** Racing: the drift key is held. */
  driftHeld?: boolean;
  /** Tower defence: the wave was called early. */
  startWavePressed?: boolean;
  /** Tower defence: the pointed-at tower was upgraded. */
  upgradePressed?: boolean;
}

/**
 * Whether an actor is under normal control or running a scripted traversal.
 * 'scripted' means the controller has handed the body to the move system and
 * will ignore ordinary input until the move completes.
 */
export type MovePhase = 'free' | 'scripted';

/**
 * The scripted traversals the character controller can run.
 * 'mantle' pulls the body up onto a ledge, 'climb_up' pulls up while hanging,
 * and the 'ladder_*' moves mount and dismount a ladder.
 */
export type TraversalKind =
  | 'mantle'
  | 'hang'
  | 'climb_up'
  | 'to_hang'
  | 'drop_to_hang'
  | 'to_ladder'
  | 'ladder_down_on'
  | 'ladder_top_off';

export interface ActorState {
  id: string;
  isPlayer: boolean;
  characterId: string;
  team: TeamId;
  aiRole: AIRole;
  position: Vec3;
  velocity: Vec3;
  yaw: number;
  pitch: number;
  grounded: boolean;
  coyoteTimer: number;
  jumpBufferTimer: number;
  crouching: boolean;
  sprinting: boolean;
  climbing: boolean;
  mantlingTimer: number;
  mantleTargetY: number;
  activeMoveId: string | null;
  activeMoveTimer: number;
  moveCooldowns: Record<string, number>;
  health: number;
  maxHealth: number;
  gearIds: string[];
  activeGearIndex: number;
  ammoInMag: number;
  reloadingTimer: number;
  fireCooldown: number;
  vehicleId: string | null;
  selected?: boolean;
  alive: boolean;
  respawnTimer: number;
  aiTargetPos?: Vec3;
  aiPath?: Vec2[];
  aiStateTimer: number;
  aiBurstTimer?: number;
  /** True while the actor is in its firing burst rather than its pause. */
  aiBurstFiring?: boolean;
  aiSpawnGrace?: number;
  aiStuckTimer?: number;
  aiLastPos?: Vec3;
  aiSidestepDir?: number;
  doubleJumpUsed?: boolean;
  recoilPitch?: number;
  recoilYaw?: number;
  adsBlend?: number;
  hasFlagTeam?: TeamId | null;
  kills: number;
  deaths: number;

  // --- Render interpolation -------------------------------------------------
  // The simulation runs on a fixed 60 Hz step while the display may run faster.
  // These hold the transform from the *start* of the current step so the
  // renderer can draw the actor at `lerp(prev, current, alpha)` and remove
  // the judder that a 60 Hz world on a 144 Hz screen would otherwise show.
  /** Position at the start of the current simulation step. */
  prevPosition: Vec3;
  /** Yaw at the start of the current simulation step. */
  prevYaw: number;

  // --- Scripted traversal move ----------------------------------------------
  // One primitive covers every scripted traversal (mantle, hang, climb-up,
  // ladder mount/dismount). Vertical and horizontal are eased over different
  // windows of the same normalised time, so the body goes up first and then
  // forwards instead of sliding diagonally.
  /** 'free' under normal control, 'scripted' while a traversal is running. */
  movePhase: MovePhase;
  /** Which traversal is running. */
  moveKind: string;
  /** Elapsed seconds in the current scripted move. */
  moveT: number;
  /** Total duration of the current scripted move, in seconds. */
  moveTime: number;
  /** Where the move started. */
  moveFrom: Vec3;
  /** Where the move ends. */
  moveTo: Vec3;
  /** Normalised time window over which the vertical component eases, [start, end]. */
  moveVRange: [number, number];
  /** Normalised time window over which the horizontal component eases, [start, end]. */
  moveHRange: [number, number];
  /** Parabolic bump added at the midpoint of the move, in metres. */
  moveArc: number;
  /** Total metres climbed along the current ladder; drives the climb animation cadence. */
  ladderTravel: number;
  /** Seconds of landing stagger left; scales the movement target while positive. */
  landStun: number;
  /** Peak height reached since leaving the ground; scales the landing impact. */
  airPeak: number;
  /**
   * Strength of the most recent landing, in [0, 1]. Decays every simulation
   * step. The camera reads it to dip on a hard landing; the character rig
   * reads it to compress on impact.
   */
  landImpact: number;
}

export interface VehicleState {
  id: string;
  vehicleDefId: string;
  position: Vec3;
  velocity: Vec3;
  yaw: number;
  turretYaw: number;
  speed: number;
  steering: number;
  boostFuel: number;
  boosting: boolean;
  health: number;
  maxHealth: number;
  driverActorId: string | null;
  team: TeamId;
  aiRole: AIRole;
  aiWaypointIndex: number;
  lap: number;
  nextCheckpoint: number;
  /** Position at the start of the current simulation step (render interpolation). */
  prevPosition: Vec3;
  /** Yaw at the start of the current simulation step (render interpolation). */
  prevYaw: number;
  fireCooldown: number;
  selected?: boolean;
  aiTargetPos?: Vec3;
  aiPath?: Vec2[];
  aiStateTimer?: number;
  aiStuckTimer?: number;
  aiLastPos?: Vec3;
  aiFireGrace?: number;
}

export interface ProjectileState {
  id: string;
  ownerId: string;
  team: TeamId;
  position: Vec3;
  velocity: Vec3;
  damage: number;
  ttl: number;
  bouncesLeft: number;
  splashRadius: number;
  isBomb?: boolean;
}

export type RtsBuildingKind = 'hq' | 'supply_center' | 'barracks' | 'war_factory' | 'turret';
export interface PropState {
  id: string;
  kind:
    | 'crate'
    | 'flag'
    | 'bomb_planted'
    | 'checkpoint'
    | 'tower'
    | 'resource'
    | 'hazard'
    | RtsBuildingKind;
  position: Vec3;
  team?: TeamId;
  active: boolean;
  value: number;
  maxHealth?: number;
  timer?: number;
  level?: number;
  cooldown?: number;
  yaw?: number;
  /**
   * The direction a piece's turning head should face. A turret that does not
   * track is half a turret, so the mode that owns the piece sets this each
   * frame and the renderer turns the head.
   */
  aimYaw?: number;
}

export interface WorldTileGrid {
  width: number;
  depth: number;
  maxHeight: number;
  originX: number;
  originZ: number;
  openWorld: boolean;
  tiles: Map<string, TilePlacement>;
}

export interface SavedPlaceFile {
  version: 1;
  id?: string;
  name: string;
  savedAt?: number;
  generatorId: string;
  seed: number;
  gridWidth: number;
  gridDepth: number;
  heightProfile: HeightProfile;
  openWorld: boolean;
  zones: ZoneDef[];
  paths: Vec2[][];
  overrides: TilePlacement[];
}

export interface WorldObjective {
  label: string;
  position: Vec3;
  active: boolean;
}

export interface ModeHudSnapshot {
  timerSeconds?: number;
  bestTimeSeconds?: number | null;
  scoreBlue?: number;
  scoreRed?: number;
  roundNumber?: number;
  roundPhase?: string;
  waveNumber?: number;
  totalWaves?: number;
  resources?: number;
  baseHealth?: number;
  wantedLevel?: number;
  lap?: number;
  totalLaps?: number;
  positionRank?: number;
  totalRacers?: number;
  boostPct?: number;
  statusBanner?: string | null;
  subStatus?: string | null;
  selectedCount?: number;
  rtsBuildKind?: RtsBuildingKind | null;
  hasBarracks?: boolean;
  hasWarFactory?: boolean;
  hasSupplyCenter?: boolean;
  blueHqHp?: number;
  blueHqMaxHp?: number;
  enemyHqHp?: number;
  enemyHqMaxHp?: number;
  hitmarkerTimer?: number;
  hitmarkerCrit?: boolean;
  damageIndicatorTimer?: number;
  damageDirAngle?: number;
  crosshairSpread?: number;
  killFeedText?: string | null;
  killFeedTimer?: number;
  objective?: WorldObjective | null;
  extraObjectives?: WorldObjective[];
}

export interface EngineEvent {
  type: string;
  payload?: Record<string, unknown>;
}
