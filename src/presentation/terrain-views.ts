// Inactive pure scene/UI inputs. No Babylon, DOM, browser storage, legacy save
// projection, mutation command or speculative event generation belongs here.
import { freeze } from '../persistence/contracts/journey-v12.ts';
import { validateTerrainGame, resolveSavedTerrain } from '../persistence/terrain-save.ts';
import type { TerrainGameSave, TerrainSaveIssue } from '../persistence/terrain-save.ts';
import { room1TerrainContent } from '../persistence/contracts/room1-terrain-v1.ts';
import { createTerrainQuerySnapshot, resolveTerrainRoom1, resolveRoom1TerrainGeometry } from '../game/terrain-room1-adapter.ts';
import { resolveTerrainGameplay } from '../game/terrain-progression.ts';
import { resolveTerrainFossils } from '../game/terrain-fossils.ts';
import { activeTerrainLayer, exposedTerrainBlock } from '../game/terrain.ts';
import { createTerrainGeometry } from '../game/terrain-geometry.ts';
import type { TerrainGeometry } from '../game/terrain-geometry.ts';
import { createTerrainMovement } from '../game/terrain-movement.ts';
import { resolveTerrainSiteCompletion, terrainCampObstacles } from '../game/terrain-site-completion.ts';
import { resolveTerrainTravelSpawn } from '../game/terrain-travel.ts';
import { ROOM1_MUSEUM_INTERACTION_V1 } from '../game/terrain-museum.ts';
import { footprint, isWalkable, ROOM_BOUNDS } from '../game/navigation.ts';
import type { Point } from '../game/navigation.ts';
import type { WorldLocation } from '../game/world-map.ts';
import { ROOM1_PRESENTATION_V1 } from './terrain-view-contract.ts';
import type { MuseumRoomViewContract } from './terrain-view-contract.ts';

export type ImmutableView<T> = T extends (...args: never[]) => unknown ? T
  : T extends object ? { readonly [K in keyof T]: ImmutableView<T[K]> } : T;
const immutable = <T>(value: T): ImmutableView<T> => freeze(value) as ImmutableView<T>;

// A layout primitive, not a gameplay resolver. The caller supplies already
// resolved entitlements. Synthetic/future layouts do not register live content.
export function deriveMuseumRoomLayout(definition: MuseumRoomViewContract,
  ownedStandIds: readonly string[], displayedExhibitIds: readonly string[], nextStandId: string | null) {
  const d = structuredClone(definition), edge = footprint(d.floor);
  const stands = d.stands.map(s => ({ ...s, owned: ownedStandIds.includes(s.purchaseId),
    displayed: displayedExhibitIds.includes(s.exhibitId) && ownedStandIds.includes(s.purchaseId) }));
  const interactions = d.interactions.filter(p => stands.some(s => s.exhibitId === p.exhibitId && s.owned));
  const purchases = d.interactions.flatMap(p => {
    const stand = stands.find(s => s.exhibitId === p.exhibitId && s.purchaseId === nextStandId && !s.owned);
    return stand ? [{ id: stand.purchaseId, x: p.x, z: p.z }] : [];
  });
  return immutable({ ...d, stands, interactions, purchases,
    key: `${d.id}:${stands.filter(s => s.owned).map(s => s.purchaseId).join(',')}:${nextStandId ?? ''}`,
    vacant: stands.filter(s => !s.owned && !s.reserved),
    bounds: { minX: edge.minX + d.playerRadius, maxX: edge.maxX - d.playerRadius,
      minZ: edge.minZ + d.playerRadius, maxZ: edge.maxZ - d.playerRadius },
    obstacles: [...stands.filter(s => s.owned || s.reserved).map(footprint), footprint(d.bench),
      ...d.plants.map(footprint), footprint(d.cashier), footprint(d.cash), ...d.posts.map(footprint)] });
}

