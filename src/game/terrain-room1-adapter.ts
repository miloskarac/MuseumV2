// Inactive read-only adapter. No legacy retagging, `dig` projection, commands,
// storage, or fallback catalogs. Recreate this query view after a state change.
import { validateTerrainGame, resolveSavedTerrain, terrainFindExposed } from '../persistence/terrain-save.ts';
import { ROOM1_PLAY_V1 } from '../persistence/contracts/room1-play-v1.ts';
import { freeze } from '../persistence/contracts/journey-v12.ts';
import { terrainRoom1Progress, resolveTerrainGameplay } from './terrain-progression.ts';
import { activeTerrainLayer, resolveTerrainColumn } from './terrain.ts';
import { ledgerTotals, recordTicketSale } from './ticket-ledger.ts';
import { findBurial } from './burial.ts';
import type { WorldLocation } from './world-map.ts';
import type { Point } from './navigation.ts';
import type { TerrainGameSave } from '../persistence/terrain-save.ts';
import { createTerrainGeometry } from './terrain-geometry.ts';

// One validated Room 1 geometry boundary for digging, support and later scenes.
const queryCache = new WeakMap<object, NonNullable<ReturnType<typeof buildTerrainRoom1>>>();
const geometryCache = new WeakMap<object, ReturnType<typeof buildTerrainGeometry>>();

// Explicit ownership boundary: only isolated, deeply frozen, validated copies
// enter the cache. Arbitrary callers (including shallow-frozen inputs) still
// receive strict validation. Command preparers retain their own full validation.
export function createTerrainQuerySnapshot(value: unknown): TerrainGameSave | null {
  const view = buildTerrainRoom1(value);
  if (!view) return null;
  const snapshot = freeze(structuredClone(value as TerrainGameSave));
  queryCache.set(snapshot, view);
  return snapshot;
}
export function resolveTerrainRoom1(value: unknown) {
  return value && typeof value === 'object' && queryCache.has(value) ? queryCache.get(value)! : buildTerrainRoom1(value);
}
export function resolveRoom1TerrainGeometry(value: unknown) {
  if (!value || typeof value !== 'object' || !queryCache.has(value)) return buildTerrainGeometry(value);
  if (!geometryCache.has(value)) geometryCache.set(value, freeze(buildTerrainGeometry(value)));
  return geometryCache.get(value)!;
}
function buildTerrainGeometry(value: unknown) {
  const view = resolveTerrainRoom1(value);
  if (!view) return null;
  const save = value as TerrainGameSave, site = view.site(save.activeSiteId)!;
  const terrain = resolveSavedTerrain(save, site.id);
  if (!terrain) return null;
  const geometry = createTerrainGeometry(terrain, site, 'room1-two-hit-v1');
  return geometry ? { view, site, terrain: geometry.terrain, geometry } : null;
}

