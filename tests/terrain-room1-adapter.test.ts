import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveTerrainRoom1 } from '../src/game/terrain-room1-adapter.ts';
import { migrateSchema26Terrain } from '../src/persistence/terrain-migration.ts';
import { createTerrainGame } from '../src/persistence/terrain-save.ts';
import { parseRoom1Game } from '../src/persistence/room1-game-save.ts';
import { parseMvpSave } from '../src/persistence/mvp-save.ts';
import { createRoom1Game, migrateRoom1Game } from '../src/game/room1-economy.ts';
import type { Room1GameSave } from '../src/game/room1-economy.ts';
import { ROOM1_EXHIBITS, ROOM1_PARTS, exhibitsFor } from '../src/content/exhibit.ts';
import { ROOM1_SITES, ROOM1_DISCOVERIES, sitesFor } from '../src/content/journey.ts';
import { PURCHASES } from '../src/content/purchases.ts';
import { EARLY_PERMIAN_STANDS } from '../src/content/early-permian-layout.ts';
import { findBurial } from '../src/game/burial.ts';
import { purchaseStatus, purchaseCost, remainingPurchaseCost, museumJourney, standAvailable,
  advanceMuseum, buyPurchase, placeOwnedGroup } from '../src/game/purchases.ts';
import { sitePurchaseStatus, sitePrice, siteOwned, travelTo } from '../src/game/world-map.ts';
import { inventory } from '../src/game/assembly.ts';
import { allSiteRecovered, isUncovered } from '../src/game/journey.ts';
import { completionPhase } from '../src/game/site-completion.ts';
import { storedFinds, carriedFinds, canCleanStored, manualDiscovery } from '../src/game/storage.ts';
import { helperPurchaseStatus, assignHelper } from '../src/game/helpers.ts';
import { upgradeStatus } from '../src/game/upgrades.ts';
import { playerWalkRate, playerDigRate, helperWorkRate } from '../src/game/upgrade-stats.ts';
import { ticketPrice, visitorCapacity, canArrive, arrivalSeconds, payVisitor, arriveVisitor, ticketIncome } from '../src/game/visitors.ts';
import { CASHIER_STATION } from '../src/content/visitors.ts';
import { museumLayout } from '../src/game/museum-layout.ts';
import { mvpDisplays, nextMvpStand, mvpSiteEligible, room1Complete } from '../src/game/mvp-progression.ts';
import { room1BeforeSite2, threeRoom1Displays, recoverWalchia } from './helpers/walchia-fixture.ts';
import { mvpRecoveredFirst, mvpDisplay } from './helpers/mvp-fixture.ts';

const historical = JSON.parse(readFileSync(new URL('./fixtures/save-compatibility.json', import.meta.url), 'utf8'));
function translated(old: Room1GameSave) {
  const r = migrateSchema26Terrain(old); assert.equal(r.kind, 'migrated');
  if (r.kind !== 'migrated') throw Error(JSON.stringify(r)); return r.save;
}
function view(old: Room1GameSave) { const v = resolveTerrainRoom1(translated(old)); assert.ok(v); return v; }
function fullRoom() {
  const s = buyPurchase(recoverWalchia(threeRoom1Displays()), 'stand-walchia');
  return advanceMuseum(s, placeOwnedGroup(s, 'walchia', 'walchia-whole', 'walchia-whole')) as Room1GameSave;
}
const fixtures = () => [createRoom1Game(42), migrateRoom1Game(mvpRecoveredFirst()),
  migrateRoom1Game(mvpDisplay(buyPurchase(mvpRecoveredFirst(), 'stand-dimetrodon'), 'dimetrodon')),
  migrateRoom1Game(room1BeforeSite2()), threeRoom1Displays(), fullRoom(),
  ...Object.values(historical).map(s => { const old = parseRoom1Game(JSON.stringify(s), 42); assert.ok(old); return old; })];

