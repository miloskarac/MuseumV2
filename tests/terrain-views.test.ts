import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveTerrainPresentation, createTerrainPresentationCache, deriveMuseumRoomLayout, deriveTerrainColumns } from '../src/presentation/terrain-views.ts';
import { createTerrainPresentationReader, createTerrainCommittedEffectCursor } from '../src/presentation/terrain-presentation.ts';
import { ROOM1_PRESENTATION_V1 } from '../src/presentation/terrain-view-contract.ts';
import type { TerrainPresentationContract } from '../src/presentation/terrain-view-contract.ts';
import { createTerrainGame, validateTerrainGame } from '../src/persistence/terrain-save.ts';
import { createTerrainQuerySnapshot, resolveTerrainRoom1, resolveRoom1TerrainGeometry } from '../src/game/terrain-room1-adapter.ts';
import { resolveTerrainFossils, prepareTerrainFossilCommand } from '../src/game/terrain-fossils.ts';
import { createTerrainRuntime } from '../src/app/terrain-runtime.ts';
import { resolveTerrainTravelSpawn } from '../src/game/terrain-travel.ts';
import { selectPlayerDigTarget } from '../src/game/terrain-player-digging.ts';
import { createTerrainContract, createSiteTerrain } from '../src/game/terrain.ts';
import { createTerrainGeometry } from '../src/game/terrain-geometry.ts';
import { ROOM1_PLAY_V1 } from '../src/persistence/contracts/room1-play-v1.ts';
import { freeze, CLEANING_AREAS } from '../src/persistence/contracts/journey-v12.ts';
import { createRoom1Game } from '../src/game/room1-economy.ts';
import type { Room1GameSave } from '../src/game/room1-economy.ts';
import { museumLayout } from '../src/game/museum-layout.ts';
import { advanceMuseum, museumJourney } from '../src/game/purchases.ts';
import { contributePurchase } from '../src/game/purchase-payments.ts';
import { travelTo } from '../src/game/world-map.ts';
import { findBurial } from '../src/game/burial.ts';
import { native, visitorCheckpoint, populate } from './helpers/terrain-visitor-fixture.ts';
import { pit, owned, helper, delivery, recovered, harness, session } from './helpers/terrain-coordinator-fixture.ts';
import { storageAnchor, storageApproach } from '../src/content/storage.ts';
import { FUTURE_ROOM_DOOR } from '../src/content/early-permian-layout.ts';
import { CASHIER, CASHIER_STATION, CASH_PILE, VISITOR_ENTRANCE } from '../src/content/visitors.ts';
import { DISCOVERY } from '../src/content/journey.ts';
import { purchaseDefinition } from '../src/content/purchases.ts';

function view(source = createTerrainGame(42), identity = session) {
  const before = structuredClone(source), result = resolveTerrainPresentation(source, identity);
  assert.deepEqual(source, before); assert.equal(result.kind, 'ready', JSON.stringify(result));
  if (result.kind !== 'ready') throw Error(); return result.view;
}
const sorted = (items: readonly unknown[]) => items.map(x => JSON.stringify(x)).sort();
const json = (value: unknown) => JSON.parse(JSON.stringify(value));

for (const count of [0, 1, 2, 3, 4]) test(`native views: complete museum layout and ${count} display progression match schema 26`, () => {
  const old = count ? visitorCheckpoint(count) : createRoom1Game(42), before = structuredClone(old);
  const expected = museumLayout(old), v = view(native(old)), layout = v.museum.layouts[0];
  assert.deepEqual(layout.floor, expected.floor); assert.deepEqual(layout.bounds, expected.bounds);
  assert.deepEqual(sorted(layout.obstacles), sorted(expected.obstacles));
  assert.deepEqual(layout.camera, expected.camera); assert.deepEqual(layout.purchases, expected.purchases);
  assert.deepEqual(layout.interactions.map(s => s.exhibitId), expected.spots.map(s => s.id));
  assert.equal(layout.stands.length, 4); assert.equal(v.museum.exhibits.length, 4);
  assert.equal(v.progression.displayedExhibitIds.length, count);
  for (const e of v.museum.exhibits) {
    const authored = ROOM1_PLAY_V1.exhibits.find(x => x.id === e.id)!;
    assert.deepEqual(e.parts.map(p => p.id), authored.parts);
    assert.equal(e.representation.kind, authored.mode === 'whole' ? 'slab' : 'skeleton');
    for (const part of e.parts) {
      assert.equal(part.profileKey, part.id); assert.equal(part.placed, old.placed.includes(part.id));
      assert.equal(part.collected, old.collected.includes(part.discoveryId));
    }
  }
  assert.deepEqual(old, before); assert.equal(v.progression.rooms[0].complete, count === 4);
});

