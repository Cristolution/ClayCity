import { defaultRegistry } from '../src/core/data_registry.ts';

function validateAllData(): void {
  const errors: string[] = [];

  if (defaultRegistry.tiles.length < 5) errors.push('Expected at least 5 starter tiles');
  if (defaultRegistry.characters.length < 4) errors.push('Expected at least 4 starter characters');
  if (defaultRegistry.places.length < 12) errors.push('Expected 12 named places');
  if (defaultRegistry.games.length < 12) errors.push('Expected 12 game modes');

  for (const c of defaultRegistry.characters) {
    for (const m of c.defaultMoves) {
      if (!defaultRegistry.getMove(m)) {
        errors.push(`Character ${c.id} references unknown move ${m}`);
      }
    }
  }

  for (const p of defaultRegistry.places) {
    if (!defaultRegistry.getGenerator(p.generatorId)) {
      errors.push(`Place ${p.id} references unknown generator ${p.generatorId}`);
    }
    for (const ov of p.overrides) {
      if (!defaultRegistry.getTile(ov.tileId)) {
        errors.push(`Place ${p.id} override references unknown tile ${ov.tileId}`);
      }
    }
  }

  for (const g of defaultRegistry.games) {
    if (!defaultRegistry.getPlace(g.defaultPlaceId)) {
      errors.push(`Game ${g.id} references unknown place ${g.defaultPlaceId}`);
    }
    if (!defaultRegistry.getCharacter(g.defaultCharacterId)) {
      errors.push(`Game ${g.id} references unknown character ${g.defaultCharacterId}`);
    }
    if (!defaultRegistry.getInputProfile(g.inputProfile)) {
      errors.push(`Game ${g.id} references unknown input profile ${g.inputProfile}`);
    }
    for (const gearId of g.defaultGearIds) {
      if (!defaultRegistry.getGear(gearId)) {
        errors.push(`Game ${g.id} references unknown gear ${gearId}`);
      }
    }
  }

  if (errors.length > 0) {
    console.error('Data validation failed:\n' + errors.join('\n'));
    process.exit(1);
  }

  console.log(
    `Clay Engine Data Validated: ${defaultRegistry.tiles.length} tiles, ` +
      `${defaultRegistry.characters.length} characters, ${defaultRegistry.vehicles.length} vehicles, ` +
      `${defaultRegistry.gear.length} gear, ${defaultRegistry.moves.length} moves, ` +
      `${defaultRegistry.generators.length} generators, ${defaultRegistry.places.length} places, ` +
      `${defaultRegistry.games.length} games.`,
  );
}

validateAllData();
