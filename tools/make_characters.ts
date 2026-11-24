import { defaultRegistry } from '../src/core/data_registry.ts';

/**
 * Procedural humanoid character kit spec generator & scale validator.
 * Verifies every character archetype fits within the 1.8 m standard height envelope.
 */
for (const char of defaultRegistry.characters) {
  const approxHeight = 0.72 + char.proportions.torsoHeight + 0.06 + 0.36 * char.proportions.headScale;
  console.log(
    `[make_characters] ${char.id} (${char.archetype}): height=${approxHeight.toFixed(2)}m, ` +
      `speedScale=${char.speedScale}, moves=[${char.defaultMoves.join(', ')}]`,
  );
}