test('native views: museum furniture, locked door, interaction radii and reserved stand are complete', () => {
  const v = view(), room = v.museum.layouts[0];
  assert.deepEqual(room.cashier, CASHIER); assert.deepEqual(room.cashierStation, CASHIER_STATION);
  assert.deepEqual(room.entrance, VISITOR_ENTRANCE);
  assert.deepEqual({ x: room.cash.x, z: room.cash.z, width: room.cash.width, depth: room.cash.depth },
    { x: CASH_PILE.x, z: CASH_PILE.z, width: CASH_PILE.width, depth: CASH_PILE.depth });
  assert.deepEqual(room.arrival, { x: 5.4, z: 1.6 }); assert.deepEqual(room.initialPlayer, { x: 2.5, z: -2.4 });
  assert.deepEqual(room.doors[0], { ...FUTURE_ROOM_DOOR, id: 'future-room-door', destinationRoomId: null, locked: true });
  assert.equal(room.stands.find(s => s.exhibitId === 'walchia')!.reserved, true);
  assert.equal(room.vacant.length, 3); assert.equal(v.playerAt(room.arrival).walkable, true);
  assert.equal(v.playerAt(room.cashier).walkable, false); assert.deepEqual(v.museum.roomPurchases, []);
  const { mask: _unusedLegacyMask, ...cleaning } = DISCOVERY.cleaning;
  assert.deepEqual(v.fossils.cleaning, cleaning);
});

test('native views: partial stand contributions, receipts and available offers stay separate', () => {
  const old = contributePurchase(createRoom1Game(42), 'stand-dimetrodon', { x: -1.2, z: -2.45 });
  const v = view(native(old)), offer = v.purchases.stands.find(o => o.id === 'stand-dimetrodon')!;
  assert.equal(offer.deposit, 1); assert.equal(offer.remaining, 11); assert.equal(offer.receipt, null);
  assert.equal(offer.canBuy, true); assert.equal(offer.canContribute, true);
  assert.equal(offer.title, purchaseDefinition(offer.id)!.title); assert.equal(offer.hint, purchaseDefinition(offer.id)!.hint);
  assert.equal(v.purchases.stands.find(o => o.id === 'stand-trilobite')!.canBuy, false);
  const purchased = view(native(visitorCheckpoint(1))).purchases.stands.find(o => o.id === 'stand-dimetrodon')!;
  assert.ok(purchased.receipt); assert.equal(purchased.canBuy, false); assert.equal(purchased.canContribute, false);
  assert.ok(!v.purchases.stands.some(o => o.id === 'west-wing'));
});

