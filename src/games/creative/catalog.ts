import type { DataRegistry } from '../../core/data_registry.ts';
import type { PropState } from '../../core/types.ts';
import { PROP_SPECS } from '../../render/prop_catalog.ts';

/**
 * What the creative mode can place.
 *
 * The catalogue covers the whole registry: every tile, every vehicle, every
 * weapon, the strategy buildings, the defence towers and the everyday clay
 * props. Tiles are selected by their plain tile id, so the quick bar and the
 * editor agree; everything else carries a prefixed id so one string can name
 * any of them.
 */

export type PlacementKind = 'tile' | 'vehicle' | 'gear' | 'building' | 'prop';

export interface PlacementEntry {
  /** The id the editor passes around. */
  id: string;
  kind: PlacementKind;
  /** The heading the entry sits under in the editor. */
  section: string;
  name: string;
  blurb: string;
  tileId?: string;
  vehicleId?: string;
  gearId?: string;
  propId?: string;
  /** The broad kind the world stores the piece under. */
  propKind?: PropState['kind'];
}

export const CREATIVE_SECTIONS: readonly string[] = [
  'Blocks',
  'Vehicles',
  'Guns',
  'Strategy',
  'Defence',
  'Props',
];

const BUILDINGS: { kind: PropState['kind']; name: string; blurb: string }[] = [
  {
    kind: 'hq',
    name: 'Command Centre',
    blurb: 'The headquarters: a bunker, a command bridge and a radar dish that turns.',
  },
  {
    kind: 'supply_center',
    name: 'Supply Centre',
    blurb: 'The truck bay and the crate stacks: where the resources come in.',
  },
  {
    kind: 'barracks',
    name: 'Barracks',
    blurb: 'The garrison hall with its twin watch pillars.',
  },
  {
    kind: 'war_factory',
    name: 'War Factory',
    blurb: 'The wide hangar bay and the gantry: where the tanks are built.',
  },
  {
    kind: 'turret',
    name: 'Gun Turret',
    blurb: 'A sandbagged gun whose head turns on its own.',
  },
];

/** Builds the whole catalogue from the registry. */
export function buildPlacementCatalogue(registry: DataRegistry): PlacementEntry[] {
  const entries: PlacementEntry[] = [];

  for (const tile of registry.tiles) {
    entries.push({
      id: tile.id,
      kind: 'tile',
      section: 'Blocks',
      name: tile.name,
      blurb: tile.description,
      tileId: tile.id,
    });
  }

  for (const vehicle of registry.vehicles) {
    entries.push({
      id: `veh:${vehicle.id}`,
      kind: 'vehicle',
      section: 'Vehicles',
      name: vehicle.name,
      blurb: `${vehicle.description} Press F next to it to get in.`,
      vehicleId: vehicle.id,
    });
  }

  for (const gear of registry.gear) {
    entries.push({
      id: `gear:${gear.id}`,
      kind: 'gear',
      section: 'Guns',
      name: gear.name,
      blurb: `${gear.description} Press F next to the display to take it.`,
      gearId: gear.id,
    });
  }

  for (const building of BUILDINGS) {
    entries.push({
      id: `bld:${building.kind}`,
      kind: 'building',
      section: 'Strategy',
      name: building.name,
      blurb: building.blurb,
      propKind: building.kind,
    });
  }

  for (const [id, spec] of Object.entries(PROP_SPECS)) {
    if (spec.group === 'defense') {
      entries.push({
        id: `def:${id}`,
        kind: 'prop',
        section: 'Defence',
        name: spec.name,
        blurb: spec.blurb,
        propId: id,
        propKind: 'turret',
      });
    }
  }

  for (const [id, spec] of Object.entries(PROP_SPECS)) {
    if (spec.group !== 'props' && spec.group !== 'army') continue;
    entries.push({
      id: `prop:${id}`,
      kind: 'prop',
      section: 'Props',
      name: spec.name,
      blurb: spec.blurb,
      propId: id,
      propKind: 'crate',
    });
  }

  return entries;
}

/** The prefix a marker tile carries in the world grid. */
export const MARKER_PREFIX = 'cr:';

/** The marker id a placement is stored under in the tile grid. */
export function markerIdFor(entry: PlacementEntry): string {
  return `${MARKER_PREFIX}${entry.id}`;
}

/** Reads a placement entry back out of a marker tile id. */
export function placementIdFromMarker(tileId: string): string | null {
  if (!tileId.startsWith(MARKER_PREFIX)) return null;
  return tileId.slice(MARKER_PREFIX.length);
}
