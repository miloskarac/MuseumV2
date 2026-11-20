// Inactive schema-27 queries. Resolve gameplay by its explicit contract, never
// by `version === 26` or by treating an unknown save version as older content.
import { ROOM1_TERRAIN_V1, ROOM1_EXHIBITS_V1, ROOM1_PARTS_V1, ROOM1_PRICES_V1 } from '../persistence/contracts/room1-terrain-v1.ts';
import { freeze } from '../persistence/contracts/journey-v12.ts';
import { validRoomOwnership } from '../persistence/contracts/rooms-v1.ts';
import type { TerrainGameSave } from '../persistence/terrain-save.ts';

export const ROOM1_GAMEPLAY_REFERENCE = Object.freeze({ id: 'room1', revision: 1 } as const);
export const ROOM1_GAMEPLAY_CONTRACT = freeze({ ...ROOM1_GAMEPLAY_REFERENCE,
  exhibits: ROOM1_EXHIBITS_V1, parts: ROOM1_PARTS_V1, sites: ROOM1_TERRAIN_V1,
  standPrices: ROOM1_PRICES_V1, sitePrices: { 'courtyard-dig': 0, 'eryops-dig': 20 },
});
export function resolveTerrainGameplay(reference: unknown): typeof ROOM1_GAMEPLAY_CONTRACT | null {
  if (!reference || typeof reference !== 'object' || Array.isArray(reference)) return null;
  const r = reference as Record<string, unknown>;
  return Object.keys(r).length === 2 && r.id === 'room1' && r.revision === 1 ? ROOM1_GAMEPLAY_CONTRACT : null;
}

// Input must have passed schema-27 validation; this query never grants ownership.
export function terrainRoom1Progress(save: TerrainGameSave) {
  const contract = resolveTerrainGameplay(save.gameplayContract);
  if (!contract) return null;
  const owns = (id: string) => save.museum.owned.filter(o => o.id === id).length === 1;
  const roomAvailable = validRoomOwnership(save.rooms);
  const uniqueParts = new Set(save.placed).size === save.placed.length && new Set(save.collected).size === save.collected.length;
  const displays = contract.exhibits.filter(e => roomAvailable && uniqueParts && owns(e.stand)
    && (e.id !== 'eryops' && e.id !== 'walchia' || save.world.owned.some(o => o.id === 'eryops-dig'))
    && e.parts.every(id => save.placed.includes(id) && save.collected.includes(contract.parts.find(p => p.id === id)!.discoveryId)));
  const next = contract.exhibits.find((e, i) => !owns(e.stand)
    && contract.exhibits.slice(0, i).every(previous => displays.some(d => d.id === previous.id)));
  return { displayedExhibitIds: displays.map(e => e.id), room1Complete: displays.length === contract.exhibits.length,
    ticketPrice: displays.reduce((sum, e) => sum + (e.id === 'trilobite' || e.id === 'walchia' ? 2 : 4), 0),
    nextStandId: roomAvailable ? next?.stand ?? null : null,
    ownedRoomIds: roomAvailable ? ['permian-room-1'] : [] };
}