for (const second of [false, true]) for (const location of ['hub', 'site-camp', 'site-pit'] as const)
  test(`native views: ${second ? 'second' : 'first'} site ${location} geometry and spawn`, () => {
    const site = ROOM1_PLAY_V1.sites[second ? 1 : 0];
    let old = second ? owned() : createRoom1Game(42);
    if (location !== 'hub') old = travelTo(old, { kind: 'site-camp', siteId: site.id });
    if (location === 'site-pit') old = travelTo(old, { kind: 'site-pit', siteId: site.id });
    const save = native(old), v = view(save), s = v.sites.find(s => s.id === site.id)!;
    assert.equal(v.location.world.kind, location); assert.deepEqual(v.location.spawn, resolveTerrainTravelSpawn(save));
    assert.equal(s.contract.layers.length, second ? 2 : 1);
    assert.equal(s.materialized, !!save.terrain[site.id]); assert.equal(s.terrain !== null, s.materialized);
    assert.equal(v.location.museumRoomId, location === 'hub' ? 'permian-room-1' : null);
    if (location !== 'hub') {
      assert.deepEqual(v.storage.box, storageAnchor(old)); assert.deepEqual(v.storage.approach, storageApproach(old));
      assert.equal(v.storage.visible, true);
    }
  });

test('native views: partial block damage, removed layers and support do not collapse into normalized excavation', () => {
  const old = pit(true), site = ROOM1_PLAY_V1.sites[1], a = site.cells[0], b = site.cells[1];
  const save = native(advanceMuseum(old, { ...museumJourney(old),
    dig: { ...old.dig, [a.id]: 0.125, [b.id]: 0.5 } }) as Room1GameSave);
  const v = view(save), siteView = v.sites.find(s => s.id === site.id)!, geometry = resolveRoom1TerrainGeometry(save)!.geometry;
  const ca = siteView.terrain!.columns.find(c => c.id === a.id)!, cb = siteView.terrain!.columns.find(c => c.id === b.id)!;
  assert.equal(ca.layers[0].state, 'damaged'); assert.equal(ca.layers[0].damage, 0.5);
  assert.equal(ca.layers[1].state, 'intact'); assert.equal(cb.layers[0].state, 'removed');
  assert.equal(cb.layers[1].active, false); assert.equal(siteView.terrain!.activeLayer, 0);
  assert.equal(cb.physicalY, -0.7); assert.deepEqual(v.playerAt(b).support, geometry.support(b));
  assert.ok(!v.playerAt(b).reachableBlocks.some(x => x.columnId === b.id));
  assert.ok(v.playerAt(a).reachableBlocks.some(x => x.columnId === a.id));
  assert.equal('dig' in v, false); assert.deepEqual(v.playerAt({ x: NaN, z: 0 }).reachableBlocks, []);
});

test('native views: two-hit cosmetic dent is distinct from physical layer removal', () => {
  const save = structuredClone(native(pit())), site = ROOM1_PLAY_V1.sites[0], cell = site.cells[0];
  save.terrain[site.id].columns[cell.id] = { completedLayers: 0, damage: 1 };
  const col = view(save).sites[0].terrain!.columns[0];
  assert.equal(col.physicalY, 0); assert.ok(col.surfaceY < 0); assert.equal(col.layers[0].state, 'damaged');
});

test('native views: fossil exposure, partial cleaning, collection and profile provenance reuse native queries', () => {
  const old = pit(), site = ROOM1_PLAY_V1.sites[0], id = site.requiredDiscoveryIds[0], burial = findBurial(site, id);
  const exposed = native(advanceMuseum(old, { ...museumJourney(old),
    dig: Object.fromEntries(burial.coverage.map(c => [c.cell.id, 1])) }) as Room1GameSave);
  let v = view(exposed), find = v.fossils.finds.find(f => f.id === id)!;
  assert.equal(find.status, 'exposed'); assert.equal(find.canBrush, true);
  assert.deepEqual(find.exposure.coverage, resolveTerrainFossils(exposed)!.find(id)!.exposure.coverage);
  assert.equal(v.fossils.finds.find(f => f.id === 'trilobite-slab')!.siteId, 'courtyard-dig');
  assert.equal(v.fossils.finds.find(f => f.id === 'walchia-slab')!.siteId, 'eryops-dig');
  exposed.cleaning[id] = [0, 1]; find = view(exposed).fossils.finds.find(f => f.id === id)!;
  assert.equal(find.status, 'cleaning'); assert.equal(find.cleaning.progress, 2 / CLEANING_AREAS.length);
  exposed.cleaning[id] = [...CLEANING_AREAS]; find = view(exposed).fossils.finds.find(f => f.id === id)!;
  assert.equal(find.status, 'clean'); assert.equal(find.canCollect, true);
  const collected = prepareTerrainFossilCommand(exposed, { kind: 'collect', id }); assert.equal(collected.kind, 'prepared');
  if (collected.kind !== 'prepared') throw Error();
  find = view(collected.candidate).fossils.finds.find(f => f.id === id)!;
  assert.equal(find.status, 'collected'); assert.equal(find.visibleInPit, false); assert.equal(find.canCollect, false);
});

