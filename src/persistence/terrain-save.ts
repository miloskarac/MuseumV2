import { createSiteTerrain, activeTerrainLayer, resolveTerrainColumn, validColumnTerrainState } from '../game/terrain.ts';
import type { ColumnTerrainState, SiteTerrainState, TerrainBlockIdentity } from '../game/terrain.ts';
import type { Room1GameSave } from '../game/room1-economy.ts';
import type { Helper, HelperTask } from '../game/helpers.ts';
import type { JourneyState } from '../game/journey.ts';
import { ROOM1_TERRAIN_V1, ROOM1_PARTS_V1, ROOM1_EXHIBITS_V1, ROOM1_PRICES_V1,
  room1TerrainContent, room1SoilUnits, legacyProgressFromColumn } from './contracts/room1-terrain-v1.ts';
import { CLEANING_AREAS } from './contracts/journey-v12.ts';
import { coinOutcome } from './contracts/economy-v1.ts';
import { creditForInvestment } from './contracts/expansion-credit-v1.ts';
import { parseMvpSave } from './mvp-save.ts';
import { ROOM1_GAMEPLAY_REFERENCE, resolveTerrainGameplay } from '../game/terrain-progression.ts';

// Serialized contract references resolve to the frozen registry, not editable
// material/geometry definitions in a save. There is no saved `dig` projection.
export type SavedSiteTerrain = Pick<SiteTerrainState, 'columns'> & { contractRevision: 1; contentRevision: 1 };
export type TerrainHelperTask = {
  id: number; target: TerrainBlockIdentity; start: ColumnTerrainState;
  work: number; required: number; // Historical base-work seconds, still private.
};
export type TerrainHelper = Omit<Helper, 'task'> & { task: TerrainHelperTask | null };
export type TerrainGameSave = Omit<Room1GameSave, 'version' | 'dig' | 'helpers'> & {
  version: 27;
  gameplayContract: typeof ROOM1_GAMEPLAY_REFERENCE;
  terrain: Record<string, SavedSiteTerrain>;
  helpers: { version: 2; nextTask: number; owned: TerrainHelper[] };
};
export type TerrainSaveIssue = { code: string; path: string; message: string };
export type TerrainSaveValidation = { valid: true; save: TerrainGameSave } | { valid: false; issues: TerrainSaveIssue[] };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const exact = (v: unknown, keys: readonly string[]): v is Record<string, unknown> => record(v)
  && Object.keys(v).length === keys.length && keys.every(key => Object.hasOwn(v, key));
const unique = (v: unknown): v is string[] => Array.isArray(v) && Array.from(v).every(x => typeof x === 'string') && new Set(v).size === v.length;
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
export function sameTerrainSaveValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length
    && Array.from(a).every((v, i) => sameTerrainSaveValue(v, b[i]));
  return record(a) && record(b) && Object.keys(a).length === Object.keys(b).length
    && Object.keys(a).every(key => Object.hasOwn(b, key) && sameTerrainSaveValue(a[key], b[key]));
}

export function resolveSavedTerrain(save: Pick<TerrainGameSave, 'terrain'>, siteId: string): SiteTerrainState | null {
  const content = room1TerrainContent(siteId), saved = save.terrain[siteId];
  return content && saved?.contractRevision === content.terrain.revision && saved.contentRevision === content.contentRevision
    ? createSiteTerrain(content.terrain, saved.columns) : null;
}
// These queries never infer completed layers from partial damage.
export function terrainFindExposed(save: Pick<TerrainGameSave, 'terrain'>, discoveryId: string): boolean {
  const site = ROOM1_TERRAIN_V1.find(s => s.finds.some(f => f.discoveryId === discoveryId));
  if (!site) return false;
  const terrain = resolveSavedTerrain(save, site.siteId), find = site.finds.find(f => f.discoveryId === discoveryId)!;
  return !!terrain && find.coverage.every(c => resolveTerrainColumn(terrain, c.columnId)!.completedLayers >= c.completedLayers);
}
export function terrainRewardCleared(save: Pick<TerrainGameSave, 'terrain'>, siteId: string, columnId: string, layer: number): boolean {
  const terrain = resolveSavedTerrain(save, siteId);
  return !!terrain && Number.isInteger(layer) && layer >= 0 && layer < terrain.contract.layers.length
    && (resolveTerrainColumn(terrain, columnId)?.completedLayers ?? 0) > layer;
}

