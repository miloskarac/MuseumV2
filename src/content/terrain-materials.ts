// Approved for later activation only. No live site imports these definitions.
export const TERRAIN_MATERIALS = Object.freeze({
  'soft-soil': Object.freeze({ coefficient: 1 }),
  'hard-soil': Object.freeze({ coefficient: 1.3 }),
  'rocky-soil': Object.freeze({ coefficient: 1.7 }),
  'solid-rock': Object.freeze({ coefficient: 2.2 }),
});

// Zero-based entries, human layers 1–8. Never cycle this schedule to fill a site.
// A deeper contract must explicitly supply every additional layer's material.
export const INITIAL_TERRAIN_LAYER_MATERIALS = Object.freeze([
  'soft-soil', 'soft-soil', 'hard-soil', 'hard-soil',
  'rocky-soil', 'rocky-soil', 'solid-rock', 'solid-rock',
] as const);