// Read-only block rendering data for any explicitly resolved geometry. Damage
// affects the current block only; physical and cosmetic elevations stay distinct.
export function deriveTerrainColumns(geometry: TerrainGeometry) {
  const terrain = geometry.terrain, activeLayer = activeTerrainLayer(terrain);
  return immutable({ depth: geometry.depth, bounds: geometry.pitBounds, ladderX: geometry.ladderX, activeLayer,
    columns: terrain.contract.columnIds.map(id => {
      const column = geometry.column(id)!;
      return { id, ...column, neighbors: geometry.neighbors(id),
        layers: terrain.contract.layers.map((layer, index) => ({ index, ...layer, geometry: geometry.layer(index)!,
          state: index < column.completedLayers ? 'removed' as const
            : index === column.completedLayers && column.damage > 0 ? 'damaged' as const : 'intact' as const,
          damage: index === column.completedLayers ? column.damage : 0,
          active: index === activeLayer && index === column.completedLayers })) };
    }) });
}

function buildView(save: TerrainGameSave, session: string) {
  const query = resolveTerrainRoom1(save)!, content = query.content, metadata = ROOM1_PRESENTATION_V1;
  const fossilQueries = resolveTerrainFossils(save);
  if (!fossilQueries) return null;
  const active = resolveRoom1TerrainGeometry(save)!;
  const layouts = metadata.museumRooms.map(room => deriveMuseumRoomLayout(room,
    save.museum.owned.map(o => o.id), query.progress.displayedExhibitIds, query.progress.nextStandId));
  const exhibits = content.exhibits.map(e => {
    const room = layouts.find(r => r.stands.some(s => s.exhibitId === e.id))!;
    const stand = room.stands.find(s => s.exhibitId === e.id)!;
    return { id: String(e.id), roomId: room.id, mode: String(e.mode), text: e.text, missing: e.missing,
      representation: stand.representation, standId: stand.purchaseId, owned: stand.owned, displayed: stand.displayed,
      parts: e.parts.map(id => {
        const part = content.parts.find(p => p.id === id)!;
        return { ...part, profileKey: String(id), collected: save.collected.includes(part.discoveryId),
          placed: save.placed.includes(id), canPlace: query.canPlace(e.id, id, id) };
      }) };
  });
  const offers = content.offers.filter(o => o.kind === 'stand').map(offer => {
    const state = query.purchase(offer.id);
    return { ...offer, ...metadata.purchaseLabels.find(label => label.id === offer.id)!, ...state,
      receipt: save.museum.owned.find(o => o.id === offer.id) ?? null,
      deposit: save.payments.partial[offer.id as keyof typeof save.payments.partial] ?? 0,
      canBuy: state.status === 'ready', canContribute: ['ready', 'insufficient'].includes(state.status) && save.economy.coins > 0,
      contributionRadius: ROOM1_MUSEUM_INTERACTION_V1.contributionRadius,
      position: layouts.flatMap(l => l.purchases).find(p => p.id === offer.id) ?? null };
  });
  const travel = (destination: WorldLocation) => {
    const site = destination.kind === 'hub' ? null : query.site(destination.siteId);
    const predecessorClosed = !site?.requires || save.closedSites.includes(site.requires);
    // C.1's canTravel excludes busy/ownership/pit-entry failures. C.4B.3 also
    // requires the site's predecessor closed, including when entering its camp.
    return { destination, available: query.canTravel(destination) && predecessorClosed,
      current: destination.kind === save.world.location.kind && (destination.kind === 'hub'
        || save.world.location.kind !== 'hub' && destination.siteId === save.world.location.siteId),
      requiresClosedSite: site?.requires ?? null, predecessorClosed };
  };
  const sites = content.sites.map(site => {
    const contract = room1TerrainContent(site.id)!, state = resolveSavedTerrain(save, site.id);
    const geometry = !state ? null : site.id === save.activeSiteId ? active.geometry
      : createTerrainGeometry(state, site, 'room1-two-hit-v1')!;
    const map = metadata.sites.find(m => m.id === site.id)!;
    return { id: String(site.id), map, grid: site.grid, cells: site.cells, interaction: site.interaction,
      materialized: !!state, contract: contract.terrain, contentRevision: contract.contentRevision,
      rewardRevision: contract.rewardRevision, access: query.siteAccess(site.id),
      receipt: save.world.owned.find(o => o.id === site.id) ?? null,
      closed: save.closedSites.includes(site.id), recovered: query.allRecovered(site.id),
      terrain: geometry ? deriveTerrainColumns(geometry) : null,
      travel: [travel({ kind: 'site-camp', siteId: site.id }), travel({ kind: 'site-pit', siteId: site.id })] };
  });
  const completion = resolveTerrainSiteCompletion(save)!;
  const finds = fossilQueries.finds.map(find => ({ ...find,
    definition: content.discoveries.find(d => d.id === find.id)!, profileKeys: find.partIds,
    // Do not infer reward/discovery events from these durable statuses.
    status: find.collected ? 'collected' : find.custody?.location === 'delivery' ? 'delivery'
      : find.custody?.location === 'storage' ? 'stored' : find.cleaning.clean ? 'clean'
        : find.cleaning.progress > 0 ? 'cleaning' : find.exposure.exposed ? 'exposed'
          : find.exposure.visible ? 'partially-visible' : 'buried' }));
  const movement = createTerrainMovement(active.geometry, query.effects.walk)!;
  const digging = save.room === 'excavation' && save.world.location.kind === 'site-pit'
    && query.siteAccess(active.site.id).owned && (!active.site.requires || save.closedSites.includes(active.site.requires))
    && !save.closedSites.includes(active.site.id) && !query.allRecovered(active.site.id);
  const activeLayer = activeTerrainLayer(active.terrain);
  const activeBlocks = !digging ? [] : active.terrain.contract.columnIds.flatMap(id => {
    const block = exposedTerrainBlock(active.terrain, id);
    return block && block.layer === activeLayer ? [block] : [];
  });
  const visitors = query.visitors();
  const activeMap = metadata.sites.find(s => s.id === save.activeSiteId)!;
  const storageBox = save.room === 'excavation'
    ? { x: active.site.interaction.x + 1.5, z: active.site.interaction.z + 0.2 }
    : { x: activeMap.plot.x + 2.3, z: activeMap.plot.z + 0.2 };
  return immutable({ session, contract: metadata.reference,
    location: { room: save.room, world: save.world.location, activeSiteId: String(save.activeSiteId),
      museumRoomId: save.room === 'museum' ? layouts[0].id : null, spawn: resolveTerrainTravelSpawn(save) },
    museum: { layouts, exhibits, roomPurchases: [] as { roomId: string; price: number; available: boolean }[],
      // No later-room geometry or purchase terms exist under this contract.
      receipts: save.museum.owned, roomOwnership: save.rooms, expansionCredit: save.expansionCredit },
    purchases: { stands: offers, upgrades: content.upgrades.map(u => ({ ...query.upgrade(u.id), canBuy: query.upgrade(u.id).status === 'ready' })),
      helper: { ...content.helper, status: query.helperPurchaseStatus(), canBuy: query.helperPurchaseStatus() === 'ready' },
      wallet: save.economy.coins, rates: query.effects },
    sites, destinations: [travel({ kind: 'hub' }), ...sites.flatMap(s => s.travel)],
    camp: { obstacles: terrainCampObstacles(save.activeSiteId) },
    fossils: { finds, cleaning: metadata.cleaning, inventory: query.inventory(),
      manualDiscoveryId: query.manualDiscovery()?.id ?? null },
    storage: { siteId: String(save.activeSiteId), visible: save.room !== 'museum',
      box: storageBox, approach: save.room === 'excavation' ? { x: storageBox.x - 0.7, z: storageBox.z }
        : { x: storageBox.x, z: storageBox.z - 1 }, findIds: query.storedFinds() },
    helpers: save.helpers.owned.map(h => ({ ...h, carriedFindIds: query.carriedFinds(h.id),
      assignments: [{ siteId: null as string | null, available: query.canAssignHelper(null) },
        ...content.sites.map(s => ({ siteId: String(s.id), available: query.canAssignHelper(s.id) }))] })),
    visitors: { ...visitors, queue: layouts[0].queue, cashier: layouts[0].cashier, station: layouts[0].cashierStation,
      cash: layouts[0].cash, entrance: layouts[0].entrance, door: layouts[0].visitorDoor,
      visits: save.visitors.visits.map(v => ({ ...v, admission: v.paid > 0 ? 'admitted' : 'waiting' })),
      canAdmit: (id: number, point: Point, ready: boolean) => query.canAdmit(id, point, ready) },
    completion: { phase: completion.phase, closed: save.closedSites.includes(save.activeSiteId),
      allRecovered: query.allRecovered(save.activeSiteId), target: completion.target, entrance: completion.entrance,
      front: completion.front, remainingBlocks: sites.find(s => s.id === save.activeSiteId)!.terrain!.columns
        .reduce((sum, c) => sum + c.layers.filter(l => l.state !== 'removed').length, 0) },
    progression: { displayedExhibitIds: query.progress.displayedExhibitIds, nextStandId: query.progress.nextStandId,
      ticketPrice: query.progress.ticketPrice, ownedRoomIds: query.progress.ownedRoomIds,
      rooms: layouts.map(room => ({ roomId: room.id, owned: query.progress.ownedRoomIds.includes(room.id),
        complete: query.progress.room1Complete,
        missingExhibitIds: room.stands.filter(s => !s.displayed).map(s => s.exhibitId) })) },
    // Queries share this snapshot's authoritative geometry; widgets never build
    // their own terrain. Position is transient and never changes durable views.
    playerAt: (position: Point) => {
      const support = save.room === 'excavation' ? active.geometry.support(position) : null;
      return immutable({ support,
        walkable: save.room === 'excavation' ? movement.walkable(position)
          : Number.isFinite(position?.x) && Number.isFinite(position?.z) && isWalkable(position, save.room,
            [...(save.room === 'museum' ? layouts[0].obstacles : terrainCampObstacles(save.activeSiteId))], save.room === 'museum' ? layouts[0].bounds : ROOM_BOUNDS),
        reachableBlocks: !support ? [] : activeBlocks.filter(block => active.geometry.withinPlayerReach(block.columnId, position, support.height)) });
    },
  });
}

