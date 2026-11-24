import type { GameMode } from '../core/game_mode.ts';
import { BombGameMode } from './bomb/index.ts';
import { CreativeGameMode } from './creative/index.ts';
import { CtfGameMode } from './ctf/index.ts';
import { EscapeGameMode } from './escape/index.ts';
import { GladiatorGameMode } from './gladiator/index.ts';
import { ParkourGameMode } from './parkour/index.ts';
import { RacingGameMode } from './racing/index.ts';
import { RtsGameMode } from './rts/index.ts';
import { SurvivalGameMode } from './survival/index.ts';
import { TankGameMode } from './tank/index.ts';
import { TdmGameMode } from './tdm/index.ts';
import { TowerDefenseGameMode } from './tower_defense/index.ts';

export function createGameMode(gameId: string): GameMode {
  switch (gameId) {
    case 'creative':
      return new CreativeGameMode();
    case 'parkour':
      return new ParkourGameMode();
    case 'escape':
      return new EscapeGameMode();
    case 'racing':
      return new RacingGameMode();
    case 'tower_defense':
      return new TowerDefenseGameMode();
    case 'rts':
      return new RtsGameMode();
    case 'tdm':
      return new TdmGameMode();
    case 'ctf':
      return new CtfGameMode();
    case 'bomb':
      return new BombGameMode();
    case 'tank':
      return new TankGameMode();
    case 'survival':
      return new SurvivalGameMode();
    case 'gladiator':
      return new GladiatorGameMode();
    default:
      return new CreativeGameMode();
  }
}
