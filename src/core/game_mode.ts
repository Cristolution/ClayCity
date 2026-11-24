import type {
  CameraMode,
  EngineEvent,
  GameModeManifest,
  InputCommand,
  TilePlacement,
  Vec3,
} from './types.ts';
import type { WorldState } from './world.ts';

export interface GameContext {
  world: WorldState;
  playerCharacterId: string;
  accentColor: string;
  getInput(): InputCommand;
  setCameraMode(mode: CameraMode): void;
  getBestTime(key: string): number | null;
  saveBestTime(key: string, seconds: number): void;
  findSafeGroundY(x: number, z: number): number;
  findNearestNavStep(from: Vec3, to: Vec3): Vec3 | null;
  raycastTile(origin: Vec3, dir: Vec3, maxDist: number): {
    hit: boolean;
    dist?: number;
    point?: Vec3;
    tile?: TilePlacement;
    placePos?: Vec3;
    normal?: Vec3;
  };
}

export interface GameMode {
  readonly manifest: GameModeManifest;
  init(ctx: GameContext): void;
  update(dt: number, ctx: GameContext): void;
  onEvent(event: EngineEvent, ctx: GameContext): void;
  dispose(ctx: GameContext): void;
}
