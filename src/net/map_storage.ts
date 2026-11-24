import { deserializePlaceFile, serializePlaceFile } from '../core/serialization.ts';
import type { PlaceDefinition, SavedPlaceFile } from '../core/types.ts';
import type { WorldState } from '../core/world.ts';

const LOCAL_MAPS_KEY = 'clay_saved_maps_v1';

export function buildSavedMapFromWorld(
  customName: string,
  basePlace: PlaceDefinition,
  world: WorldState,
): SavedPlaceFile {
  const base = serializePlaceFile(basePlace, world.seed, world.grid);
  const cleanName = customName.trim() || basePlace.name;
  const slug = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 42);
  return {
    ...base,
    id: `${slug || 'custom_map'}_${world.seed}`,
    name: cleanName,
    savedAt: Date.now(),
    zones: world.zones.map((z) => ({ ...z })),
    paths: world.paths.map((p) => p.map((pt) => ({ ...pt }))),
  };
}

export function savedMapToPlaceDefinition(saved: SavedPlaceFile): PlaceDefinition {
  const id =
    saved.id && saved.id.trim().length > 0
      ? saved.id.trim()
      : saved.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  return {
    id,
    name: saved.name,
    subtitle: `Saved Map · ${saved.overrides.length} tiles`,
    description: `Custom saved Clay Engine map (${saved.gridWidth}x${saved.gridDepth}, seed #${saved.seed}).`,
    generatorId: saved.generatorId || 'mediterranean_wfc',
    defaultSeed: saved.seed || 7,
    gridWidth: saved.gridWidth || 32,
    gridDepth: saved.gridDepth || 32,
    heightProfile: saved.heightProfile || 'terraced',
    openWorld: Boolean(saved.openWorld),
    zones: Array.isArray(saved.zones) ? saved.zones.map((z) => ({ ...z })) : [],
    paths: Array.isArray(saved.paths) ? saved.paths.map((p) => p.map((pt) => ({ ...pt }))) : [],
    overrides: Array.isArray(saved.overrides) ? saved.overrides.map((o) => ({ ...o })) : [],
    recommendedModes: ['creative', 'parkour', 'tdm', 'ctf', 'gladiator', 'rts'],
  };
}

export function listLocalSavedMaps(): SavedPlaceFile[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOCAL_MAPS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? (arr as SavedPlaceFile[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalMap(file: SavedPlaceFile): SavedPlaceFile[] {
  const existing = listLocalSavedMaps();
  const id = file.id || `${file.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${file.seed}`;
  const normalized: SavedPlaceFile = {
    ...file,
    id,
    savedAt: file.savedAt ?? Date.now(),
  };
  const next = [normalized, ...existing.filter((m) => (m.id ?? m.name) !== id)].slice(0, 32);
  try {
    localStorage.setItem(LOCAL_MAPS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

export function deleteLocalMap(id: string): SavedPlaceFile[] {
  const existing = listLocalSavedMaps();
  const next = existing.filter((m) => (m.id ?? m.name) !== id);
  try {
    localStorage.setItem(LOCAL_MAPS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export async function fetchServerMaps(): Promise<SavedPlaceFile[]> {
  try {
    const res = await fetch('/api/maps');
    if (!res.ok) return [];
    const data = (await res.json()) as { maps?: SavedPlaceFile[] };
    return Array.isArray(data.maps) ? data.maps : [];
  } catch {
    return [];
  }
}

export async function saveServerMap(file: SavedPlaceFile): Promise<SavedPlaceFile | null> {
  try {
    const res = await fetch('/api/maps', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(file),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { map?: SavedPlaceFile };
    return data.map ?? null;
  } catch {
    return null;
  }
}

export async function deleteServerMap(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/maps/${encodeURIComponent(id)}`, { method: 'DELETE' });
    return res.ok;
  } catch {
    return false;
  }
}

export function parseMapJsonFile(text: string): SavedPlaceFile {
  return deserializePlaceFile(text);
}