const ROOT_KEYS = ['version', 'gameplayContract', 'activeSiteId', 'room', 'terrain', 'cleaning', 'collected', 'closedSites', 'placed',
  'economy', 'museum', 'world', 'visitors', 'helpers', 'custody', 'upgrades', 'payments', 'pendingTicketRevenue',
  'rooms', 'expansionCredit', 'purchaseHistory'];

function validNativeJourney(save: TerrainGameSave): boolean {
  if (!room1TerrainContent(save.activeSiteId) || !['museum', 'outdoors', 'excavation'].includes(save.room)
    || !unique(save.collected) || !unique(save.placed) || !unique(save.closedSites) || !record(save.cleaning)
    || save.collected.some(id => !ROOM1_PARTS_V1.some(p => p.discoveryId === id))
    || save.placed.some(id => !ROOM1_PARTS_V1.some(p => p.id === id))
    || save.closedSites.some(id => !room1TerrainContent(id))
    || Object.keys(save.cleaning).some(id => !ROOM1_PARTS_V1.some(p => p.discoveryId === id))) return false;
  for (const part of ROOM1_PARTS_V1) {
    const collected = save.collected.includes(part.discoveryId), mask = save.cleaning[part.discoveryId];
    if ((collected || mask !== undefined) && !terrainFindExposed(save, part.discoveryId)
      || save.placed.includes(part.id) && !collected) return false;
    if (mask !== undefined && (collected || !Array.isArray(mask) || new Set(mask).size !== mask.length
      || !Array.from(mask).every(n => CLEANING_AREAS.includes(n)))) return false;
  }
  for (const site of ROOM1_TERRAIN_V1) {
    const saved = save.terrain[site.siteId];
    const progressed = saved && Object.keys(saved.columns).length > 0 || save.activeSiteId === site.siteId || save.closedSites.includes(site.siteId);
    if (progressed && site.requires && !save.closedSites.includes(site.requires)) return false;
    if (save.closedSites.includes(site.siteId) && (!saved || site.finds.some(f => !save.collected.includes(f.discoveryId))
      || site.terrain.columnIds.some(id => (saved.columns[id]?.completedLayers ?? 0) !== site.terrain.layers.length))) return false;
  }
  return true;
}

function validNativeEconomy(save: TerrainGameSave): boolean {
  const e = save.economy;
  if (!exact(e, ['version', 'seed', 'coins', 'sites']) || e.version !== 1 || !integer(e.seed) || e.seed > 0xffffffff
    || !integer(e.coins) || !record(e.sites) || !sameTerrainSaveValue(Object.keys(e.sites).sort(), Object.keys(save.terrain).sort())
    || !Object.hasOwn(e.sites, 'courtyard-dig') || !Object.hasOwn(e.sites, save.activeSiteId)) return false;
  for (const site of ROOM1_TERRAIN_V1) {
    const m = e.sites[site.siteId]; if (m === undefined) continue;
    const units = room1SoilUnits(site), ids = units.map(u => u.id);
    if (!exact(m, ['layout', 'levels', 'outcomes', 'excluded', 'claimed']) || m.layout !== site.rewardRevision
      || m.levels !== site.terrain.layers.length || !exact(m.outcomes, ids) || !unique(m.excluded) || !unique(m.claimed)
      || [...m.excluded, ...m.claimed].some(id => !ids.includes(id))) return false;
    for (const unit of units) {
      const cleared = terrainRewardCleared(save, site.siteId, unit.columnId, unit.layer);
      const excluded = m.excluded.includes(unit.id), claimed = m.claimed.includes(unit.id), amount = m.outcomes[unit.id];
      // Check the existing manifest; never replace it with regenerated outcomes.
      if (amount !== coinOutcome(e.seed, unit.id) || excluded && (!cleared || claimed)
        || claimed !== (!excluded && cleared && amount === 1)) return false;
    }
  }
  return true;
}

