import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { captureTerrainVisitorGuard, prepareTerrainVisitorCommand } from '../src/game/terrain-visitors.ts';
import type { TerrainVisitorAction } from '../src/game/terrain-visitors.ts';
import { createTerrainGame, parseTerrainGame, validateTerrainGame } from '../src/persistence/terrain-save.ts';
import type { TerrainGameSave } from '../src/persistence/terrain-save.ts';
import { resolveTerrainRoom1 } from '../src/game/terrain-room1-adapter.ts';
import { ROOM1_PLAY_V1 } from '../src/persistence/contracts/room1-play-v1.ts';
import { ROOM1_VISITOR_LAYOUT_V1 as layout } from '../src/game/terrain-visitor-layout.ts';
import { arriveVisitor, payVisitor, finishVisit, retirePaid } from '../src/game/visitors.ts';
import { collectNearbyTicketRevenue } from '../src/game/cash.ts';
import { ledgerTotals } from '../src/game/ticket-ledger.ts';
import { parseRoom1Game, loadRoom1Game } from '../src/persistence/room1-game-save.ts';
import { prepareTerrainVisitorRestoration } from '../src/game/terrain-visitor-simulation.ts';
import { createCommitter } from '../src/app/commit.ts';
import { startHelperTask, workHelper } from '../src/game/helpers.ts';
import { settleDeliveries } from '../src/game/storage.ts';
import { travelTo } from '../src/game/world-map.ts';
import { ECONOMY } from '../src/content/economy.ts';
import { VISITORS, CASH_PILE } from '../src/content/visitors.ts';
import { captureTerrainMuseumGuard, prepareTerrainMuseumCommand } from '../src/game/terrain-museum.ts';
import { native, visitorCheckpoint, populate, contract, session } from './helpers/terrain-visitor-fixture.ts';

const point = { x: ROOM1_PLAY_V1.cashier.x, z: ROOM1_PLAY_V1.cashier.z };
const cash = { x: layout.cash.x, z: layout.cash.z };
const admit = (s: TerrainGameSave, id = s.visitors.visits.find(v => !v.paid)!.id): TerrainVisitorAction =>
  ({ kind: 'admit', id, fare: resolveTerrainRoom1(s)!.visitors().price, position: point, readyAtDesk: true });
const collect: TerrainVisitorAction = { kind: 'collect-cash', position: cash, previous: cash };
const depart = (s: TerrainGameSave): TerrainVisitorAction => { const v = s.visitors.visits.find(v => v.paid)!;
  return { kind: 'depart', id: v.id, paid: v.paid, position: { ...layout.door } }; };
function command(s: TerrainGameSave, action: TerrainVisitorAction) {
  const guard = captureTerrainVisitorGuard(s, session); assert.ok(guard); return { ...action, guard };
}
function run(s: TerrainGameSave, action: TerrainVisitorAction) {
  const before = structuredClone(s), r = prepareTerrainVisitorCommand(s, command(s, action), session, contract);
  assert.deepEqual(s, before); return r;
}
function prepared(s: TerrainGameSave, action: TerrainVisitorAction) {
  const r = run(s, action); assert.equal(r.kind, 'prepared', JSON.stringify(r)); if (r.kind !== 'prepared') throw Error();
  assert.equal(validateTerrainGame(r.candidate).valid, true);
  const { visitors: _v, economy: _e, pendingTicketRevenue: _p, ...other } = s;
  const { visitors: _nv, economy: _ne, pendingTicketRevenue: _np, ...next } = r.candidate;
  assert.deepEqual(next, other); assert.deepEqual(r.candidate.economy.sites, s.economy.sites);
  return r;
}
function rejected(s: TerrainGameSave, action: TerrainVisitorAction, code: string) {
  const r = run(s, action); assert.equal(r.kind, 'rejected', JSON.stringify(r));
  if (r.kind === 'rejected') assert.equal(r.issues[0].code, code);
  assert.equal('candidate' in r, false); assert.equal('effects' in r, false);
}