test('Room 1 adapter: four exhibits, fourteen parts/discoveries and unchanged site membership', () => {
  const v = view(createRoom1Game(42));
  assert.deepEqual(v.content.exhibits, ROOM1_EXHIBITS); assert.deepEqual(v.content.parts, ROOM1_PARTS);
  assert.deepEqual(v.content.discoveries.map(d => d.id), ROOM1_DISCOVERIES.map(d => d.id));
  assert.deepEqual(v.site('courtyard-dig'), ROOM1_SITES[0]); assert.deepEqual(v.site('eryops-dig'), ROOM1_SITES[1]);
  assert.ok(v.site('courtyard-dig')!.requiredDiscoveryIds.includes('trilobite-slab'));
  assert.ok(v.site('eryops-dig')!.requiredDiscoveryIds.includes('walchia-slab'));
  assert.equal(v.site('future-site-03'), null); assert.equal(v.find('unknown'), null);
  assert.deepEqual(v.content.stands, EARLY_PERMIAN_STANDS);
});

test('Room 1 adapter: every fossil footprint, burial layer and surface height matches schema 26', () => {
  const v = view(createRoom1Game(42));
  for (const s of ROOM1_SITES) for (const id of s.requiredDiscoveryIds) {
    const actual = v.find(id)!, expected = findBurial(s, id);
    assert.equal(actual.siteId, s.id); assert.deepEqual(actual.burial.coverage, expected.coverage);
    for (const c of s.cells.filter(c => c.discoveryId === id)) assert.equal(actual.burial.heightAt(c.x, c.z), expected.heightAt(c.x, c.z));
  }
});

test('Room 1 adapter: required discoveries, exposure, closure and completion phases match historical fixtures', () => {
  for (const old of fixtures()) {
    const v = view(old), journey = museumJourney(old);
    assert.equal(v.completionPhase(), completionPhase(journey));
    for (const s of ROOM1_SITES) {
      assert.equal(v.allRecovered(s.id), allSiteRecovered(journey, s));
      for (const id of s.requiredDiscoveryIds) assert.equal(v.find(id)!.exposed, isUncovered(journey, id));
    }
  }
  const three = threeRoom1Displays(); assert.equal(view(three).allRecovered('eryops-dig'), false, 'Walchia is required');
});

test('Room 1 adapter: stand prices, partial payments, prerequisites and initial room stay current', () => {
  for (const old of fixtures()) {
    const v = view(old);
    for (const offer of [...PURCHASES, { id: 'future-stand' }]) {
      const q = v.purchase(offer.id);
      assert.equal(q.status, purchaseStatus(old, offer.id), offer.id);
      assert.equal(q.price, purchaseCost(old, offer.id)); assert.equal(q.remaining, remainingPurchaseCost(old, offer.id));
    }
    assert.equal(v.progress.nextStandId, nextMvpStand(old) ?? null);
    assert.deepEqual(v.progress.ownedRoomIds, ['permian-room-1']);
  }
});

test('Room 1 adapter: world-map prices, eligibility and camp/pit access preserve current rules', () => {
  for (const old of fixtures()) {
    const v = view(old);
    for (const id of ['courtyard-dig', 'eryops-dig', 'future-site-03', 'unknown']) {
      assert.equal(v.siteAccess(id).status, sitePurchaseStatus(old, id));
      assert.equal(v.siteAccess(id).price, sitePrice(old, id));
      assert.equal(v.siteAccess(id).owned, siteOwned(old, id));
      assert.equal(v.siteAccess(id).eligible, mvpSiteEligible(old, id));
      for (const kind of ['site-camp', 'site-pit'] as const) {
        const target = { kind, siteId: id };
        assert.equal(v.canTravel(target), travelTo(old, target) !== old);
      }
    }
    assert.equal(v.canTravel({ kind: 'hub' }), travelTo(old, { kind: 'hub' }) !== old);
  }
});