function buildTerrainRoom1(value: unknown) {
  const checked = validateTerrainGame(value);
  if (checked.valid === false) return null; // Also rejects future save versions.
  const save = freeze(checked.save), rules = resolveTerrainGameplay(save.gameplayContract);
  if (!rules || rules.id !== ROOM1_PLAY_V1.reference.id || rules.revision !== ROOM1_PLAY_V1.reference.revision) return null;
  const content = ROOM1_PLAY_V1, progress = freeze(terrainRoom1Progress(save)!);
  const site = (id: string) => content.sites.find(s => s.id === id) ?? null;
  const owned = (id: string) => save.museum.owned.some(o => o.id === id);
  const siteOwned = (id: string) => !!site(id) && (id === 'courtyard-dig' || save.world.owned.some(o => o.id === id));
  const allRecovered = (id: string) => !!site(id) && site(id)!.requiredDiscoveryIds.every(find =>
    save.collected.includes(find) && !save.cleaning[find] && terrainFindExposed(save, find));
  const completionPhase = (id = save.activeSiteId): 'closed' | 'cleanup' | 'exit' | null => {
    if (!site(id)) return null;
    if (save.closedSites.includes(id)) return 'closed';
    if (!allRecovered(id)) return null;
    const terrain = resolveSavedTerrain(save, id)!;
    const remaining = terrain.contract.columnIds.some(c => resolveTerrainColumn(terrain, c)!.completedLayers < terrain.contract.layers.length);
    if (save.room === 'excavation') return remaining ? 'cleanup' : 'exit';
    return save.room === 'outdoors' && !remaining ? 'exit' : null;
  };
  const busy = () => ['cleanup', 'exit'].includes(completionPhase() ?? '');
  const usefulSoil = (id: string) => {
    const terrain = resolveSavedTerrain(save, id);
    if (!siteOwned(id) || allRecovered(id) || save.closedSites.includes(id)) return false;
    // An owned but unvisited site has no materialized terrain/manifest yet.
    // Its known contract still contains untouched work; do not create saved state.
    if (!terrain) return true;
    const layer = activeTerrainLayer(terrain);
    return layer !== null && terrain.contract.columnIds.some(c => resolveTerrainColumn(terrain, c)!.completedLayers === layer);
  };
  const inventory = () => content.parts.filter(p => save.collected.includes(p.discoveryId) && !save.placed.includes(p.id));
  const standAvailable = (id: string) => rules.exhibits.some(e => e.id === id && owned(e.stand));
  const purchase = (id: string) => {
    const offer = content.offers.find(o => o.id === id);
    const remaining = offer ? offer.cost - (save.payments.partial[id as keyof typeof save.payments.partial] ?? 0) : 0;
    const status = !offer ? 'unknown' : owned(id) ? 'owned' : save.room !== 'museum' ? 'notHere'
      : id === 'west-wing' ? 'unknown' : progress.nextStandId !== id
        ? id === 'stand-trilobite' ? 'dimetrodonFirst' : id === 'stand-eryops' ? 'trilobiteFirst' : id === 'stand-walchia' ? 'eryopsFirst' : 'sequenceFirst'
        : save.economy.coins < remaining ? 'insufficient' : 'ready';
    return { status, price: offer?.cost ?? 0, remaining };
  };
  const siteAccess = (id: string) => {
    const definition = site(id), ownedSite = siteOwned(id);
    const eligible = !ownedSite && id === 'eryops-dig' && owned('stand-eryops')
      && ['dimetrodon', 'trilobite'].every(e => progress.displayedExhibitIds.includes(e));
    const price = rules.sitePrices[id as keyof typeof rules.sitePrices] ?? 0;
    const status = !definition ? 'future' : ownedSite ? 'owned' : busy() ? 'busy'
      : !eligible ? 'eryopsStandFirst' : save.economy.coins < price ? 'insufficient' : 'ready';
    return { status, price, owned: ownedSite, eligible, requiresClosedSite: definition?.requires ?? null };
  };
  const canTravel = (destination: WorldLocation) => !busy() && (destination.kind === 'hub'
    || siteOwned(destination.siteId) && (destination.kind === 'site-camp'
      || save.world.location.kind === 'site-camp' && save.world.location.siteId === destination.siteId && !save.closedSites.includes(destination.siteId)));
  const find = (id: string) => {
    const definition = content.discoveries.find(d => d.id === id), origin = content.sites.find(s => s.requiredDiscoveryIds.includes(id));
    if (!definition || !origin) return null;
    const custody = save.custody[id] ?? null;
    return { definition, siteId: origin.id, burial: findBurial(origin, id), exposed: terrainFindExposed(save, id),
      collected: save.collected.includes(id), custody,
      canCleanStored: (save.room === 'excavation' || save.room === 'outdoors') && custody?.siteId === save.activeSiteId
        && custody.location === 'storage' && !save.collected.includes(id) };
  };
  const helperPurchaseStatus = () => save.helpers.owned.length >= Math.min(content.helper.maximumOwned, content.helper.available) ? 'owned'
    : busy() ? 'busy' : progress.displayedExhibitIds.length < 2 ? 'displays' : !siteOwned('eryops-dig') ? 'site'
      : !content.sites.some(s => usefulSoil(s.id)) ? 'exhausted' : save.economy.coins < content.helper.cost ? 'insufficient' : 'ready';
  const upgrade = (id: string) => {
    // QA-FIX-1: approved native-only access after excavation ends. The schema-26
    // exhaustion rule remains in upgrades.ts; prices and receipts stay frozen.
    const offer = content.upgrades.find(u => u.id === id), receipt = save.upgrades.owned.find(u => u.id === id);
    const status = !offer ? 'unknown' : receipt ? 'owned' : save.room !== 'museum' ? 'notHere'
      : id === 'helper-tools' && !save.helpers.owned.length ? 'helperFirst'
        : id !== 'helper-tools' && !progress.displayedExhibitIds.length ? 'displayFirst'
          : save.economy.coins < offer.cost ? 'insufficient' : 'ready';
    return { status, offer: offer ?? null, receipt: receipt ?? null };
  };
  const visitors = () => {
    const waiting = save.visitors.visits.filter(v => v.paid === 0).length, admitted = save.visitors.visits.length - waiting;
    const first = save.visitors.visits.find(v => v.paid === 0);
    return { price: progress.ticketPrice, capacity: content.capacity, waiting, admitted,
      arrivalSeconds: content.visitors.arrivalSeconds[Math.min(2, Math.max(0, progress.displayedExhibitIds.length - 1))],
      canArrive: save.room === 'museum' && progress.ticketPrice > 0 && waiting < content.capacity.waiting && Number.isSafeInteger(save.visitors.nextId + 1),
      firstUnpaidId: first?.id ?? null, ledger: save.visitors.sales, totals: ledgerTotals(save.visitors.sales)!,
      lockedVisits: save.visitors.visits, pendingRevenue: save.pendingTicketRevenue };
  };
  const canAccountTicket = () => {
    const ledger = recordTicketSale(save.visitors.sales, progress.ticketPrice);
    if (!ledger) return false;
    let lifetime = content.startingCoins + ledgerTotals(ledger)!.income;
    if (!Number.isSafeInteger(lifetime)) return false;
    for (const manifest of Object.values(save.economy.sites)) for (const id of manifest.claimed) {
      lifetime += manifest.outcomes[id]; if (!Number.isSafeInteger(lifetime)) return false;
    }
    return true;
  };
  return Object.freeze({ content, progress, site, find, inventory, standAvailable, purchase, siteAccess, canTravel, allRecovered, completionPhase,
    canPlace: (exhibit: string, part: string, target: string) => save.room === 'museum' && part === target && standAvailable(exhibit)
      && content.exhibits.some(e => e.id === exhibit && e.parts.includes(part)) && inventory().some(p => p.id === part),
    storedFinds: (id = save.activeSiteId) => Object.keys(save.custody).filter(f => save.custody[f].siteId === id && save.custody[f].location === 'storage'),
    carriedFinds: (id = 'helper-1') => Object.keys(save.custody).filter(f => save.custody[f].location === 'delivery' && save.custody[f].helperId === id),
    manualDiscovery: () => content.discoveries.find(d => site(save.activeSiteId)!.requiredDiscoveryIds.includes(d.id)
      && terrainFindExposed(save, d.id) && !save.collected.includes(d.id) && !save.custody[d.id]) ?? null,
    helperPurchaseStatus, usefulSoil,
    canAssignHelper: (id: string | null) => !!save.helpers.owned.length && save.helpers.owned[0].siteId !== id && !busy() && (id === null || siteOwned(id)),
    upgrade,
    effects: freeze({ walk: save.upgrades.owned.some(u => u.id === 'boots') ? content.effects.walk : 1,
      shovel: save.upgrades.owned.some(u => u.id === 'shovel') ? content.effects.shovel : 1,
      helper: save.upgrades.owned.some(u => u.id === 'helper-tools') ? content.effects.helper : 1 }),
    visitors,
    canAdmit: (id: number, position: Point, readyAtDesk: boolean) => save.room === 'museum' && readyAtDesk && progress.ticketPrice > 0
      && visitors().firstUnpaidId === id && visitors().admitted < content.capacity.admitted
      && Math.hypot(position.x - content.cashier.x, position.z - content.cashier.z) <= content.cashier.radius
      && Number.isSafeInteger(save.economy.coins + save.pendingTicketRevenue + progress.ticketPrice) && canAccountTicket(),
    layout: () => ({ floor: content.floor, stands: content.stands.filter(s => standAvailable(s.id)),
      spots: content.spots.filter(s => standAvailable(s.id)),
      purchases: content.spots.filter(s => !standAvailable(s.id) && rules.exhibits.some(e => e.id === s.id && e.stand === progress.nextStandId))
        .map(s => ({ id: `stand-${s.id}`, x: s.x, z: s.z })),
      reserved: content.stands.find(s => s.id === 'walchia')!, walchia: standAvailable('walchia') }),
  });
}