test('native views: private helper work, delivery and stored custody remain original-site state', () => {
  const source = helper(), v = view(source);
  assert.deepEqual(v.helpers[0].task, source.helpers.owned[0].task);
  assert.equal(v.helpers[0].phase, source.helpers.owned[0].phase);
  assert.equal(v.helpers[0].assignments.length, 3);
  const carrying = delivery(), carried = view(carrying);
  for (const [id, custody] of Object.entries(carrying.custody)) {
    const f = carried.fossils.finds.find(f => f.id === id)!;
    assert.deepEqual(f.custody, custody); assert.equal(f.siteId, custody.siteId);
    assert.equal(f.visibleInPit, false);
    if (custody.location === 'delivery') { assert.equal(f.status, 'delivery'); assert.equal(f.canBrush, false); }
  }
  const settled = prepareTerrainFossilCommand(carrying, { kind: 'settle-deliveries', reason: 'restore' });
  assert.equal(settled.kind, 'prepared'); if (settled.kind !== 'prepared') throw Error();
  const stored = view(settled.candidate);
  assert.ok(stored.storage.findIds.length > 0); assert.equal(stored.helpers[0].carriedFindIds.length, 0);
  assert.ok(stored.storage.findIds.every(id => stored.fossils.finds.find(f => f.id === id)!.status === 'stored'));
});

test('native views: visitor queue, admission gate and cashier accounting remain authoritative', () => {
  const save = native(populate(2, 3)), v = view(save), query = resolveTerrainRoom1(save)!;
  assert.equal(v.visitors.waiting, 3); assert.equal(v.visitors.admitted, 2); assert.equal(v.visitors.queue.length, 6);
  assert.deepEqual(v.visitors.capacity, { waiting: 6, admitted: 6 });
  assert.equal(v.visitors.pendingRevenue, save.pendingTicketRevenue); assert.deepEqual(v.visitors.ledger, save.visitors.sales);
  const id = v.visitors.firstUnpaidId!;
  assert.equal(v.visitors.canAdmit(id, CASHIER_STATION, true), query.canAdmit(id, CASHIER_STATION, true));
  assert.equal(v.visitors.canAdmit(id, { x: -15, z: 0 }, true), false);
});

test('native views: upgrades and helper offers follow frozen progression', () => {
  for (const save of [createTerrainGame(42), native(visitorCheckpoint(1)), helper()]) {
    const v = view(save), q = resolveTerrainRoom1(save)!;
    assert.equal(v.purchases.helper.status, q.helperPurchaseStatus()); assert.deepEqual(v.purchases.rates, q.effects);
    for (const u of v.purchases.upgrades) assert.deepEqual({ status: u.status, offer: u.offer, receipt: u.receipt }, q.upgrade(u.offer!.id));
  }
});

test('native views: travel closes the C.1 predecessor gap and never grants unknown destinations', () => {
  const save = native(owned()); save.closedSites = [];
  const v = view(save), destination = v.destinations.find(d => d.destination.kind === 'site-camp' && d.destination.siteId === 'eryops-dig')!;
  assert.equal(destination.available, false); assert.equal(destination.predecessorClosed, false);
  assert.equal(view().sites[1].access.owned, false);
  assert.equal(view().destinations.find(d => d.destination.kind === 'site-pit')!.available, false);
  assert.ok(!v.sites.some(s => s.id === 'future-site-03'));
  assert.equal(view().sites[1].terrain, null); assert.equal(view().sites[1].materialized, false);
});

