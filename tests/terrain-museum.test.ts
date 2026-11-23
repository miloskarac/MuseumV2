import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { captureTerrainMuseumGuard, prepareTerrainMuseumCommand, ROOM1_MUSEUM_INTERACTION_V1 } from '../src/game/terrain-museum.ts';
import type { TerrainMuseumAction } from '../src/game/terrain-museum.ts';
import { createTerrainGame, validateTerrainGame, parseTerrainGame } from '../src/persistence/terrain-save.ts';
import type { TerrainGameSave } from '../src/persistence/terrain-save.ts';
import { migrateSchema26Terrain } from '../src/persistence/terrain-migration.ts';
import { resolveTerrainRoom1 } from '../src/game/terrain-room1-adapter.ts';
import { ROOM1_PLAY_V1 } from '../src/persistence/contracts/room1-play-v1.ts';
import { ROOM1_GAMEPLAY_REFERENCE } from '../src/game/terrain-progression.ts';
import { createRoom1Game, migrateRoom1Game } from '../src/game/room1-economy.ts';
import type { Room1GameSave } from '../src/game/room1-economy.ts';
import { parseRoom1Game } from '../src/persistence/room1-game-save.ts';
import { advanceMuseum, museumJourney, buyPurchase, placeOwnedGroup, purchaseStatus } from '../src/game/purchases.ts';
import { contributePurchase } from '../src/game/purchase-payments.ts';
import { buyHelper, startHelperTask, workHelper } from '../src/game/helpers.ts';
import { buyUpgrade } from '../src/game/upgrades.ts';
import { playerWalkRate, playerDigRate, helperWorkRate } from '../src/game/upgrade-stats.ts';
import { arriveVisitor, payVisitor, finishVisit } from '../src/game/visitors.ts';
import { collectTicketRevenue } from '../src/game/cash.ts';
import { travelTo } from '../src/game/world-map.ts';
import { settleDeliveries } from '../src/game/storage.ts';
import { PURCHASES, PURCHASE_PAYMENT } from '../src/content/purchases.ts';
import { UPGRADE_EFFECTS } from '../src/content/upgrades.ts';
import { CLEANING_AREAS } from '../src/persistence/contracts/journey-v12.ts';
import { mvpRecoveredFirst } from './helpers/mvp-fixture.ts';
import { createCreditSave } from '../src/game/expansion-credit.ts';
import { migrateMvpSave } from '../src/game/mvp-economy.ts';
import { museumLayout } from '../src/game/museum-layout.ts';
import { room1BeforeSite2, threeRoom1Displays, recoverWalchia } from './helpers/walchia-fixture.ts';
import { createCommitter } from '../src/app/commit.ts';