test('native visitors: arrival has the exact next identity and no financial effects', () => {
  const old = visitorCheckpoint(), s = native(old), r = prepared(s, { kind: 'arrive', nextId: s.visitors.nextId });
  assert.deepEqual(r.candidate, native(arriveVisitor(old))); assert.deepEqual(r.effects.before, r.effects.after);
  assert.deepEqual(r.candidate.visitors.visits, [{ id: 1, paid: 0 }]); assert.equal(r.candidate.visitors.nextId, 2);
});
test('native visitors: no arrivals before a completed display, outside museum or with stale next identity', () => {
  rejected(createTerrainGame(42), { kind: 'arrive', nextId: 1 }, 'arrival-ineligible');
  rejected(native(travelTo(visitorCheckpoint(), { kind: 'site-camp', siteId: 'courtyard-dig' })), { kind: 'arrive', nextId: 1 }, 'not-here');
  rejected(native(visitorCheckpoint()), { kind: 'arrive', nextId: 2 }, 'stale-visitor');
});
test('native visitors: six waiting plus six admitted are independent capacities', () => {
  const full = native(populate(6, 6)); assert.equal(full.visitors.visits.length, 12);
  rejected(full, { kind: 'arrive', nextId: full.visitors.nextId }, 'arrival-ineligible');
  rejected(full, admit(full), 'admission-ineligible');
  const paidFull = native(populate(6, 0)), r = prepared(paidFull, { kind: 'arrive', nextId: paidFull.visitors.nextId });
  assert.equal(r.candidate.visitors.visits.length, 7);
  const free = prepared(full, depart(full)).candidate;
  prepared(free, admit(free));
});
for (const [displays, price] of [[1, 4], [2, 6], [3, 10], [4, 12]])
  test(`native visitors: ${displays} displays charge frozen fare ${price} to the counter only`, () => {
    const old = arriveVisitor(visitorCheckpoint(displays)), s = native(old), r = prepared(s, admit(s));
    assert.deepEqual(r.candidate, native(payVisitor(old, old.visitors.visits[0].id, point, true)));
    assert.equal(r.effects.fare, price); assert.equal(r.candidate.economy.coins, s.economy.coins);
    assert.equal(r.candidate.pendingTicketRevenue, s.pendingTicketRevenue + price);
    assert.equal(r.effects.after.income - r.effects.before.income, price); assert.equal(r.effects.after.sold - r.effects.before.sold, 1);
    assert.equal(r.candidate.visitors.visits[0].paid, price);
    rejected(r.candidate, admit(s), 'admission-ineligible');
  });