test('native views: cleanup, exit, closed camps and remaining block units', () => {
  const cleanup = view(recovered(false)), exit = view(recovered(true));
  assert.equal(cleanup.completion.phase, 'cleanup'); assert.ok(cleanup.completion.remainingBlocks > 0);
  assert.ok(cleanup.completion.target); assert.ok(cleanup.destinations.every(d => !d.available));
  assert.equal(exit.completion.phase, 'exit'); assert.equal(exit.completion.remainingBlocks, 0);
  const save = native(travelTo(owned(), { kind: 'site-camp', siteId: 'courtyard-dig' })), closed = view(save);
  assert.equal(closed.completion.closed, true);
  assert.equal(closed.sites[0].travel.find(t => t.destination.kind === 'site-pit')!.available, false);
  assert.equal(closed.sites[0].travel.find(t => t.destination.kind === 'site-camp')!.available, true);
});

test('native views: inputs stay mutable and unchanged; all returned data and query results are immutable', () => {
  const save = native(pit()), v = view(save);
  assert.equal(Object.isFrozen(save), false); assert.equal(Object.isFrozen(save.terrain), false);
  assert.throws(() => { (v.museum.layouts[0].floor as { width: number }).width = 2; }, TypeError);
  assert.throws(() => { (v.fossils.finds[0].cleaning.mask as number[]).push(0); }, TypeError);
  const at = v.playerAt(ROOM1_PLAY_V1.sites[0].cells[0]);
  assert.ok(Object.isFrozen(at.support)); assert.ok(Object.isFrozen(at.reachableBlocks));
  save.economy.coins = 0; assert.equal(v.purchases.wallet, 20);
});

test('native views: cache reuses only validated deeply immutable published identity and session', () => {
  const cache = createTerrainPresentationCache(), immutable = createTerrainQuerySnapshot(createTerrainGame(42))!;
  assert.equal(cache.read(immutable, session), cache.read(immutable, session));
  assert.notEqual(cache.read(immutable, session), cache.read(immutable, 'new-session'));
  const mutable = createTerrainGame(42), a = cache.read(mutable, session);
  assert.notEqual(a, cache.read(mutable, session));
  const shallow = Object.freeze(createTerrainGame(42)); assert.equal(cache.read(shallow, session).kind, 'ready');
  shallow.terrain['courtyard-dig'].contractRevision = 99 as 1;
  assert.equal(cache.read(shallow, session).kind, 'invalid-source');
  cache.clear(); assert.equal(cache.read(immutable, session).kind, 'ready');
});

for (const invalid of [null, { version: 26 }, { version: 28 }, { ...createTerrainGame(42), gameplayContract: { id: 'full-museum', revision: 1 } },
  { ...createTerrainGame(42), gameplayContract: { id: 'room1', revision: 2 } }])
  test(`native views: explicit rejection for ${JSON.stringify(invalid && { version: invalid.version, contract: invalid.gameplayContract })}`, () => {
    const before = structuredClone(invalid), result = resolveTerrainPresentation(invalid, session);
    assert.notEqual(result.kind, 'ready'); assert.deepEqual(invalid, before);
    if (invalid?.version === 27) assert.equal(result.kind, 'unsupported-contract');
  });

test('native views: invalid session and terrain contract revisions cannot enter a view', () => {
  assert.equal(resolveTerrainPresentation(createTerrainGame(42), '').kind, 'invalid-session');
  const save = createTerrainGame(42); save.terrain['courtyard-dig'].contentRevision = 2 as 1;
  assert.equal(resolveTerrainPresentation(save, session).kind, 'invalid-source');
});