const contract = ROOM1_GAMEPLAY_REFERENCE, session = 'museum-test-session';
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/save-compatibility.json', import.meta.url), 'utf8'));
function native(old: Room1GameSave) {
  const result = migrateSchema26Terrain(old);
  assert.equal(result.kind, 'migrated', JSON.stringify(result));
  if (result.kind !== 'migrated') throw Error();
  return result.save;
}
function command(save: TerrainGameSave, action: TerrainMuseumAction) {
  const guard = captureTerrainMuseumGuard(save, session); assert.ok(guard);
  return { ...action, guard };
}
function run(save: TerrainGameSave, action: TerrainMuseumAction) {
  const before = structuredClone(save), result = prepareTerrainMuseumCommand(save, command(save, action), session, contract);
  assert.deepEqual(save, before); return result;
}
function prepared(save: TerrainGameSave, action: TerrainMuseumAction) {
  const result = run(save, action); assert.equal(result.kind, 'prepared', JSON.stringify(result));
  if (result.kind !== 'prepared') throw Error();
  assert.equal(validateTerrainGame(result.candidate).valid, true);
  return result;
}
function rejected(save: TerrainGameSave, action: TerrainMuseumAction, code: string) {
  const result = run(save, action); assert.equal(result.kind, 'rejected', JSON.stringify(result));
  if (result.kind === 'rejected') assert.equal(result.issues[0].code, code);
  assert.equal('candidate' in result, false); assert.equal('effects' in result, false);
}
function display(old: Room1GameSave, exhibitId: string) {
  for (const part of ROOM1_PLAY_V1.exhibits.find(e => e.id === exhibitId)!.parts)
    old = advanceMuseum(old, placeOwnedGroup(old, exhibitId as 'dimetrodon', part, part)) as Room1GameSave;
  return old;
}
function earn(old: Room1GameSave, count = 30) {
  for (let i = 0; i < count; i++) {
    old = arriveVisitor(old); const id = old.visitors.nextId - 1;
    old = collectTicketRevenue(finishVisit(payVisitor(old, id, ROOM1_PLAY_V1.cashier, true), id));
  }
  return old;
}
const first = () => migrateRoom1Game(mvpRecoveredFirst());
const one = () => display(buyPurchase(first(), 'stand-dimetrodon'), 'dimetrodon');
const two = () => display(buyPurchase(one(), 'stand-trilobite'), 'trilobite');
const helperReady = () => earn(migrateRoom1Game(room1BeforeSite2()));
const position = (id: string) => {
  const spot = ROOM1_PLAY_V1.spots.find(s => `stand-${s.id}` === id)!;
  return { x: spot.x, z: spot.z };
};
function preserve(before: TerrainGameSave, after: TerrainGameSave, changed: string[]) {
  for (const key of Object.keys(before)) if (!changed.includes(key)) assert.deepEqual(after[key as keyof TerrainGameSave], before[key as keyof TerrainGameSave], key);
  assert.deepEqual(after.economy.sites, before.economy.sites);
}

for (const [id, price, fixture] of [
  ['stand-dimetrodon', 12, first], ['stand-trilobite', 8, one],
  ['stand-eryops', 16, () => earn(two())], ['stand-walchia', 10, () => earn(threeRoom1Displays())],
] as const) test(`native museum: ${id} exact frozen price, receipt, legacy parity and idempotence`, () => {
  const old = fixture(), save = native(old), action = { kind: 'buy-stand', id } as const;
  assert.equal(ROOM1_PLAY_V1.offers.find(o => o.id === id)!.cost, price);
  const r = prepared(save, action);
  assert.deepEqual(r.candidate, native(buyPurchase(old, id)));
  assert.equal(r.effects.wallet.charged, price);
  assert.deepEqual(r.effects.purchase?.receipt, { id, source: 'purchase', paid: price });
  preserve(save, r.candidate, ['economy', 'museum', 'payments']);
  assert.deepEqual(run(r.candidate, action), { kind: 'unchanged' });
  assert.equal(prepareTerrainMuseumCommand(r.candidate, command(save, action), session, contract).kind, 'rejected');
});

test('native museum: exact display-prefix prerequisites, obsolete and unknown offers', () => {
  const s = native(first());
  for (const [id, code] of [['stand-trilobite', 'dimetrodonFirst'], ['stand-eryops', 'trilobiteFirst'], ['stand-walchia', 'eryopsFirst'],
    ['west-wing', 'unknown-purchase'], ['stand-future', 'unknown-purchase']]) rejected(s, { kind: 'buy-stand', id }, code);
  const bought = prepared(s, { kind: 'buy-stand', id: 'stand-dimetrodon' }).candidate;
  const partial = prepared(bought, { kind: 'place', exhibitId: 'dimetrodon', partId: 'tail', targetId: 'tail' }).candidate;
  rejected(partial, { kind: 'buy-stand', id: 'stand-trilobite' }, 'dimetrodonFirst');
  rejected(native(one()), { kind: 'buy-stand', id: 'stand-eryops' }, 'trilobiteFirst');
  rejected(native(two()), { kind: 'buy-stand', id: 'stand-eryops' }, 'insufficient');
});

