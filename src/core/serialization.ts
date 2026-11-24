import type { PlaceDefinition, SavedPlaceFile, TilePlacement, WorldTileGrid } from './types.ts';

export function tileKey(x: number, y: number, z: number): string {
  return `${Math.round(x)},${Math.round(y)},${Math.round(z)}`;
}

export function parseTileKey(key: string): { x: number; y: number; z: number } {
  const [x, y, z] = key.split(',').map(Number);
  return { x, y, z };
}

export function serializePlaceFile(
  place: PlaceDefinition,
  seed: number,
  grid: WorldTileGrid,
): SavedPlaceFile {
  const overrides: TilePlacement[] = [];
  for (const t of grid.tiles.values()) {
    overrides.push({ x: t.x, y: t.y, z: t.z, tileId: t.tileId, rotY: t.rotY });
  }
  overrides.sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);
  return {
    version: 1,
    name: place.name,
    generatorId: place.generatorId,
    seed,
    gridWidth: grid.width,
    gridDepth: grid.depth,
    heightProfile: place.heightProfile,
    openWorld: grid.openWorld,
    zones: place.zones.map((z) => ({ ...z })),
    paths: place.paths.map((p) => p.map((pt) => ({ ...pt }))),
    overrides,
  };
}

export function deserializePlaceFile(jsonText: string): SavedPlaceFile {
  const parsed = JSON.parse(jsonText) as SavedPlaceFile;
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.overrides)) {
    throw new Error('Invalid Clay Engine Place save file (expected version 1)');
  }
  return parsed;
}

export function hashWorldGrid(grid: WorldTileGrid): number {
  const keys = Array.from(grid.tiles.keys()).sort();
  let h = 2166136261 >>> 0;
  for (const k of keys) {
    const t = grid.tiles.get(k)!;
    const s = `${k}:${t.tileId}:${t.rotY}`;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
  }
  return h >>> 0;
}