test('native views: structural fixtures support three layouts, seventeen representations and eight map entries without registration', () => {
  const base = ROOM1_PRESENTATION_V1.museumRooms[0];
  const future: TerrainPresentationContract = { ...structuredClone(ROOM1_PRESENTATION_V1), reference: { id: 'synthetic', revision: 9 },
    museumRooms: [4, 6, 7].map((count, r) => ({ ...structuredClone(base), id: `room-${r}`, queue: Array.from({ length: 6 + 4 * r }, (_, i) => ({ x: i, z: 0 })),
      stands: Array.from({ length: count }, (_, i) => ({ ...base.stands[0], exhibitId: `specimen-${r}-${i}`, purchaseId: `stand-${r}-${i}`,
        representation: { kind: 'synthetic-impression', assetKey: `mesh-${r}-${i}` } })), interactions: [], doors: [] })),
    sites: Array.from({ length: 8 }, (_, i) => ({ ...ROOM1_PRESENTATION_V1.sites[0], id: `synthetic-site-${i}` })) };
  const layouts = future.museumRooms.map(r => deriveMuseumRoomLayout(r, r.stands.map(s => s.purchaseId), [], null));
  assert.equal(layouts.flatMap(l => l.stands).length, 17); assert.equal(layouts[2].queue.length, 14);
  assert.equal(future.sites.length, 8); assert.equal(layouts[1].stands[0].representation.kind, 'synthetic-impression');
  assert.equal(resolveTerrainPresentation({ ...createTerrainGame(42), gameplayContract: future.reference }, session).kind, 'unsupported-contract');
});

test('native views: geometry fixture beyond eight layers has explicit materials and preserved lower damage', () => {
  const contract = createTerrainContract({ siteId: 'synthetic', revision: 2, columnIds: ['a', 'b'], layerHeight: 0.7, baseDurability: 2,
    materials: { soft: { coefficient: 1 }, rock: { coefficient: 2 } }, layerMaterials: [...Array(8).fill('soft'), 'rock'] })!;
  const terrain = createSiteTerrain(contract, { a: { completedLayers: 8, damage: 1 } })!;
  const geometry = createTerrainGeometry(terrain, { id: 'synthetic', grid: { x: 0, z: 0, columns: 2, rows: 1, tileSize: 2 },
    interaction: { x: 0, z: 2 }, cells: [{ id: 'a', row: 0, column: 0, x: -1, z: 0 }, { id: 'b', row: 0, column: 1, x: 1, z: 0 }] }, 'flat')!;
  const v = deriveTerrainColumns(geometry); assert.equal(v.depth.layerCount, 9); assert.equal(v.activeLayer, 0);
  assert.equal(v.columns[0].layers[8].materialId, 'rock'); assert.equal(v.columns[0].layers[8].state, 'damaged');
  assert.equal(v.columns[0].layers[8].active, false); assert.equal(v.columns[0].layers[7].state, 'removed');
});

test('native presentation: failed write holds old views and emits effects only after identical-candidate retry', () => {
  const h = harness(), reader = createTerrainPresentationReader(), initial = h.c.snapshot();
  const effects = createTerrainCommittedEffectCursor(initial.session, initial.generation, initial.revision);
  const first = reader.read(initial); assert.equal(first.kind, 'ready'); if (first.kind !== 'ready') throw Error();
  h.writer.control.fail = true;
  assert.equal(h.send({ family: 'museum', command: { kind: 'buy-stand', id: 'stand-dimetrodon' } }).kind, 'failed');
  const pending = reader.read(h.c.snapshot()); assert.equal(pending.kind, 'ready'); if (pending.kind !== 'ready') throw Error();
  assert.equal(pending.view, first.view); assert.equal(pending.interactionEnabled, false); assert.equal(h.events.length, 0);
  h.writer.control.fail = false; h.c.retry(); assert.equal(h.events.length, 1);
  assert.equal(h.writer.control.attempts[0], h.writer.control.attempts[1]);
  assert.ok(effects.consume(h.events[0])); assert.equal(effects.consume(h.events[0]), null);
  const published = reader.read(h.c.snapshot()); assert.equal(published.kind, 'ready'); if (published.kind !== 'ready') throw Error();
  assert.notEqual(published.view, first.view); assert.equal(published.view.museum.layouts[0].stands[0].owned, true);
  const rebuilt = createTerrainPresentationReader().read(h.c.snapshot()); assert.equal(rebuilt.kind, 'ready');
  if (rebuilt.kind !== 'ready') throw Error(); assert.deepEqual(json(rebuilt.view), json(published.view));
  assert.equal('effects' in rebuilt, false);
  const current = h.c.snapshot(); assert.equal(createTerrainCommittedEffectCursor(session, current.generation, current.revision).consume(h.events[0]), null);
});