test('native museum: museum-only purchases and placement; captured wrong site/room is stale', () => {
  const old = buyPurchase(first(), 'stand-dimetrodon'), s = native(old);
  const outside = native(travelTo(old, { kind: 'site-camp', siteId: 'courtyard-dig' }));
  rejected(outside, { kind: 'buy-stand', id: 'stand-trilobite' }, 'notHere');
  rejected(outside, { kind: 'place', exhibitId: 'dimetrodon', partId: 'skull', targetId: 'skull' }, 'notHere');
  const c = command(s, { kind: 'place', exhibitId: 'dimetrodon', partId: 'skull', targetId: 'skull' });
  assert.equal(prepareTerrainMuseumCommand(outside, c, session, contract).kind, 'rejected');
});

test('native museum: one-coin contributions, final receipt and full purchase after a deposit match schema 26', () => {
  const id = 'stand-dimetrodon', action = { kind: 'contribute-stand', id, position: position(id) } as const;
  let old = first(), s = native(old);
  assert.equal(ROOM1_MUSEUM_INTERACTION_V1.contributionRadius, PURCHASE_PAYMENT.radius);
  for (let i = 1; i <= 12; i++) {
    const c = command(s, action), r = prepared(s, action);
    old = contributePurchase(old, id, action.position);
    assert.deepEqual(r.candidate, native(old)); assert.equal(r.effects.wallet.charged, 1);
    assert.equal(r.candidate.museum.owned.some(o => o.id === id), i === 12);
    assert.equal(r.candidate.payments.partial[id], i === 12 ? undefined : i);
    assert.equal(r.effects.purchase!.completed, i === 12);
    s = parseTerrainGame(JSON.stringify(r.candidate))!;
    assert.equal(prepareTerrainMuseumCommand(s, c, session, contract).kind, 'rejected');
  }
  assert.equal(s.economy.coins, 8); assert.deepEqual(run(s, action), { kind: 'unchanged' });
  const deposit = contributePurchase(first(), id, action.position), remaining = prepared(native(deposit), { kind: 'buy-stand', id });
  assert.equal(remaining.effects.wallet.charged, 11); assert.deepEqual(remaining.candidate, native(buyPurchase(deposit, id)));
});

test('native museum: insufficient full balance still permits one coin; zero balance and out-of-range cannot pay', () => {
  const old = earn(two(), 1), s = native(old), id = 'stand-eryops';
  assert.equal(s.economy.coins, 6); rejected(s, { kind: 'buy-stand', id }, 'insufficient');
  let next = s;
  for (let i = 0; i < 6; i++) next = prepared(next, { kind: 'contribute-stand', id, position: position(id) }).candidate;
  assert.equal(next.economy.coins, 0); assert.equal(next.payments.partial[id], 6); assert.equal(next.museum.owned.some(o => o.id === id), false);
  rejected(next, { kind: 'contribute-stand', id, position: position(id) }, 'insufficient');
  rejected(s, { kind: 'contribute-stand', id, position: { x: 100, z: 100 } }, 'out-of-reach');
  rejected(native(first()), { kind: 'contribute-stand', id, position: position(id) }, 'trilobiteFirst');
});

for (const exhibit of ROOM1_PLAY_V1.exhibits) test(`native museum: explicit ${exhibit.mode} placement for ${exhibit.id}`, () => {
  let old = exhibit.id === 'dimetrodon' ? buyPurchase(first(), 'stand-dimetrodon')
    : exhibit.id === 'trilobite' ? buyPurchase(one(), 'stand-trilobite')
      : exhibit.id === 'eryops' ? threeRoom1Displays() : buyPurchase(earn(recoverWalchia(threeRoom1Displays())), 'stand-walchia');
  // The recovered Eryops fixture has a finished display; remove just its placed parts.
  if (exhibit.id === 'eryops') old = { ...old, placed: old.placed.filter(p => !exhibit.parts.includes(p)) };
  let s = native(old);
  for (const partId of [...exhibit.parts].reverse()) {
    const action = { kind: 'place', exhibitId: exhibit.id, partId, targetId: partId } as const;
    const r = prepared(s, action);
    old = advanceMuseum(old, placeOwnedGroup(old, exhibit.id as 'dimetrodon', partId, partId)) as Room1GameSave;
    assert.deepEqual(r.candidate, native(old)); preserve(s, r.candidate, ['placed']);
    assert.equal(r.effects.wallet.charged, 0);
    assert.equal(r.effects.placement!.discoveryId, ROOM1_PLAY_V1.parts.find(p => p.id === partId)!.discoveryId);
    s = r.candidate; assert.deepEqual(run(s, action), { kind: 'unchanged' });
  }
  assert.ok(resolveTerrainRoom1(s)!.progress.displayedExhibitIds.includes(exhibit.id));
});