test('native visitors: admission requires first unpaid visitor, attended desk, readiness and current fare', () => {
  const s = native(populate(0, 2)), action = admit(s); assert.equal(action.kind, 'admit'); if (action.kind !== 'admit') throw Error();
  for (const patch of [{ id: 2 }, { id: 500 }, { position: { x: 0, z: 0 } }, { readyAtDesk: false }])
    rejected(s, { ...action, ...patch }, 'admission-ineligible');
  rejected(s, { ...action, fare: 2 }, 'stale-fare');
  const old = travelTo(populate(0, 1), { kind: 'site-camp', siteId: 'courtyard-dig' });
  rejected(native(old), action, 'not-here');
});
test('native visitors: captured event rejects replay, competing financial events, reload and changed session', () => {
  const s = native(populate(0, 1)), c = command(s, admit(s)), next = prepared(s, admit(s)).candidate;
  for (const value of [next, parseTerrainGame(JSON.stringify(next))!])
    assert.equal(prepareTerrainVisitorCommand(value, c, session, contract).kind, 'rejected');
  assert.equal(prepareTerrainVisitorCommand(s, c, 'reset-session', contract).kind, 'rejected');
  const arrived = prepared(s, { kind: 'arrive', nextId: s.visitors.nextId }).candidate;
  assert.equal(prepareTerrainVisitorCommand(arrived, c, session, contract).kind, 'rejected');
});
test('native visitors: completing another exhibit reprices only future admissions and rejects an old fare event', () => {
  let s = native(populate(1, 1)); const captured = command(s, admit(s));
  for (const action of [{ kind: 'buy-stand', id: 'stand-trilobite' },
    { kind: 'place', exhibitId: 'trilobite', partId: 'trilobite-whole', targetId: 'trilobite-whole' }] as const) {
    const r = prepareTerrainMuseumCommand(s, { ...action, guard: captureTerrainMuseumGuard(s, session) }, session, contract);
    assert.equal(r.kind, 'prepared'); if (r.kind !== 'prepared') throw Error(); s = r.candidate;
  }
  assert.equal(s.visitors.visits[0].paid, 4); assert.equal(s.pendingTicketRevenue, 4);
  assert.equal(prepareTerrainVisitorCommand(s, captured, session, contract).kind, 'rejected');
  const r = prepared(s, admit(s)); assert.deepEqual(r.candidate.visitors.sales.counts, { '4': 1, '6': 1 });
  assert.deepEqual(r.candidate.visitors.visits, [{ id: 1, paid: 4 }, { id: 2, paid: 6 }]); assert.equal(r.candidate.pendingTicketRevenue, 10);
});
test('native visitors: paid departure preserves the ticket and pending revenue, rejects unpaid and wrong exit', () => {
  const old = populate(1, 1), s = native(old), action = depart(s), r = prepared(s, action);
  assert.deepEqual(r.candidate, native(finishVisit(old, old.visitors.visits[0].id))); assert.deepEqual(r.effects.before, r.effects.after);
  rejected(r.candidate, action, 'stale-visitor');
  rejected(s, { kind: 'depart', id: 2, paid: 4, position: { ...layout.door } }, 'stale-visitor');
  rejected(s, { kind: 'depart', id: 1, paid: 6, position: { ...layout.door } }, 'stale-visitor');
  rejected(s, { kind: 'depart', id: 1, paid: 4, position: point }, 'not-at-exit');
});
test('native visitors: restoration retires paid tours, preserves waiting IDs and counter cash without replay', () => {
  const old = populate(6, 6), s = native(old), r = prepared(s, { kind: 'retire-paid', reason: 'restore' });
  assert.deepEqual(r.candidate, native(retirePaid(old))); assert.deepEqual(r.effects.before, r.effects.after);
  const loaded = loadRoom1Game({ getItem: () => JSON.stringify(old), setItem() { assert.fail(); }, removeItem() { assert.fail(); } }, 42);
  assert.equal(loaded.kind, 'ready'); if (loaded.kind !== 'ready') throw Error();
  assert.deepEqual(r.candidate, native(loaded.save)); assert.deepEqual(run(r.candidate, { kind: 'retire-paid', reason: 'restore' }), { kind: 'unchanged' });
  const restore = prepareTerrainVisitorRestoration(s, 'restored', contract); assert.equal(restore.kind, 'prepared');
  if (restore.kind === 'prepared') {
    assert.deepEqual(restore.transaction.candidate, r.candidate); assert.equal(restore.runtime.service, 0); assert.equal(restore.runtime.arrival, 0);
    assert.ok(restore.runtime.actors.every(a => !a.paid)); assert.deepEqual(restore.runtime.actors.map(a => a.pose.id), [7, 8, 9, 10, 11, 12]);
    assert.equal(prepareTerrainVisitorRestoration(restore.transaction.candidate, 'again', contract).kind, 'transient');
  }
});
test('native visitors: pending cash transfers exactly once, with ledger and lifetime assets conserved', () => {
  const old = populate(3, 1, 4), s = native(old), r = prepared(s, collect);
  assert.deepEqual(r.candidate, native(collectNearbyTicketRevenue(old, cash)));
  assert.equal(r.effects.collected, s.pendingTicketRevenue); assert.equal(r.effects.after.pending, 0);
  assert.equal(r.effects.before.coins + r.effects.before.pending, r.effects.after.coins + r.effects.after.pending);
  assert.deepEqual(r.candidate.visitors, s.visitors); rejected(r.candidate, collect, 'empty-cash');
});
test('native visitors: cash segment crossing, near miss, wrong room and new sale after collection', () => {
  const old = populate(1, 1), s = native(old), from = { x: cash.x - 3, z: cash.z + 0.85 }, to = { x: cash.x + 3, z: from.z };
  const r = prepared(s, { kind: 'collect-cash', position: to, previous: from });
  assert.deepEqual(r.candidate, native(collectNearbyTicketRevenue(old, to, from)));
  rejected(s, { kind: 'collect-cash', position: { ...to, z: cash.z + 1.2 }, previous: { ...from, z: cash.z + 1.2 } }, 'out-of-reach');
  rejected(native(travelTo(old, { kind: 'site-camp', siteId: 'courtyard-dig' })), collect, 'not-here');
  const later = prepared(r.candidate, admit(r.candidate)).candidate, c = command(s, collect);
  assert.equal(prepareTerrainVisitorCommand(later, c, session, contract).kind, 'rejected');
  assert.equal(prepared(later, collect).effects.collected, 4);
});
test('native visitors: historical ticket buckets and locked paid fares survive new current-fare admissions', () => {
  const fixtures = JSON.parse(readFileSync(new URL('./fixtures/save-compatibility.json', import.meta.url), 'utf8'));
  for (const key of ['managed21', 'managed19', 'deposits21']) {
    const old = parseRoom1Game(JSON.stringify(fixtures[key]), 42)!;
    const home = { ...old, room: 'museum' as const, world: { ...old.world, location: { kind: 'hub' as const } } };
    const arrived = arriveVisitor(home), s = native(arrived), r = prepared(s, admit(s));
    assert.deepEqual(r.candidate, native(payVisitor(arrived, s.visitors.visits.find(v => !v.paid)!.id, point, true)));
    assert.deepEqual(r.candidate.purchaseHistory.sales, s.purchaseHistory.sales);
    for (const visit of s.visitors.visits.filter(v => v.paid)) assert.deepEqual(r.candidate.visitors.visits.find(v => v.id === visit.id), visit);
    for (const [price, count] of Object.entries(s.visitors.sales.counts))
      assert.equal(r.candidate.visitors.sales.counts[price], count + (Number(price) === r.effects.fare ? 1 : 0));
  }
});
test('native visitors: full native validation rejects overflow of lifetime income despite spendable wallet room', () => {
  const s = native(populate(0, 1)), count = Math.floor((Number.MAX_SAFE_INTEGER - 20) / 4);
  s.visitors.sales.counts = { '4': count }; s.visitors.nextId = count + 2;
  s.visitors.visits = [{ id: count + 1, paid: 0 }]; s.economy.coins += count * 4;
  assert.equal(validateTerrainGame(s).valid, true); rejected(s, admit(s), 'admission-ineligible');
});
test('native visitors: malformed commands, unsupported schemas/contracts and corrupt receipts fail without candidates', () => {
  const s = native(populate(0, 1)), c = command(s, admit(s));
  for (const bad of [null, {}, { ...c, kind: 'travel' }, { ...c, id: -1 }, { ...c, amount: 99 }, { ...c, guard: {} },
    { ...c, position: { x: Infinity, z: 0 } }, { ...c, readyAtDesk: 'true' }])
    assert.equal(prepareTerrainVisitorCommand(s, bad, session, contract).kind, 'invalid-command');
  for (const v of [26, 28]) assert.equal(prepareTerrainVisitorCommand({ ...s, version: v }, c, session, contract).kind, 'invalid-source');
  for (const bad of [undefined, { id: 'future', revision: 1 }, { id: 'room1', revision: 2 }])
    assert.equal(prepareTerrainVisitorCommand(s, c, session, bad).kind, 'rejected');
  assert.equal(prepareTerrainVisitorCommand({ ...s, gameplayContract: { id: 'future', revision: 1 } }, c, session, contract).kind, 'invalid-source');
  const corrupt = structuredClone(s); corrupt.visitors.sales.counts['04'] = 1;
  assert.equal(prepareTerrainVisitorCommand(corrupt, c, session, contract).kind, 'invalid-source');
  assert.equal(captureTerrainVisitorGuard(s, ''), null); assert.equal(captureTerrainVisitorGuard({}, session), null);
});
test('native visitors: live mutable economy/timing/cash constants cannot reinterpret native accounting', () => {
  const s = native(populate(0, 1)), expected = prepared(s, admit(s)), starting = ECONOMY.startingCoins, speed = VISITORS.speed, radius = CASH_PILE.pickupRadius;
  try {
    (ECONOMY as { startingCoins: number }).startingCoins = 999; (VISITORS as { speed: number }).speed = 99; CASH_PILE.pickupRadius = 999;
    assert.deepEqual(prepared(s, admit(s)), expected);
    rejected(expected.candidate, { kind: 'collect-cash', position: { x: 0, z: 0 }, previous: { x: 0, z: 0 } }, 'out-of-reach');
  } finally { (ECONOMY as { startingCoins: number }).startingCoins = starting; (VISITORS as { speed: number }).speed = speed; CASH_PILE.pickupRadius = radius; }
});
test('native visitors: active helper work, custody, terrain and all unrelated state remain exact', () => {
  const fixtures = JSON.parse(readFileSync(new URL('./fixtures/save-compatibility.json', import.meta.url), 'utf8'));
  let old = settleDeliveries(parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!);
  const cell = ROOM1_PLAY_V1.sites[1].cells[0]; old = workHelper(startHelperTask(old, cell.id), cell, 0.05);
  const s = native(old); s.room = 'museum'; s.world.location = { kind: 'hub' }; s.helpers.owned[0].phase = 'digging';
  assert.ok(s.helpers.owned[0].task); const r = prepared(s, { kind: 'arrive', nextId: s.visitors.nextId });
  assert.equal(r.candidate.helpers.owned[0].phase, 'digging'); assert.deepEqual(r.candidate.custody, s.custody);
});
for (const kind of ['arrive', 'admit', 'depart', 'retire-paid', 'collect-cash'] as const)
  test(`native visitors: failed ${kind} persists identical bytes on retry and publishes once`, () => {
    const s = native(populate(1, 1)), action: TerrainVisitorAction = kind === 'arrive' ? { kind, nextId: s.visitors.nextId }
      : kind === 'admit' ? admit(s) : kind === 'depart' ? depart(s) : kind === 'retire-paid' ? { kind, reason: 'restore' } : collect;
    const r = prepared(s, action), c = command(s, action); let live = s, raw = JSON.stringify(s), failed = true, published = 0;
    const writes: string[] = [], jobs: (() => void)[] = [];
    const writer = createCommitter<TerrainGameSave>({ getItem: () => raw, removeItem() {}, setItem(_k, v) {
      writes.push(v); assert.equal(published, 0); if (failed) throw Error('quota'); raw = v;
    } }, () => {}, { set(run) { jobs.push(run); return run; }, clear() {} });
    writer.enable(); const publish = (save: TerrainGameSave) => { live = save; published++; };
    assert.equal(writer.commit(r.candidate, publish), 'failed'); assert.equal(live, s); assert.equal(raw, JSON.stringify(s));
    assert.equal(writer.canMutate(), false); assert.equal(writer.commit(r.candidate, publish), 'blocked'); assert.equal(writer.checkpoint(s), false);
    assert.equal(writer.flush(), 'failed'); assert.equal(published, 0); failed = false;
    assert.equal(writer.flush(), 'saved'); assert.equal(new Set(writes).size, 1); assert.deepEqual(live, r.candidate);
    assert.deepEqual(parseTerrainGame(raw), live); assert.equal(published, 1); assert.equal(writer.flush(), 'idle');
    for (const job of jobs) job(); assert.equal(published, 1);
    assert.equal(prepareTerrainVisitorCommand(live, c, session, contract).kind, 'rejected'); writer.dispose();
  });
test('native visitors: deterministic frozen proposals and schema-26 reader isolation', () => {
  const s = native(populate(0, 1)), action = admit(s), a = prepared(s, action); assert.deepEqual(prepared(s, action), a);
  assert.equal(Object.isFrozen(s), false); assert.ok(Object.isFrozen(a.effects)); assert.ok(Object.isFrozen(a.candidate.visitors.sales.counts));
  assert.throws(() => a.candidate.pendingTicketRevenue++, TypeError);
  assert.equal(parseRoom1Game(JSON.stringify(a.candidate), 42), null);
  assert.deepEqual(ledgerTotals(a.candidate.visitors.sales), { sold: 1, income: 4 });
});