test('Room 1 adapter: assembly inventory and placement permissions preserve fossil provenance', () => {
  for (const old of fixtures()) {
    const v = view(old); assert.deepEqual(v.inventory(), inventory(museumJourney(old)));
    for (const e of ROOM1_EXHIBITS) {
      assert.equal(v.standAvailable(e.id), standAvailable(old, e.id));
      for (const p of e.parts) assert.equal(v.canPlace(e.id, p, p),
        placeOwnedGroup(old, e.id, p, p).placed.length > old.placed.length);
    }
    assert.equal(v.canPlace('walchia', 'walchia-whole', 'wrong'), false);
  }
});

test('Room 1 adapter: stored/carried/manual finds and storage cleaning retain original sites', () => {
  for (const old of fixtures()) {
    const v = view(old); assert.deepEqual(v.storedFinds(), storedFinds(old)); assert.deepEqual(v.carriedFinds(), carriedFinds(old));
    assert.equal(v.manualDiscovery()?.id, manualDiscovery(old)?.id);
    for (const id of ROOM1_DISCOVERIES.map(d => d.id)) {
      assert.equal(v.find(id)!.canCleanStored, canCleanStored(old, id));
      assert.deepEqual(v.find(id)!.custody, old.custody[id] ?? null);
    }
  }
});

test('Room 1 adapter: visitor price, waiting/admitted limits and ledger values remain separate', () => {
  for (const old of fixtures()) {
    const v = view(old), q = v.visitors();
    assert.equal(q.price, ticketPrice(old)); assert.deepEqual(q.capacity, visitorCapacity(old));
    assert.equal(q.canArrive, canArrive(old)); assert.equal(q.arrivalSeconds, arrivalSeconds(old));
    assert.deepEqual(q.ledger, old.visitors.sales); assert.equal(q.totals.income, ticketIncome(old.visitors.sales));
    assert.deepEqual(q.lockedVisits, old.visitors.visits); assert.equal(q.pendingRevenue, old.pendingTicketRevenue);
  }
});

test('Room 1 adapter: admission readiness matches real accounting and prevents duplicate or unattended sales', () => {
  let old = arriveVisitor(fullRoom()); const id = old.visitors.nextId - 1;
  for (const ready of [false, true]) for (const point of [CASHIER_STATION, { x: 99, z: 99 }])
    assert.equal(view(old).canAdmit(id, point, ready), payVisitor(old, id, point, ready) !== old);
  const before = structuredClone(old), v = view(old); assert.equal(v.canAdmit(id, CASHIER_STATION, true), true); assert.deepEqual(old, before);
  old = payVisitor(old, id, CASHIER_STATION, true);
  assert.equal(view(old).canAdmit(id, CASHIER_STATION, true), false);
  assert.equal(view(old).visitors().lockedVisits.find(x => x.id === id)!.paid, 12);
  assert.equal(view(old).visitors().pendingRevenue, before.pendingTicketRevenue + 12);
  for (let i = 0; i < 5; i++) { old = arriveVisitor(old); old = payVisitor(old, old.visitors.nextId - 1, CASHIER_STATION, true); }
  old = arriveVisitor(old); const full = view(old);
  assert.equal(full.visitors().admitted, 6); assert.equal(full.visitors().canArrive, true);
  assert.equal(full.canAdmit(old.visitors.nextId - 1, CASHIER_STATION, true), false);
});

test('Room 1 adapter: helper purchase and assignment eligibility match current commands', () => {
  for (const old of fixtures()) {
    const v = view(old); assert.equal(v.helperPurchaseStatus(), helperPurchaseStatus(old));
    for (const id of [null, 'courtyard-dig', 'eryops-dig', 'unknown'])
      assert.equal(v.canAssignHelper(id), assignHelper(old, id) !== old);
  }
});