test('native museum: wrong assembly target is harmless, cross-exhibit and unknown parts rejected', () => {
  const s = native(buyPurchase(first(), 'stand-dimetrodon'));
  rejected(s, { kind: 'place', exhibitId: 'dimetrodon', partId: 'skull', targetId: 'tail' }, 'wrong-target');
  rejected(s, { kind: 'place', exhibitId: 'trilobite', partId: 'skull', targetId: 'skull' }, 'unknown-placement');
  rejected(s, { kind: 'place', exhibitId: 'dimetrodon', partId: 'unknown', targetId: 'unknown' }, 'unknown-placement');
  rejected(s, { kind: 'place', exhibitId: 'unknown', partId: 'skull', targetId: 'skull' }, 'unknown-placement');
  rejected(native(first()), { kind: 'place', exhibitId: 'dimetrodon', partId: 'skull', targetId: 'skull' }, 'stand-required');
});

test('native museum: buried, uncleaned and fully cleaned but uncollected fossils cannot be placed', () => {
  const action = { kind: 'place', exhibitId: 'dimetrodon', partId: 'skull', targetId: 'skull' } as const;
  rejected(native(buyPurchase(createRoom1Game(42), 'stand-dimetrodon')), action, 'not-collected');
  for (const mask of [undefined, [], [CLEANING_AREAS[0]], [...CLEANING_AREAS]]) {
    const s = native(buyPurchase(first(), 'stand-dimetrodon'));
    s.closedSites = []; s.collected = s.collected.filter(id => id !== 'bone-study-head');
    if (mask) s.cleaning['bone-study-head'] = mask;
    rejected(s, action, 'not-collected');
  }
});

test('native museum: undelivered and stored finds retain custody, even when fully cleaned', () => {
  const old = parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!;
  const pending = native(old);
  const entry = Object.entries(pending.custody).find(([, c]) => c.location === 'delivery'); assert.ok(entry);
  const part = ROOM1_PLAY_V1.parts.find(p => p.discoveryId === entry[0])!;
  const exhibit = ROOM1_PLAY_V1.exhibits.find(e => e.parts.includes(part.id))!;
  const hub = structuredClone(pending); hub.room = 'museum'; hub.world.location = { kind: 'hub' };
  assert.equal(validateTerrainGame(hub).valid, true);
  rejected(hub, { kind: 'place', exhibitId: exhibit.id, partId: part.id, targetId: part.id }, 'not-collected');
  hub.custody[entry[0]] = { siteId: entry[1].siteId, location: 'storage' };
  for (const mask of [[], [CLEANING_AREAS[0]], [...CLEANING_AREAS]]) {
    hub.cleaning[entry[0]] = mask;
    rejected(hub, { kind: 'place', exhibitId: exhibit.id, partId: part.id, targetId: part.id }, 'not-collected');
  }
});

test('native museum: helper purchase matches historical ownership and remains available outside the museum', () => {
  for (const old of [helperReady(), travelTo(helperReady(), { kind: 'site-camp', siteId: 'eryops-dig' })]) {
    const s = native(old), action = { kind: 'buy-helper', id: 'helper-1' } as const, r = prepared(s, action);
    assert.deepEqual(r.candidate, native(buyHelper(old))); assert.equal(r.effects.wallet.charged, 60);
    assert.deepEqual(r.effects.helper, { id: 'helper-1', paid: 60, siteId: null, phase: 'idle', task: null });
    preserve(s, r.candidate, ['helpers', 'economy']); assert.deepEqual(run(r.candidate, action), { kind: 'unchanged' });
    rejected(r.candidate, { kind: 'buy-helper', id: 'helper-2' }, 'unknown-helper');
  }
});

