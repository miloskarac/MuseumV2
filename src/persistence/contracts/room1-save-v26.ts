// Frozen schema-26 source validation for offline migration. The live reader is
// untouched. Reuse historical readers while pinning the Room 1 extensions here.
import { parseMvpSave } from '../mvp-save.ts';
import { parseSave } from '../save.ts';
import { CLEANING_AREAS } from './journey-v12.ts';
import { siteOwned } from './progression-v22.ts';
import { ROOM1_TERRAIN_V1, ROOM1_EXHIBITS_V1, ROOM1_PRICES_V1, legacyTerrainObservation } from './room1-terrain-v1.ts';
import type { Room1GameSave } from '../../game/room1-economy.ts';
import type { HelperTask } from '../../game/helpers.ts';
import type { JourneyState } from '../../game/journey.ts';

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export const legacyRoom1Exposed = (dig: Record<string, number>, id: string) => ROOM1_TERRAIN_V1.some(site =>
  site.finds.some(f => f.discoveryId === id && f.coverage.every(c => (dig[c.columnId] ?? 0) >= c.completedLayers / site.terrain.layers.length)));

function validTask(save: Room1GameSave, task: HelperTask): boolean {
  const site = ROOM1_TERRAIN_V1.find(s => s.siteId === task.siteId);
  if (!site || !siteOwned(save, site.siteId) || save.closedSites.includes(site.siteId)
    || site.finds.every(f => save.collected.includes(f.discoveryId) && !save.cleaning[f.discoveryId] && legacyRoom1Exposed(save.dig, f.discoveryId))) return false;
  const layers = site.terrain.layers.length, start = save.dig[task.cellId] ?? 0;
  const active = Math.min(...site.terrain.columnIds.map(id => legacyTerrainObservation(save.dig[id] ?? 0, layers).completedLayers));
  if (!site.terrain.columnIds.includes(task.cellId) || active >= layers || Math.floor(start * layers + 1e-9) !== active) return false;
  const required = ((active + 1) / layers - start) * layers * 2 / 0.5 * 1.5;
  return task.layer === active && task.start === start && Math.abs(task.required - required) < 1e-9
    && Number.isSafeInteger(task.id) && task.id > 0 && task.id < save.helpers.nextTask
    && Number.isFinite(task.work) && task.work >= 0 && task.work < task.required;
}

function parseJourney(raw: string): JourneyState | null {
  const v = JSON.parse(raw), id = 'walchia-slab', part = 'walchia-whole';
  if (!record(v) || !Array.isArray(v.collected) || !Array.isArray(v.placed) || !record(v.cleaning) || !record(v.dig)
    || !Array.isArray(v.closedSites) || new Set(v.collected).size !== v.collected.length || new Set(v.placed).size !== v.placed.length) return null;
  const collected = v.collected.includes(id), mask = v.cleaning[id];
  if ((collected || mask !== undefined) && !legacyRoom1Exposed(v.dig as Record<string, number>, id)
    || v.placed.includes(part) && !collected || v.closedSites.includes('eryops-dig') && !collected) return null;
  if (mask !== undefined && (collected || !Array.isArray(mask) || new Set(mask).size !== mask.length || !mask.every(n => CLEANING_AREAS.includes(n)))) return null;
  const cleaning = { ...v.cleaning }; delete cleaning[id];
  return parseSave(JSON.stringify({ ...v, version: 12, cleaning,
    collected: v.collected.filter(p => p !== id), placed: v.placed.filter(p => p !== part) })) ? { ...v, version: 26 } as JourneyState : null;
}

export function parseSchema26TerrainSource(raw: string): Room1GameSave | null {
  try {
    const v = JSON.parse(raw);
    if (!record(v) || v.version !== 26 || !record(v.economy)) return null;
    const displayed = (s: { placed: readonly string[]; museum: { owned: readonly { id: string }[] } }) => ROOM1_EXHIBITS_V1.filter(e =>
      s.museum.owned.some(o => o.id === e.stand) && e.parts.every(p => s.placed.includes(p))).map(e => e.id);
    const save = parseMvpSave(JSON.stringify({ ...v, version: 25 }), Number(v.economy.seed), {
      prices: ROOM1_PRICES_V1, order: ROOM1_EXHIBITS_V1.map(e => e.id),
      rules: { parseJourney, exhibits: ROOM1_EXHIBITS_V1, extraPurchases: [{ id: 'stand-walchia', cost: 10 }],
        visitorLimits: { waiting: 6, admitted: 6, total: 12 },
        standAvailable: (s, id) => s.museum.owned.some(o => o.id === `stand-${id}`), displayedExhibits: displayed,
        ticketPrice: s => displayed(s).reduce((sum, id) => sum + (id === 'trilobite' || id === 'walchia' ? 2 : 4), 0),
        custodySite: id => ROOM1_TERRAIN_V1.find(s => s.finds.some(f => f.discoveryId === id))?.siteId,
        isUncovered: (s, id) => legacyRoom1Exposed(s.dig, id),
        validHelperTask: (s, task) => validTask({ ...s, version: 26 } as Room1GameSave, task),
      },
    });
    return save ? { ...save, version: 26 } : null;
  } catch { return null; }
}
