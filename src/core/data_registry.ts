import tilesJson from '../../data/tiles/tiles.json';
import charactersJson from '../../data/characters/characters.json';
import vehiclesJson from '../../data/vehicles/vehicles.json';
import gearJson from '../../data/gear/gear.json';
import movesJson from '../../data/moves/moves.json';
import generatorsJson from '../../data/generators/generators.json';
import placesJson from '../../data/places/places.json';
import gamesJson from '../../data/games/games.json';
import profilesJson from '../../data/input/profiles.json';
import type {
  CharacterDefinition,
  GameModeManifest,
  GearDefinition,
  GeneratorPreset,
  InputProfileConfig,
  MoveDefinition,
  PlaceDefinition,
  TileDefinition,
  VehicleDefinition,
} from './types.ts';

export class DataRegistry {
  readonly tiles: TileDefinition[] = [];
  readonly characters: CharacterDefinition[] = [];
  readonly vehicles: VehicleDefinition[] = [];
  readonly gear: GearDefinition[] = [];
  readonly moves: MoveDefinition[] = [];
  readonly generators: GeneratorPreset[] = [];
  readonly places: PlaceDefinition[] = [];
  readonly games: GameModeManifest[] = [];
  readonly inputProfiles: InputProfileConfig[] = [];

  private tileMap = new Map<string, TileDefinition>();
  private characterMap = new Map<string, CharacterDefinition>();
  private vehicleMap = new Map<string, VehicleDefinition>();
  private gearMap = new Map<string, GearDefinition>();
  private moveMap = new Map<string, MoveDefinition>();
  private generatorMap = new Map<string, GeneratorPreset>();
  private placeMap = new Map<string, PlaceDefinition>();
  private gameMap = new Map<string, GameModeManifest>();
  private profileMap = new Map<string, InputProfileConfig>();

  constructor() {
    for (const t of tilesJson as TileDefinition[]) this.registerTile(t);
    for (const c of charactersJson as CharacterDefinition[]) {
      this.characters.push(c);
      this.characterMap.set(c.id, c);
    }
    for (const v of vehiclesJson as VehicleDefinition[]) {
      this.vehicles.push(v);
      this.vehicleMap.set(v.id, v);
    }
    for (const g of gearJson as GearDefinition[]) {
      this.gear.push(g);
      this.gearMap.set(g.id, g);
    }
    for (const m of movesJson as MoveDefinition[]) {
      this.moves.push(m);
      this.moveMap.set(m.id, m);
    }
    for (const gen of generatorsJson as GeneratorPreset[]) {
      this.generators.push(gen);
      this.generatorMap.set(gen.id, gen);
    }
    for (const p of placesJson as PlaceDefinition[]) this.registerPlace(p);
    for (const gm of gamesJson as GameModeManifest[]) {
      this.games.push(gm);
      this.gameMap.set(gm.id, gm);
    }
    for (const pr of profilesJson as unknown as InputProfileConfig[]) {
      this.inputProfiles.push(pr);
      this.profileMap.set(pr.id, pr);
    }
  }

  registerTile(tile: TileDefinition): void {
    const idx = this.tiles.findIndex((t) => t.id === tile.id);
    if (idx >= 0) this.tiles[idx] = tile;
    else this.tiles.push(tile);
    this.tileMap.set(tile.id, tile);
  }

  registerPlace(place: PlaceDefinition): void {
    const idx = this.places.findIndex((p) => p.id === place.id);
    if (idx >= 0) this.places[idx] = place;
    else this.places.push(place);
    this.placeMap.set(place.id, place);
  }

  getTile(id: string): TileDefinition | undefined {
    return this.tileMap.get(id);
  }

  getCharacter(id: string): CharacterDefinition | undefined {
    return this.characterMap.get(id);
  }

  getVehicle(id: string): VehicleDefinition | undefined {
    return this.vehicleMap.get(id);
  }

  getGear(id: string): GearDefinition | undefined {
    return this.gearMap.get(id);
  }

  getMove(id: string): MoveDefinition | undefined {
    return this.moveMap.get(id);
  }

  getGenerator(id: string): GeneratorPreset | undefined {
    return this.generatorMap.get(id);
  }

  getPlace(id: string): PlaceDefinition | undefined {
    return this.placeMap.get(id);
  }

  getGame(id: string): GameModeManifest | undefined {
    return this.gameMap.get(id);
  }

  getInputProfile(id: string): InputProfileConfig | undefined {
    return this.profileMap.get(id);
  }
}

export const defaultRegistry = new DataRegistry();