function validNativeHelpers(save: TerrainGameSave): boolean {
  const helpers = save.helpers;
  if (!exact(helpers, ['version', 'nextTask', 'owned']) || helpers.version !== 2 || !integer(helpers.nextTask)
    || helpers.nextTask < 1 || !Array.isArray(helpers.owned) || helpers.owned.length > 1) return false;
  for (const h of helpers.owned) {
    if (!exact(h, ['id', 'paid', 'siteId', 'phase', 'task']) || h.id !== 'helper-1' || h.paid !== 60
      || !['idle', 'paused', 'digging'].includes(h.phase as string)
      || h.siteId !== null && (typeof h.siteId !== 'string' || !room1TerrainContent(h.siteId)
        || h.siteId !== 'courtyard-dig' && !save.world.owned.some(o => o.id === h.siteId))) return false;
    if (h.task === null) { if (h.phase !== 'idle') return false; continue; }
    const t = h.task;
    if (h.phase === 'idle' || !exact(t, ['id', 'target', 'start', 'work', 'required'])
      || !exact(t.target, ['siteId', 'contractRevision', 'columnId', 'layer'])
      || !exact(t.start, ['completedLayers', 'damage']) || !integer(t.id) || t.id < 1 || t.id >= helpers.nextTask
      || typeof t.work !== 'number' || !Number.isFinite(t.work) || t.work < 0
      || typeof t.required !== 'number' || !Number.isFinite(t.required) || t.required <= 0 || t.work >= t.required) return false;
    const target = t.target as unknown as TerrainBlockIdentity, terrain = resolveSavedTerrain(save, target.siteId);
    const site = room1TerrainContent(target.siteId);
    if (!site || !terrain || h.siteId !== target.siteId || target.contractRevision !== terrain.contract.revision
      || !Number.isInteger(target.layer) || target.layer !== activeTerrainLayer(terrain)
      || !sameTerrainSaveValue(resolveTerrainColumn(terrain, target.columnId), t.start)
      || (t.start as unknown as ColumnTerrainState).completedLayers !== target.layer
      || save.closedSites.includes(target.siteId)
      || site.finds.every(f => save.collected.includes(f.discoveryId) && !save.cleaning[f.discoveryId] && terrainFindExposed(save, f.discoveryId))) return false;
    const column = t.start as unknown as ColumnTerrainState;
    if (!validColumnTerrainState(terrain.contract, column)) return false;
    // Historical private work: 0.5 damage per 1.5 base seconds. Upgrades affect
    // accumulation speed, not this unit or the work already accumulated.
    const required = (terrain.contract.layers[target.layer].durability - column.damage) / 0.5 * 1.5;
    if (Math.abs(required - t.required) >= 1e-9) return false;
  }
  return true;
}

// Private projection for existing NON-terrain receipt/progression validators.
// Completed layers only: a near-boundary partial hit cannot trip legacy epsilon
// rewards. Never persist or expose this projection as separately writable state.
function progressionProjection(save: TerrainGameSave) {
  const { terrain, helpers, gameplayContract: _gameplayContract, version: _version, ...base } = save;
  const dig: Record<string, number> = {};
  for (const [siteId, saved] of Object.entries(terrain)) {
    const layers = room1TerrainContent(siteId)!.terrain.layers.length;
    for (const [id, column] of Object.entries(saved.columns)) dig[id] = column.completedLayers / layers;
  }
  const tasks = helpers.owned.map(h => h.task ? { id: h.task.id, siteId: h.task.target.siteId, cellId: h.task.target.columnId,
    layer: h.task.target.layer, start: legacyProgressFromColumn(h.task.start, room1TerrainContent(h.task.target.siteId)!.terrain.layers.length),
    work: h.task.work, required: h.task.required } : null);
  return { ...base, version: 25 as const, dig, helpers: { ...helpers, version: 1 as const,
    owned: helpers.owned.map((h, i) => ({ ...h, phase: h.task ? 'paused' as const : 'idle' as const, task: tasks[i] })) } };
}