test('native museum: helper display, site, balance, exhaustion and busy gates remain intact', () => {
  const action = { kind: 'buy-helper', id: 'helper-1' } as const;
  rejected(native(first()), action, 'displays'); rejected(native(two()), action, 'site');
  rejected(native(migrateRoom1Game(room1BeforeSite2())), action, 'insufficient');
  rejected(native(earn(recoverWalchia(threeRoom1Displays()))), action, 'exhausted');
  const busy = native(first()); busy.closedSites = []; busy.room = 'excavation'; busy.world.location = { kind: 'site-pit', siteId: busy.activeSiteId };
  rejected(busy, action, 'busy');
});

for (const id of ['boots', 'shovel', 'helper-tools'] as const) test(`native museum: ${id} purchase, receipt and effect compatibility`, () => {
  const old = id === 'helper-tools' ? buyHelper(helperReady()) : helperReady(), s = native(old);
  const action = { kind: 'buy-upgrade', id } as const, r = prepared(s, action), legacy = buyUpgrade(old, id);
  assert.deepEqual(r.candidate, native(legacy)); assert.deepEqual(r.effects.upgrade, legacy.upgrades.owned.at(-1));
  assert.equal(r.effects.wallet.charged, ROOM1_PLAY_V1.upgrades.find(u => u.id === id)!.cost);
  assert.deepEqual(r.effects.rates.after, { walk: playerWalkRate(legacy), shovel: playerDigRate(legacy), helper: helperWorkRate(legacy) });
  preserve(s, r.candidate, ['economy', 'upgrades']); assert.deepEqual(run(r.candidate, action), { kind: 'unchanged' });
});

test('native museum: upgrade availability gates, boots after exhaustion, and no digging-power offer', () => {
  rejected(native(first()), { kind: 'buy-upgrade', id: 'boots' }, 'displayFirst');
  rejected(native(one()), { kind: 'buy-upgrade', id: 'boots' }, 'insufficient');
  rejected(native(helperReady()), { kind: 'buy-upgrade', id: 'helper-tools' }, 'helperFirst');
  rejected(native(helperReady()), { kind: 'buy-upgrade', id: 'digging-power' }, 'unknown');
  rejected(native(travelTo(helperReady(), { kind: 'site-camp', siteId: 'eryops-dig' })), { kind: 'buy-upgrade', id: 'boots' }, 'notHere');
  const exhausted = native(earn(recoverWalchia(threeRoom1Displays())));
  rejected(exhausted, { kind: 'buy-upgrade', id: 'shovel' }, 'exhausted');
  prepared(exhausted, { kind: 'buy-upgrade', id: 'boots' });
});

test('native museum: four-exhibit completion, next offers and visitor consequences are derived without visitor mutations', () => {
  const old = buyPurchase(earn(recoverWalchia(threeRoom1Displays())), 'stand-walchia'), s = native(old);
  const r = prepared(s, { kind: 'place', exhibitId: 'walchia', partId: 'walchia-whole', targetId: 'walchia-whole' });
  assert.equal(r.effects.progress.before.ticketPrice, 10); assert.equal(r.effects.progress.after.ticketPrice, 12);
  assert.deepEqual(r.effects.progress.newlyDisplayed, ['walchia']); assert.equal(r.effects.progress.after.room1Complete, true);
  assert.equal(r.effects.progress.after.nextStandId, null);
  assert.deepEqual(r.effects.progress.after.displayedExhibitIds, ['dimetrodon', 'trilobite', 'eryops', 'walchia']);
  preserve(s, r.candidate, ['placed']);
  assert.equal(ROOM1_PLAY_V1.sites[0].requiredDiscoveryIds.includes('trilobite-slab'), true);
});