export type TerrainPresentationView = NonNullable<ReturnType<typeof buildView>>;
export type TerrainPresentationResult = { kind: 'ready'; view: TerrainPresentationView }
  | { kind: 'invalid-source' | 'unsupported-contract' | 'invalid-session'; issues: readonly TerrainSaveIssue[] };

export function resolveTerrainPresentation(value: unknown, session: string): TerrainPresentationResult {
  const issue = (code: string, path: string, message: string) => [{ code, path, message }];
  if (typeof session !== 'string' || !session.trim()) return { kind: 'invalid-session', issues: issue('session', 'session', 'Use the published session.') };
  if (value && typeof value === 'object' && 'version' in value && value.version === 27
    && (!('gameplayContract' in value) || !resolveTerrainGameplay(value.gameplayContract)))
    return { kind: 'unsupported-contract', issues: issue('gameplay-contract', 'gameplayContract', 'No presentation contract is registered for this content.') };
  const checked = validateTerrainGame(value);
  if (!checked.valid) return { kind: 'invalid-source', issues: checked.issues };
  // Keep original helper phases, not the historical reader's load normalization.
  const snapshot = createTerrainQuerySnapshot(value)!;
  const view = buildView(snapshot, session);
  return view ? Object.freeze({ kind: 'ready', view }) : { kind: 'unsupported-contract',
    issues: issue('presentation-contract', 'gameplayContract', 'Fossil geometry could not be resolved.') };
}

const deeplyFrozen = (v: unknown): boolean => !v || typeof v !== 'object'
  || Object.isFrozen(v) && Object.values(v).every(deeplyFrozen);

// Single published identity/session cache, bounded to one save. Mutable and
// shallow-frozen external objects are revalidated on every call. Command
// preparers do not consult this cache and retain their existing validation.
export function createTerrainPresentationCache() {
  let previous: unknown, sessionId: string | null = null, cached: TerrainPresentationResult | null = null;
  return { read(value: unknown, session: string): TerrainPresentationResult {
    if (value === previous && session === sessionId && cached) return cached;
    const result = resolveTerrainPresentation(value, session);
    if (result.kind === 'ready' && deeplyFrozen(value)) { previous = value; sessionId = session; cached = result; }
    else { previous = undefined; sessionId = null; cached = null; }
    return result;
  }, clear() { previous = undefined; sessionId = null; cached = null; } };
}