export function validateTerrainGame(value: unknown): TerrainSaveValidation {
  const fail = (code: string, path: string, message: string): TerrainSaveValidation => ({ valid: false, issues: [{ code, path, message }] });
  try {
    if (!exact(value, ROOT_KEYS) || value.version !== 27 || !record(value.terrain))
      return fail('envelope', '$', 'Expected schema 27 with terrain and no independent dig field.');
    if (!resolveTerrainGameplay(value.gameplayContract))
      return fail('gameplay-contract', 'gameplayContract', 'Unknown gameplay contract; save revision is not a content selector.');
    for (const [siteId, saved] of Object.entries(value.terrain)) {
      const site = room1TerrainContent(siteId);
      if (!site || !exact(saved, ['contractRevision', 'contentRevision', 'columns'])
        || saved.contractRevision !== site.terrain.revision || saved.contentRevision !== site.contentRevision || !record(saved.columns)
        || Object.values(saved.columns).some(c => !exact(c, ['completedLayers', 'damage']))
        || !createSiteTerrain(site.terrain, saved.columns as Record<string, ColumnTerrainState>))
        return fail('terrain-contract', `terrain.${siteId}`, 'Unknown contract/content revision or invalid column prefix/damage.');
    }
    const save = value as unknown as TerrainGameSave;
    if (!validNativeJourney(save)) return fail('fossil-state', '$', 'Terrain, fossils, cleaning, collection, placement or site closure is inconsistent.');
    if (!validNativeEconomy(save)) return fail('reward-manifest', 'economy', 'Manifest identities/outcomes/claims must match frozen geometry and completed layers.');
    if (!validNativeHelpers(save)) return fail('helper-task', 'helpers', 'Invalid ownership, target, private work or stale task; no task progress is discarded.');
    const projection = progressionProjection(save);
    const displayed = (s: { placed: readonly string[]; museum: { owned: readonly { id: string }[] } }) => ROOM1_EXHIBITS_V1.filter(e =>
      s.museum.owned.some(o => o.id === e.stand) && e.parts.every(p => s.placed.includes(p))).map(e => e.id);
    const parsed = parseMvpSave(JSON.stringify(projection), save.economy.seed, {
      prices: ROOM1_PRICES_V1, order: ROOM1_EXHIBITS_V1.map(e => e.id),
      rules: { exhibits: ROOM1_EXHIBITS_V1, extraPurchases: [{ id: 'stand-walchia', cost: 10 }],
        visitorLimits: { waiting: 6, admitted: 6, total: 12 },
        // Native journey/terrain validation above is authoritative. This callback
        // sees only our private projection, not a second raw save input.
        parseJourney: raw => JSON.parse(raw) as JourneyState,
        standAvailable: (s, id) => s.museum.owned.some(o => o.id === `stand-${id}`), displayedExhibits: displayed,
        ticketPrice: s => displayed(s).reduce((sum, id) => sum + (id === 'trilobite' || id === 'walchia' ? 2 : 4), 0),
        custodySite: id => ROOM1_TERRAIN_V1.find(s => s.finds.some(f => f.discoveryId === id))?.siteId,
        isUncovered: (_s, id) => terrainFindExposed(save, id),
        validHelperTask: (_s, task: HelperTask) => projection.helpers.owned.some(h => h.task !== null && sameTerrainSaveValue(h.task, task)),
      },
    });
    // Reject recovery/normalization of invalid assignments, locations, or custody.
    // Reuse full historical wallet/receipts/visitors/progression validation intact.
    if (!parsed || !sameTerrainSaveValue(parsed, projection)) return fail('accounting-progression', '$', 'Invalid accounting, custody, receipts, visitors, location or progression.');
    const result = structuredClone(save);
    result.terrain = Object.fromEntries(Object.entries(result.terrain).map(([siteId, saved]) =>
      [siteId, { ...saved, columns: resolveSavedTerrain(result, siteId)!.columns }]));
    result.helpers.owned = result.helpers.owned.map(h => ({ ...h, phase: h.task ? 'paused' : 'idle' }));
    return { valid: true, save: result };
  } catch { return fail('malformed', '$', 'Malformed schema-27 state.'); }
}

export function parseTerrainGame(raw: string): TerrainGameSave | null {
  try { const result = validateTerrainGame(JSON.parse(raw)); return result.valid ? result.save : null; } catch { return null; }
}

export function createTerrainGame(seed: number): TerrainGameSave {
  if (!integer(seed) || seed > 0xffffffff) throw Error('Invalid economy seed');
  const site = ROOM1_TERRAIN_V1[0];
  const save: TerrainGameSave = { version: 27, gameplayContract: ROOM1_GAMEPLAY_REFERENCE, activeSiteId: site.siteId, room: 'museum',
    terrain: { [site.siteId]: { contractRevision: 1, contentRevision: 1, columns: {} } },
    cleaning: {}, collected: [], closedSites: [], placed: [],
    economy: { version: 1, seed, coins: 20, sites: { [site.siteId]: { layout: 1, levels: site.terrain.layers.length,
      outcomes: Object.fromEntries(room1SoilUnits(site).map(u => [u.id, coinOutcome(seed, u.id)])), excluded: [], claimed: [] } } },
    museum: { version: 1, owned: [] }, world: { version: 1, location: { kind: 'hub' }, owned: [] },
    visitors: { version: 1, nextId: 1, sales: { version: 1, counts: {} }, visits: [] },
    helpers: { version: 2, nextTask: 1, owned: [] }, custody: {}, upgrades: { version: 1, owned: [] },
    payments: { version: 1, partial: {} }, pendingTicketRevenue: 0, rooms: { version: 1, owned: [] },
    expansionCredit: creditForInvestment(0), purchaseHistory: { version: 1, standIds: [], siteIds: [], deposits: {}, sales: { version: 1, counts: {} } } };
  const result = validateTerrainGame(save);
  if (result.valid === false) throw Error(result.issues[0].message);
  return result.save;
}