test('Room 1 adapter: upgrade receipts, prices and effects are retained; native exhaustion no longer gates purchases', () => {
  for (const old of fixtures()) {
    const v = view(old);
    for (const id of ['boots', 'shovel', 'helper-tools', 'unknown']) {
      const historical = upgradeStatus(old, id), native = v.upgrade(id);
      const expected = historical === 'exhausted' ? old.economy.coins < native.offer!.cost ? 'insufficient' : 'ready' : historical;
      assert.equal(native.status, expected);
    }
    for (const r of old.upgrades.owned) assert.deepEqual(v.upgrade(r.id).receipt, r);
    assert.deepEqual(v.effects, { walk: playerWalkRate(old), shovel: playerDigRate(old), helper: helperWorkRate(old) });
  }
});

test('Room 1 adapter: layout offers, stand visibility, four-display completion and admission match', () => {
  for (const old of fixtures()) {
    const v = view(old), layout = museumLayout(old), q = v.layout();
    assert.deepEqual(q.floor, layout.floor); assert.deepEqual(q.spots, layout.spots);
    assert.deepEqual(q.purchases, layout.purchases); assert.equal(q.walchia, layout.walchia);
    assert.deepEqual(v.progress.displayedExhibitIds, mvpDisplays(old)); assert.equal(v.progress.room1Complete, room1Complete(old));
  }
  assert.equal(view(threeRoom1Displays()).progress.room1Complete, false);
  assert.equal(view(fullRoom()).progress.room1Complete, true); assert.equal(view(fullRoom()).visitors().price, 12);
});

test('Room 1 adapter: unknown contracts, site revisions and future schemas fail closed', () => {
  for (const change of [
    (s: any) => { s.gameplayContract.id = 'unknown'; }, (s: any) => { s.gameplayContract.revision = 2; },
    (s: any) => { s.version = 28; }, (s: any) => { s.version = 100; },
    (s: any) => { s.terrain['courtyard-dig'].contentRevision = 2; },
    (s: any) => { s.terrain['courtyard-dig'].contractRevision = 2; },
  ]) { const s = structuredClone(createTerrainGame(42)); change(s); assert.equal(resolveTerrainRoom1(s), null); }
  for (const s of [null, {}, createRoom1Game(42)]) assert.equal(resolveTerrainRoom1(s), null);
});

test('Room 1 adapter: historical readers/catalogs remain unchanged; querying never mutates state', () => {
  const old = fullRoom(), oldRaw = JSON.stringify(old), s = translated(old), before = structuredClone(s), v = resolveTerrainRoom1(s)!;
  v.inventory(); v.layout(); v.visitors(); v.find('walchia-slab'); v.helperPurchaseStatus(); v.purchase('stand-walchia');
  assert.deepEqual(s, before); assert.equal(JSON.stringify(old), oldRaw);
  assert.ok(parseRoom1Game(oldRaw, 42)); assert.equal(parseRoom1Game(JSON.stringify(s), 42), null);
  assert.equal(parseMvpSave(JSON.stringify(s), 42), null);
  assert.equal(exhibitsFor({ version: 25 }).length, 3); assert.equal(exhibitsFor({ version: 26 }).length, 4);
  assert.equal(sitesFor({ version: 25 })[1].requiredDiscoveryIds.includes('walchia-slab'), false);
  assert.ok(Object.isFrozen(v.content.sites[1].cells)); assert.ok(Object.isFrozen(v.content.parts));
});

test('Room 1 adapter: changing a live catalog cannot reinterpret the frozen Room 1 revision', () => {
  const grid = ROOM1_SITES[1].grid, price = PURCHASES[0].cost;
  try {
    ROOM1_SITES[1].grid = { ...grid, levels: 32 };
    (PURCHASES[0] as { cost: number }).cost = 999;
    const v = resolveTerrainRoom1(createTerrainGame(42))!;
    assert.equal(v.site('eryops-dig')!.grid.levels, 2); assert.equal(v.purchase('stand-dimetrodon').price, 12);
  } finally { ROOM1_SITES[1].grid = grid; (PURCHASES[0] as { cost: number }).cost = price; }
});
