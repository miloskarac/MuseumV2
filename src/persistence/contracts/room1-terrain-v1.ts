// Frozen schema-26 content, composed from existing historical contracts. No live
// site/depth/palette imports. Only Walchia and the historical layer height are new.
import { SITES, ALL_PARTS, freeze } from './journey-v12.ts';
import { EXHIBITS } from './progression-v22.ts';
import { createTerrainContract } from '../../game/terrain.ts';
import type { ColumnTerrainState } from '../../game/terrain.ts';

export const ROOM1_PARTS_V1 = freeze([...ALL_PARTS, { id: 'walchia-whole', discoveryId: 'walchia-slab' }]);
export const ROOM1_EXHIBITS_V1 = freeze([...EXHIBITS,
  { id: 'walchia', stand: 'stand-walchia', parts: ['walchia-whole'] }]);
export const ROOM1_PRICES_V1 = freeze({ 'stand-dimetrodon': 12, 'stand-trilobite': 8,
  'stand-eryops': 16, 'stand-walchia': 10, 'west-wing': 18 });
export const ROOM1_TERRAIN_V1 = freeze(SITES.map(site => {
  const cells = site.cells.map(cell => site.id === 'eryops-dig' && cell.row === 0 && [3, 4].includes(cell.column)
    ? { ...cell, discoveryId: 'walchia-slab', exposure: 1 } : cell);
  return { siteId: site.id, contentRevision: 1, rewardRevision: 1, requires: site.requires,
    terrain: createTerrainContract({ siteId: site.id, revision: 1, columnIds: cells.map(c => c.id), layerHeight: 0.7,
      baseDurability: 2, materials: { 'legacy-soil': { coefficient: 1 } },
      layerMaterials: Array(site.grid.levels).fill('legacy-soil') })!,
    finds: ROOM1_PARTS_V1.filter(part => cells.some(c => c.discoveryId === part.discoveryId)).map(part => ({ ...part,
      coverage: cells.filter(c => c.discoveryId === part.discoveryId).map(c => ({ columnId: c.id,
        completedLayers: c.exposure * site.grid.levels })) })),
  };
}));
export type Room1TerrainContent = typeof ROOM1_TERRAIN_V1[number];
export const room1TerrainContent = (siteId: string) => ROOM1_TERRAIN_V1.find(site => site.siteId === siteId);
export const room1SoilUnits = (site: Room1TerrainContent) => site.terrain.columnIds.flatMap(columnId =>
  site.terrain.layers.map((_, layer) => ({ columnId, layer,
    id: `${site.siteId}/v${site.rewardRevision}/${columnId}/${layer}` })));

// For historical 1/2-layer, two-durability contracts this is exactly reversible,
// including off-grid fractions. Never substitute epsilon or hit quantization.
export function columnFromLegacyProgress(progress: number, layers: number): ColumnTerrainState {
  const depth = progress * layers, completedLayers = Math.floor(depth);
  return { completedLayers, damage: (depth - completedLayers) * 2 };
}
export const legacyProgressFromColumn = (column: ColumnTerrainState, layers: number) =>
  (column.completedLayers + column.damage / 2) / layers;

export function legacyTerrainObservation(progress: number, layers: number) {
  const hits = Math.min(layers * 2, Math.floor(progress * layers * 2 + 1e-9));
  return { completedLayers: Math.floor(hits / 2), hits: hits % 2,
    rewardLayers: Array.from({ length: layers }, (_, layer) => progress * layers + 1e-9 >= layer + 1) };
}