test('native museum: malformed/unknown commands, schemas, contracts, and sessions fail closed', () => {
  const s = createTerrainGame(42), c = command(s, { kind: 'buy-stand', id: 'stand-dimetrodon' });
  for (const bad of [null, {}, { ...c, kind: 'travel' }, { ...c, amount: 5 }, { ...c, guard: {} },
    { ...c, kind: 'contribute-stand', position: { x: NaN, z: 0 } }, { ...c, kind: 'place' }]) {
    const r = prepareTerrainMuseumCommand(s, bad, session, contract); assert.equal(r.kind, 'invalid-command');
    assert.equal('candidate' in r, false); assert.equal('effects' in r, false);
  }
  for (const version of [26, 28]) assert.equal(prepareTerrainMuseumCommand({ ...s, version }, c, session, contract).kind, 'invalid-source');
  for (const bad of [undefined, { id: 'future', revision: 1 }, { id: 'room1', revision: 2 }, { ...contract, extra: 1 }])
    assert.equal(prepareTerrainMuseumCommand(s, c, session, bad).kind, 'rejected');
  assert.equal(prepareTerrainMuseumCommand({ ...s, gameplayContract: { id: 'future', revision: 1 } }, c, session, contract).kind, 'invalid-source');
  assert.equal(prepareTerrainMuseumCommand(s, c, 'restored-session', contract).kind, 'rejected');
  assert.equal(prepareTerrainMuseumCommand(s, c, '', contract).kind, 'rejected');
  assert.equal(captureTerrainMuseumGuard(s, ''), null); assert.equal(captureTerrainMuseumGuard({}, session), null);
});

test('native museum: stale concurrent commands reject even when the remaining balance could pay again', () => {
  const s = native(helperReady()), c = command(s, { kind: 'buy-upgrade', id: 'boots' });
  const next = prepared(s, { kind: 'buy-upgrade', id: 'shovel' }).candidate;
  const r = prepareTerrainMuseumCommand(next, c, session, contract);
  assert.equal(r.kind, 'rejected'); if (r.kind === 'rejected') assert.equal(r.issues[0].code, 'stale-command');
});

test('native museum: frozen contract is isolated from mutable prices, payment radius and upgrade rates', () => {
  const s = createTerrainGame(42), action = { kind: 'buy-stand', id: 'stand-dimetrodon' } as const;
  const upgradeSource = native(helperReady());
  const expected = prepared(s, action), price = PURCHASES[0].cost, radius = PURCHASE_PAYMENT.radius, rate = UPGRADE_EFFECTS.walk;
  try {
    (PURCHASES[0] as { cost: number }).cost = 999; (PURCHASE_PAYMENT as { radius: number }).radius = 999; UPGRADE_EFFECTS.walk = 99;
    assert.deepEqual(prepared(s, action), expected);
    rejected(s, { kind: 'contribute-stand', id: 'stand-dimetrodon', position: { x: 99, z: 99 } }, 'out-of-reach');
    const boots = prepared(upgradeSource, { kind: 'buy-upgrade', id: 'boots' });
    assert.equal(boots.effects.rates.after.walk, 1.2);
  } finally { (PURCHASES[0] as { cost: number }).cost = price; (PURCHASE_PAYMENT as { radius: number }).radius = radius; UPGRADE_EFFECTS.walk = rate; }
});

test('native museum: historical receipts/deposits and unrelated active helper state are retained exactly', () => {
  for (const fixture of Object.values(fixtures)) {
    const old = parseRoom1Game(JSON.stringify(fixture), 42); if (!old) continue;
    const s = native(old), view = resolveTerrainRoom1(s)!;
    for (const offer of view.content.offers.filter(o => o.kind === 'stand')) {
      if (view.purchase(offer.id).status !== 'ready') continue;
      const r = prepared(s, { kind: 'buy-stand', id: offer.id });
      assert.deepEqual(r.candidate, native(buyPurchase(old, offer.id)));
      assert.deepEqual(r.candidate.purchaseHistory, s.purchaseHistory); assert.deepEqual(r.candidate.expansionCredit, s.expansionCredit);
    }
  }
  let old = settleDeliveries(parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!);
  old = workHelper(startHelperTask(old, ROOM1_PLAY_V1.sites[1].cells[0].id), ROOM1_PLAY_V1.sites[1].cells[0], 0.05);
  const s = native(old); assert.ok(s.helpers.owned[0].task); s.helpers.owned[0].phase = 'digging';
  s.room = 'museum'; s.world.location = { kind: 'hub' };
  const boots = s.upgrades.owned.find(u => u.id === 'boots')!; s.upgrades.owned = s.upgrades.owned.filter(u => u.id !== 'boots'); s.economy.coins += boots.paid;
  const r = prepared(s, { kind: 'buy-upgrade', id: 'boots' }); preserve(s, r.candidate, ['economy', 'upgrades']);
  assert.equal(r.candidate.helpers.owned[0].phase, 'digging');
});