test('native presentation: exact swing target is retained independently of durable damage and global selection', () => {
  const save = createTerrainQuerySnapshot(native(pit()))!, runtime = structuredClone(createTerrainRuntime(save, session));
  const cell = ROOM1_PLAY_V1.sites[0].cells[0], input = { position: cell, moving: false, enabled: true, direction: { x: 0, z: 0 } };
  const target = selectPlayerDigTarget(save, input, session)!; runtime.player.position = { x: cell.x, z: cell.z, y: 0.04 };
  runtime.player.swing = { target, elapsed: 0.5, contacted: false };
  const reader = createTerrainPresentationReader(), frame = reader.read({ save, runtime, session, generation: 1, revision: 0,
    state: 'ready', paused: false, restorationRequired: false });
  assert.equal(frame.kind, 'ready'); if (frame.kind !== 'ready') throw Error();
  assert.deepEqual(frame.transient!.swingTarget, target); assert.equal(frame.view.sites[0].terrain!.columns[0].damage, 0);
  assert.equal('effects' in frame, false); assert.ok(Object.isFrozen(frame.transient!.player));
  const staleTarget = structuredClone(runtime); staleTarget.player.swing!.target = { ...target, session: 'obsolete' };
  assert.equal(reader.read({ save, runtime: staleTarget, session, generation: 1, revision: 0,
    state: 'ready', paused: false, restorationRequired: false }).kind, 'invalid-runtime');
  runtime.session = 'obsolete'; assert.equal(reader.read({ save, runtime, session, generation: 1, revision: 0,
    state: 'ready', paused: false, restorationRequired: false }).kind, 'invalid-runtime');
});

test('native presentation: runtime cannot invent payment, custody or arrivals', () => {
  const save = native(populate(0, 1)), runtime = structuredClone(createTerrainRuntime(save, session));
  runtime.visitors.actors[0].pose.paid = true;
  runtime.visitors.actors.push({ ...structuredClone(runtime.visitors.actors[0]), pose: { ...runtime.visitors.actors[0].pose, id: 999 } });
  const frame = createTerrainPresentationReader().read({ save, runtime, session, generation: 1, revision: 0,
    state: 'pending', paused: false, restorationRequired: false });
  assert.equal(frame.kind, 'ready'); if (frame.kind !== 'ready') throw Error();
  assert.equal(frame.transient!.visitors.length, 1); assert.equal(frame.transient!.visitors[0].paid, false);
  assert.equal(frame.interactionEnabled, false);
});

test('native presentation: restoring without a published save exposes no invented scene', () => {
  assert.deepEqual(createTerrainPresentationReader().read({ save: null, runtime: null, session, generation: 1, revision: 0,
    state: 'restoring', paused: false, restorationRequired: true }), { kind: 'unavailable', state: 'restoring' });
});

test('native view boundary has no historical projection, live routing or storage dependencies', () => {
  for (const file of ['terrain-views.ts', 'terrain-presentation.ts', 'terrain-view-contract.ts']) {
    const source = readFileSync(new URL(`../src/presentation/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /JourneyState|museumJourney|version\s*:\s*26|localStorage|sessionStorage|@babylonjs/);
    assert.doesNotMatch(source, /from ['"]\.\.\/content\//);
  }
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  assert.match(main, /startPrototype/); assert.doesNotMatch(main, /terrain-presentation|terrain-views/);
  assert.equal(validateTerrainGame(freeze(createTerrainGame(42))).valid, true);
});