for (const amount of [1, 7, 11]) test(`native museum: inherited Eryops deposit ${amount} stays locked and later completes at the current price`, () => {
  let historical = createCreditSave(42);
  const spot = museumLayout(historical).purchases.find(p => p.id === 'stand-eryops')!;
  for (let i = 0; i < amount; i++) historical = contributePurchase(historical, 'stand-eryops', spot);
  const locked = native(migrateRoom1Game(migrateMvpSave(historical)));
  assert.equal(locked.payments.partial['stand-eryops'], amount);
  assert.equal(resolveTerrainRoom1(locked)!.purchase('stand-eryops').remaining, 16 - amount);
  rejected(locked, { kind: 'buy-stand', id: 'stand-eryops' }, 'trilobiteFirst');
  rejected(locked, { kind: 'contribute-stand', id: 'stand-eryops', position: position('stand-eryops') }, 'trilobiteFirst');
  // Valid eligible checkpoint with the same inherited deposit evidence.
  let old = earn(two()); old.payments.partial['stand-eryops'] = amount;
  old.purchaseHistory.deposits['stand-eryops'] = amount; old.economy.coins -= amount;
  let s = native(old);
  for (let paid = amount; paid < 16; paid++) {
    const r = prepared(s, { kind: 'contribute-stand', id: 'stand-eryops', position: position('stand-eryops') });
    old = contributePurchase(old, 'stand-eryops', position('stand-eryops'));
    assert.deepEqual(r.candidate, native(old)); s = r.candidate;
  }
  assert.equal(s.purchaseHistory.deposits['stand-eryops'], amount);
  assert.deepEqual(s.museum.owned.at(-1), { id: 'stand-eryops', source: 'purchase', paid: 16 });
});

test('native museum: historical completed purchase is not repriced, charged or offered again', () => {
  const old = migrateRoom1Game(migrateMvpSave(buyPurchase(createCreditSave(42), 'stand-eryops'))), s = native(old);
  assert.equal(s.museum.owned.find(o => o.id === 'stand-eryops')!.paid, 12);
  for (const action of [{ kind: 'buy-stand', id: 'stand-eryops' },
    { kind: 'contribute-stand', id: 'stand-eryops', position: position('stand-eryops') }] as const)
    assert.deepEqual(run(s, action), { kind: 'unchanged' });
  assert.equal(s.economy.coins, 8);
});

test('native museum: invalid accounting and collected-with-custody sources are rejected without repair', () => {
  const s = native(buyPurchase(first(), 'stand-dimetrodon')), c = command(s, { kind: 'place', exhibitId: 'dimetrodon', partId: 'skull', targetId: 'skull' });
  for (const mutate of [(v: TerrainGameSave) => { v.economy.coins++; },
    (v: TerrainGameSave) => { v.payments.partial['stand-dimetrodon'] = 12; },
    (v: TerrainGameSave) => { v.custody['bone-study-head'] = { siteId: v.activeSiteId, location: 'storage' }; }]) {
    const bad = structuredClone(s); mutate(bad); const before = structuredClone(bad);
    const r = prepareTerrainMuseumCommand(bad, c, session, contract);
    assert.equal(r.kind, 'invalid-source'); assert.equal('candidate' in r, false); assert.deepEqual(bad, before);
  }
});

test('native museum: preparation is deterministic, independently frozen and does not freeze source state', () => {
  const s = createTerrainGame(42), action = { kind: 'buy-stand', id: 'stand-dimetrodon' } as const;
  const a = prepared(s, action), b = prepared(s, action); assert.deepEqual(a, b);
  assert.ok(Object.isFrozen(a.candidate.museum.owned)); assert.ok(Object.isFrozen(a.effects.purchase));
  assert.equal(Object.isFrozen(s), false); assert.throws(() => a.candidate.economy.coins++, TypeError);
  s.economy.coins = 999; assert.equal(a.candidate.economy.coins, 8);
});

for (const kind of ['purchase', 'partial', 'final', 'placement', 'helper', 'upgrade'] as const)
  test(`native museum: ${kind} failed persistence retries identical candidate and publishes only once`, () => {
    const id = 'stand-dimetrodon'; let old = first();
    if (kind === 'final') for (let i = 0; i < 11; i++) old = contributePurchase(old, id, position(id));
    if (kind === 'placement') old = buyPurchase(old, id);
    if (kind === 'helper' || kind === 'upgrade') old = helperReady();
    const s = native(old), action: TerrainMuseumAction = kind === 'partial' || kind === 'final'
      ? { kind: 'contribute-stand', id, position: position(id) } : kind === 'placement'
        ? { kind: 'place', exhibitId: 'dimetrodon', partId: 'skull', targetId: 'skull' } : kind === 'helper'
          ? { kind: 'buy-helper', id: 'helper-1' } : kind === 'upgrade' ? { kind: 'buy-upgrade', id: 'boots' } : { kind: 'buy-stand', id };
    const c = command(s, action), r = prepared(s, action);
    let live = s, raw = JSON.stringify(s), fail = true, publications = 0;
    const writes: string[] = [], jobs: (() => void)[] = [];
    const writer = createCommitter<TerrainGameSave>({ getItem: () => raw, removeItem() {},
      setItem(_key, value) { writes.push(value); assert.equal(publications, 0); if (fail) throw Error('quota'); raw = value; } }, () => {},
    { set(run) { jobs.push(run); return run; }, clear() {} });
    writer.enable(); const publish = (saved: TerrainGameSave) => { live = saved; publications++; };
    assert.equal(publications, 0); assert.equal(writer.commit(r.candidate, publish), 'failed');
    assert.equal(live, s); assert.equal(raw, JSON.stringify(s)); assert.equal(publications, 0);
    assert.equal(writer.commit(r.candidate, publish), 'blocked'); assert.equal(writer.canMutate(), false);
    assert.equal(writer.checkpoint(s), false); assert.equal(writer.flush(), 'failed');
    fail = false; assert.equal(writer.flush(), 'saved'); assert.deepEqual(live, r.candidate);
    assert.deepEqual(parseTerrainGame(raw), live); assert.equal(publications, 1); assert.equal(new Set(writes).size, 1);
    assert.equal(writer.flush(), 'idle'); for (const job of jobs) job(); assert.equal(publications, 1);
    assert.equal(prepareTerrainMuseumCommand(live, c, session, contract).kind, 'rejected'); writer.dispose();
  });

test('native museum: reset and session replacement discard pending effects through the existing committer', () => {
  for (const cancel of ['reset', 'block'] as const) {
    const s = createTerrainGame(42), c = command(s, { kind: 'buy-stand', id: 'stand-dimetrodon' });
    const r = prepared(s, { kind: 'buy-stand', id: 'stand-dimetrodon' }); let effects = 0;
    const writer = createCommitter<TerrainGameSave>({ getItem: () => null, removeItem() {}, setItem() { throw Error('quota'); } }, () => {}, { set: () => 0, clear() {} });
    writer.enable(); assert.equal(writer.commit(r.candidate, () => effects++), 'failed');
    writer[cancel](); assert.notEqual(writer.flush(), 'saved'); assert.equal(effects, 0);
    assert.equal(prepareTerrainMuseumCommand(createTerrainGame(42), c, 'new-session', contract).kind, 'rejected'); writer.dispose();
  }
});

test('native museum: schema-26 reader and purchase path remain historical and reject native saves', () => {
  const old = createRoom1Game(42); assert.equal(purchaseStatus(old, 'stand-dimetrodon'), 'ready');
  assert.equal(buyPurchase(old, 'stand-dimetrodon').version, 26);
  assert.equal(parseRoom1Game(JSON.stringify(createTerrainGame(42)), 42), null);
  assert.equal(prepareTerrainMuseumCommand(old, {}, session, contract).kind, 'invalid-source');
});
