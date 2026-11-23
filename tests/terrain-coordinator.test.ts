import test from 'node:test';
import assert from 'node:assert/strict';
import { createTerrainCoordinator } from '../src/app/terrain-coordinator.ts';
import type { TerrainCoordinator } from '../src/app/terrain-coordinator.ts';
import { createCommitter } from '../src/app/commit.ts';
import { createTerrainGame, validateTerrainGame } from '../src/persistence/terrain-save.ts';
import { ROOM1_PLAY_V1 } from '../src/persistence/contracts/room1-play-v1.ts';
import { resolveTerrainSiteCompletion } from '../src/game/terrain-site-completion.ts';
import { resolveTerrainFossils } from '../src/game/terrain-fossils.ts';
import { prepareTerrainTravelCommand } from '../src/game/terrain-travel.ts';
import { prepareTerrainMuseumCommand } from '../src/game/terrain-museum.ts';
import { arriveVisitor, payVisitor, finishVisit } from '../src/game/visitors.ts';
import { collectTicketRevenue } from '../src/game/cash.ts';
import { ROOM1_VISITOR_LAYOUT_V1 } from '../src/game/terrain-visitor-layout.ts';
import { native, visitorCheckpoint, populate } from './helpers/terrain-visitor-fixture.ts';
import { harness, controlledWriter, session, sites, player, helper, delivery, recovered, owned } from './helpers/terrain-coordinator-fixture.ts';
const buy = { family: 'museum', command: { kind: 'buy-stand', id: 'stand-dimetrodon' } } as const;
const camp = { family: 'travel', command: { kind: 'travel', destination: { kind: 'site-camp', siteId: sites[0].id } } } as const;

test('coordinator: loading requires explicit persisted restoration before commands or frames', () => {
  const w = controlledWriter(); w.control.automatic = false;
  const result = createTerrainCoordinator(delivery(), session, w.port); assert.equal(result.kind, 'ready'); if (result.kind !== 'ready') throw Error();
  const c = result.coordinator, old = c.snapshot();
  assert.equal(c.dispatch(c.capture('purchase', buy)).kind, 'rejected'); assert.equal(c.step({ seconds: 0.05, direction: { x: 0, z: 0 } }).kind, 'paused');
  assert.equal(c.restore('restore').kind, 'pending'); assert.equal(c.snapshot().save, old.save); assert.equal(c.snapshot().runtime, old.runtime);
  w.complete(); assert.equal(c.snapshot().state, 'ready'); assert.ok(Object.values(c.snapshot().save.custody).every(x => x.location === 'storage'));
});
test('coordinator: synchronous success validates and publishes complete immutable candidate exactly once', () => {
  const source = createTerrainGame(42), original = structuredClone(source), { c, writer, events, send } = harness(source);
  assert.equal(send(buy).kind, 'published'); assert.equal(events.length, 1); assert.equal(writer.control.attempts.length, 1);
  assert.equal(c.snapshot().save.economy.coins, source.economy.coins - 12); assert.equal(events[0].result.kind, 'prepared');
  assert.equal(validateTerrainGame(c.snapshot().save).valid, true); assert.deepEqual(source, original); assert.equal(Object.isFrozen(source), false);
  assert.ok(Object.isFrozen(c.snapshot().save.economy)); assert.ok(Object.isFrozen(events[0].result.effects));
  writer.late(); assert.equal(events.length, 1);
});
test('coordinator: delayed and failed writes retain published save, effects and runtime; exact proposal retry', () => {
  const { c, writer, events, send } = harness(createTerrainGame(42), true), before = c.snapshot();
  assert.equal(send(camp).kind, 'pending'); assert.equal(c.snapshot().save, before.save); assert.equal(c.snapshot().runtime, before.runtime); assert.equal(events.length, 0);
  assert.equal(send(buy).kind, 'rejected'); assert.equal(c.step({ seconds: 9, direction: { x: 1, z: 0 } }).kind, 'paused');
  writer.control.fail = true; assert.equal(c.retry().kind, 'failed'); assert.equal(c.snapshot().state, 'failed');
  assert.equal(c.snapshot().save, before.save); writer.control.fail = false; writer.control.automatic = true;
  assert.equal(c.retry().kind, 'published'); assert.equal(events.length, 1); assert.equal(c.snapshot().save.room, 'outdoors');
  assert.notDeepEqual(c.snapshot().runtime.player.position, before.runtime.player.position);
  assert.equal(new Set(writer.control.attempts).size, 1); assert.equal(c.retry().kind, 'rejected');
});
test('coordinator: actual createCommitter retries identical serialized candidate and never uses checkpoint', () => {
  let raw = '', fail = false, effects = 0; const writes: string[] = [], jobs: (() => void)[] = [];
  const port = createCommitter({ getItem: () => raw, removeItem() { assert.fail('no reset executor'); }, setItem(_k, v) {
    writes.push(v); if (fail) throw Error('quota'); raw = v;
  } }, () => {}, { set(fn) { jobs.push(fn); return fn; }, clear() {} });
  const result = createTerrainCoordinator(createTerrainGame(42), session, port, () => effects++);
  assert.equal(result.kind, 'ready'); if (result.kind !== 'ready') throw Error(); const c = result.coordinator;
  c.restore('boot'); writes.length = 0; effects = 0; fail = true;
  assert.equal(c.dispatch(c.capture('buy', buy)).kind, 'failed'); assert.equal(effects, 0);
  assert.equal(c.retry().kind, 'failed'); fail = false; assert.equal(c.retry().kind, 'published'); assert.equal(effects, 1);
  assert.equal(new Set(writes).size, 1); for (const job of jobs) job(); assert.equal(effects, 1); c.dispose();
});
test('coordinator: rejected, unchanged, ready/query and dependency results are never durable successes', () => {
  const { c, send, events, writer } = harness();
  assert.equal(send({ family: 'museum', command: { kind: 'buy-stand', id: 'stand-eryops' } }).kind, 'rejected');
  assert.equal(send({ family: 'travel', command: { kind: 'travel', destination: { kind: 'hub' } } }).kind, 'unchanged');
  assert.equal(send({ family: 'fossil', command: { kind: 'settle-deliveries', reason: 'travel' } }).kind, 'dependency');
  assert.equal(events.length, 0); assert.equal(writer.control.attempts.length, 0);
  const h = harness(recovered()); const result = h.send({ family: 'completion', command: { kind: 'begin', siteId: sites[0].id, session } });
  assert.equal(result.kind, 'ready'); assert.equal(h.events.length, 0); assert.equal(h.writer.control.attempts.length, 0);
  assert.equal(c.dispatch(c.capture('bad', { family: 'future', command: {} } as never)).kind, 'rejected');
});
test('coordinator: stale sessions, sequences, command IDs and round-trip replays are rejected', () => {
  const { c, send, events } = harness(); const old = c.capture('trip', camp), stale = c.capture('stale', buy);
  assert.equal(c.dispatch({ ...old, session: 'wrong' }).kind, 'rejected'); assert.equal(c.dispatch({ ...old, sequence: NaN }).kind, 'rejected');
  assert.equal(c.dispatch(old).kind, 'published'); assert.equal(c.dispatch(stale).kind, 'rejected');
  send({ family: 'travel', command: { kind: 'travel', destination: { kind: 'hub' } } });
  assert.deepEqual(c.snapshot().save, createTerrainGame(42)); assert.equal(c.dispatch(old).kind, 'rejected');
  assert.equal(c.dispatch(c.capture('trip', buy)).kind, 'rejected'); assert.equal(events.length, 2);
});
test('coordinator: unchanged and rejected command identities are consumed without a save revision', () => {
  const { c, events } = harness(); const before = c.snapshot(), e = c.capture('same', { family: 'visitor', command: { kind: 'retire-paid', reason: 'restore' } });
  assert.equal(c.dispatch(e).kind, 'unchanged'); assert.equal(c.dispatch(e).kind, 'rejected'); assert.equal(c.snapshot().revision, before.revision);
  assert.equal(c.snapshot().sequence, before.sequence + 1); assert.equal(events.length, 0);
});
test('coordinator: reentrant commands, frames and retries cannot run during publication', () => {
  let coordinator: TerrainCoordinator | undefined; const outcomes: string[] = [];
  const h = harness(createTerrainGame(42), false, () => {
    if (!coordinator) return;
    outcomes.push(coordinator.dispatch(coordinator.capture('reentrant', camp)).kind,
      coordinator.step({ seconds: 0.05, direction: { x: 1, z: 0 } }).kind, coordinator.retry().kind);
  }); coordinator = h.c;
  h.send(buy); assert.deepEqual(outcomes, ['rejected', 'paused', 'rejected']); assert.equal(h.events.length, 1);
});
test('coordinator: throwing presentation listener cannot turn a durable success into a retry', () => {
  const h = harness(createTerrainGame(42), false, () => { throw Error('UI'); });
  assert.equal(h.send(buy).kind, 'published'); assert.equal(h.c.snapshot().diagnostic[0].code, 'publication-listener');
  assert.equal(h.c.retry().kind, 'rejected'); assert.equal(h.writer.control.attempts.length, 1);
});
for (const reason of ['reset', 'reload', 'lock-loss'] as const) for (const failed of [false, true])
  test(`coordinator: ${reason} cancels ${failed ? 'failed' : 'pending'} operation before fresh authoritative load`, () => {
    const h = harness(createTerrainGame(42), true); h.writer.control.fail = failed;
    const old = h.c.capture('old', buy); h.c.dispatch(old); h.c.invalidate(reason); h.writer.late();
    assert.equal(h.events.length, 0); assert.equal(h.c.snapshot().state, 'blocked'); assert.equal(h.c.retry().kind, 'rejected');
    assert.equal(h.c.load(createTerrainGame(42), session).kind, 'rejected');
    assert.equal(h.c.load({ version: 28 }, 'bad').kind, 'invalid-source');
    assert.equal(h.c.load(createTerrainGame(99), 'replacement').kind, 'loaded'); assert.equal(h.c.dispatch(old).kind, 'rejected');
    h.writer.late(); assert.equal(h.events.length, 0); assert.equal(h.c.snapshot().save.economy.seed, 99);
    h.writer.control.fail = false; h.writer.control.automatic = true; h.c.restore('new-restore');
    assert.equal(h.events.length, 1); assert.equal(h.c.snapshot().runtime.session, 'replacement');
    assert.equal(h.c.snapshot().runtime.visitors.arrival, 0);
  });
test('coordinator: disposal ignores late callbacks and permanently rejects reacquisition', () => {
  const h = harness(createTerrainGame(42), true); h.send(buy); h.c.dispose(); h.writer.late();
  assert.equal(h.events.length, 0); assert.equal(h.c.snapshot().state, 'disposed'); assert.equal(h.c.load(createTerrainGame(99), 'new').kind, 'rejected');
  assert.equal(h.writer.control.disposes, 1); h.c.dispose(); assert.equal(h.writer.control.disposes, 1);
});
test('coordinator: lock loss from a publication callback wins over cleanup of the old pending slot', () => {
  let c: TerrainCoordinator | undefined; const h = harness(createTerrainGame(42), false, () => { c?.invalidate('lock-loss'); }); c = h.c;
  h.send(buy); assert.equal(c.snapshot().state, 'blocked'); assert.equal(h.events.length, 1);
});
test('coordinator: player result blocks helper work and retires only the affected task without private-work credit', () => {
  const source = helper(true), h = harness(source, true), initial = h.c.snapshot().save;
  assert.equal(h.send(player(initial)).kind, 'pending');
  assert.equal(h.send({ family: 'helper', command: { kind: 'work', session, expected: initial.helpers.owned[0], seconds: 0.05,
    position: sites[1].cells[0] } }).kind, 'rejected');
  assert.deepEqual(h.c.snapshot().save.terrain, initial.terrain); h.writer.complete();
  assert.equal(h.c.snapshot().save.helpers.owned[0].task, null); assert.equal(h.c.snapshot().save.economy.coins, initial.economy.coins);
  const effects = h.events[0].result.effects; assert.ok('helperTasks' in effects);
  if ('helperTasks' in effects) assert.equal(effects.helperTasks[0].reason, 'player-contention');
  const independent = harness(source); independent.send(player(independent.c.snapshot().save, sites[1].cells[2]));
  assert.deepEqual(independent.c.snapshot().save.helpers.owned[0].task, source.helpers.owned[0].task);
});
test('coordinator: helper work uses private candidate, original-site delivery settles atomically with travel', () => {
  const h = harness(helper(), true), s = h.c.snapshot().save;
  assert.equal(h.send({ family: 'helper', command: { kind: 'work', session, expected: s.helpers.owned[0], seconds: 0.05, position: sites[1].cells[0] } }).kind, 'pending');
  assert.deepEqual(h.c.snapshot().save.helpers, s.helpers); h.writer.complete(); assert.ok(h.c.snapshot().save.helpers.owned[0].task!.work > s.helpers.owned[0].task!.work);
  assert.deepEqual(h.c.snapshot().save.terrain, s.terrain);
  const d = delivery(), w = controlledWriter(); w.control.automatic = false; const events: unknown[] = [];
  const made = createTerrainCoordinator(d, session, w.port, e => events.push(e)); assert.equal(made.kind, 'ready'); if (made.kind !== 'ready') throw Error();
  made.coordinator.restore('delivery-museum', 'museum'); assert.deepEqual(made.coordinator.snapshot().save.custody, d.custody);
  w.complete(); assert.equal(made.coordinator.snapshot().save.room, 'museum'); assert.equal(events.length, 1);
  for (const [id, custody] of Object.entries(d.custody)) assert.deepEqual(made.coordinator.snapshot().save.custody[id], { siteId: custody.siteId, location: 'storage' });
});
test('coordinator: brushing and collection preserve masks, custody and exactly-once ownership', () => {
  const s = delivery(); for (const id of Object.keys(s.custody)) s.custody[id] = { siteId: s.custody[id].siteId, location: 'storage' };
  const id = Object.keys(s.custody)[0], h = harness(s);
  for (let y = 0; y <= 1; y += 0.1) h.send({ family: 'fossil', command: { kind: 'brush', id, from: { x: 0, y }, to: { x: 1, y } } });
  assert.ok(resolveTerrainFossils(h.c.snapshot().save)!.find(id)!.canCollect);
  const count = h.events.length; assert.equal(h.send({ family: 'fossil', command: { kind: 'collect', id } }).kind, 'published');
  assert.equal(h.send({ family: 'fossil', command: { kind: 'collect', id } }).kind, 'unchanged'); assert.equal(h.events.length, count + 1);
  assert.equal(h.c.snapshot().save.collected.filter(x => x === id).length, 1); assert.equal(h.c.snapshot().save.custody[id], undefined);
});
test('coordinator: stand purchase and explicit fossil placement match native preparers', () => {
  const h = harness(); h.send(buy); assert.equal(h.send(buy).kind, 'unchanged');
  const old = visitorCheckpoint(1), s = native(old); const last = s.placed.pop()!; // Unplacing retains a legitimate collected part and financial history.
  const p = harness(s), part = ROOM1_PLAY_V1.parts.find(x => x.id === last)!;
  const exhibit = ROOM1_PLAY_V1.exhibits.find(e => e.parts.includes(last))!;
  const op = { kind: 'place', exhibitId: exhibit.id, partId: last, targetId: last } as const;
  const expected = prepareTerrainMuseumCommand(p.c.snapshot().save, { ...op, guard: { session, expected: p.c.snapshot().save } }, session, s.gameplayContract);
  assert.equal(expected.kind, 'prepared'); assert.ok(s.collected.includes(part.discoveryId));
  assert.equal(p.send({ family: 'museum', command: op }).kind, 'published'); if (expected.kind === 'prepared') assert.deepEqual(p.c.snapshot().save, expected.candidate);
});
test('coordinator: visitor admission and cash collection produce one ledger sale and one wallet transfer', () => {
  const h = harness(native(populate(0, 1)), true), s = h.c.snapshot().save;
  const before = s.economy.coins; const id = s.visitors.visits[0].id;
  const position = { x: ROOM1_PLAY_V1.cashier.x, z: ROOM1_PLAY_V1.cashier.z };
  assert.equal(h.send({ family: 'visitor', command: { kind: 'admit', id, fare: 4, position, readyAtDesk: true } }).kind, 'pending');
  assert.equal(h.c.snapshot().save.pendingTicketRevenue, s.pendingTicketRevenue); h.writer.complete();
  assert.equal(h.c.snapshot().save.pendingTicketRevenue, 4); assert.equal(h.c.snapshot().runtime.visitors.actors.find(a => a.pose.id === id)!.pose.paid, true);
  assert.equal(h.send({ family: 'visitor', command: { kind: 'collect-cash', position: { x: 6.85, z: -1.6 }, previous: { x: 6.85, z: -1.6 } } }).kind, 'published');
  assert.equal(h.c.snapshot().save.economy.coins, before + 4); assert.equal(h.c.snapshot().save.pendingTicketRevenue, 0); assert.equal(h.events.length, 2);
  assert.equal(h.send({ family: 'visitor', command: { kind: 'admit', id, fare: 4, position, readyAtDesk: true } }).kind, 'rejected');
});
test('coordinator: Site 2 purchase and first travel materialization publish through the same writer', () => {
  const old = owned(); old.economy.coins += old.world.owned[0].paid; old.world.owned = [];
  const h = harness(native(old)); h.send({ family: 'travel', command: { kind: 'buy-site', siteId: sites[1].id } });
  assert.equal(h.c.snapshot().save.terrain[sites[1].id], undefined);
  const s = h.c.snapshot().save, action = { kind: 'travel', destination: { kind: 'site-camp', siteId: sites[1].id } } as const;
  const expected = prepareTerrainTravelCommand(s, { ...action, guard: { session, sequence: h.c.snapshot().sequence, expected: s } }, session, s.gameplayContract, h.c.snapshot().sequence);
  assert.equal(h.send({ family: 'travel', command: action }).kind, 'published'); if (expected.kind === 'prepared') assert.deepEqual(h.c.snapshot().save, expected.candidate);
  assert.equal(h.events.length, 2);
});
test('coordinator: cleanup reward and lifecycle-only exit/closure have the same persistence gate', () => {
  const h = harness(recovered(), true), before = h.c.snapshot().save;
  assert.equal(h.send({ family: 'completion', command: { kind: 'advance', session, siteId: before.activeSiteId,
    target: resolveTerrainSiteCompletion(before)!.target! } }).kind, 'pending');
  assert.equal(h.c.snapshot().save, before); h.writer.complete(); assert.equal(h.events.length, 1);
  const full = harness(recovered(true), true), c = resolveTerrainSiteCompletion(full.c.snapshot().save)!;
  full.send({ family: 'completion', command: { kind: 'exit-pit', session, siteId: c.site.id, position: c.site.interaction } });
  assert.equal(full.c.snapshot().save.room, 'excavation'); full.writer.complete(); assert.equal(full.events[0].result.kind, 'lifecycle-prepared');
  assert.equal(full.c.snapshot().save.room, 'outdoors'); assert.equal(full.send({ family: 'completion', command: { kind: 'close', session, siteId: c.site.id, position: c.front } }).kind, 'published');
  assert.ok(full.c.snapshot().save.closedSites.includes(c.site.id)); assert.equal(full.events.length, 2);
});
test('coordinator: pauses and activities freeze frames without catch-up or new saved clock fields', () => {
  const h = harness(), original = h.c.snapshot(); h.c.pause(true);
  assert.equal(h.c.step({ seconds: 10, direction: { x: 1, z: 0 } }).kind, 'paused'); assert.equal(h.c.snapshot().runtime, original.runtime);
  assert.equal(h.send(buy).kind, 'rejected');
  h.c.pause(false); assert.equal(h.c.step({ seconds: 10, direction: { x: 1, z: 0 } }).kind, 'transient');
  assert.ok(Math.hypot(h.c.snapshot().runtime.player.position.x - original.runtime.player.position.x, h.c.snapshot().runtime.player.position.z - original.runtime.player.position.z) <= 0.18);
  assert.equal(h.c.snapshot().save, original.save); assert.equal(h.events.length, 0); assert.equal(h.c.activity('map'), true);
  const r = h.c.snapshot().runtime; h.c.step({ seconds: 1, direction: { x: 1, z: 0 } }); assert.deepEqual(h.c.snapshot().runtime, r);
});
test('coordinator: unsupported versions/contracts cannot enable the writer or mutate inputs', () => {
  for (const value of [{}, { ...createTerrainGame(42), version: 26 }, { ...createTerrainGame(42), version: 28 },
    { ...createTerrainGame(42), gameplayContract: { id: 'room1', revision: 99 } }]) {
    const old = structuredClone(value), w = controlledWriter(); assert.equal(createTerrainCoordinator(value, session, w.port).kind, value.version === 26 ? 'dependency' : 'invalid-source');
    assert.equal(w.control.enables, 0); assert.deepEqual(value, old);
  }
});

test('coordinator: recoverable native location exposes no invented published state before durable restoration', () => {
  const source = { ...createTerrainGame(42), activeSiteId: 'removed', room: 'excavation', world: { version: 1, owned: [], location: null } };
  const before = structuredClone(source), w = controlledWriter(), events: unknown[] = []; w.control.fail = true;
  const created = createTerrainCoordinator(source, session, w.port, e => events.push(e));
  assert.equal(created.kind, 'ready'); if (created.kind !== 'ready') throw Error(); const c = created.coordinator;
  assert.equal(c.snapshot().save, null); assert.equal(c.snapshot().runtime, null); assert.equal(c.restore('repair').kind, 'failed');
  assert.equal(events.length, 0); assert.equal(c.snapshot().save, null); w.control.fail = false; assert.equal(c.retry().kind, 'published');
  assert.deepEqual(c.snapshot().save, createTerrainGame(42)); assert.equal(events.length, 1); assert.deepEqual(source, before);
  assert.equal(new Set(w.control.attempts).size, 1);
});
test('coordinator: stale helper recovery dependency reaches caller without writer activation or discarded work', () => {
  const s = helper(); s.helpers.owned[0].task!.start.damage += 0.5;
  const before = structuredClone(s), w = controlledWriter(), result = createTerrainCoordinator(s, session, w.port);
  assert.equal(result.kind, 'dependency'); if (result.kind === 'dependency') assert.ok(result.issues.some(i => i.code === 'helper-recovery-required'));
  assert.equal(w.control.enables, 0); assert.deepEqual(s, before);
});
test('coordinator: mismatched writer acknowledgements block publication and require authoritative reload', () => {
  const h = harness(createTerrainGame(42), true), before = h.c.snapshot().save;
  h.send(buy); h.writer.acknowledge(before); assert.equal(h.c.snapshot().state, 'blocked'); assert.equal(h.events.length, 0);
  assert.equal(h.c.snapshot().save, before); assert.equal(h.c.snapshot().diagnostic[0].code, 'writer-candidate');
  h.writer.late(); assert.equal(h.events.length, 0);
});
test('coordinator: a writer return value alone cannot impersonate its success callback', () => {
  const w = controlledWriter(); w.port.commit = () => 'saved';
  const result = createTerrainCoordinator(createTerrainGame(42), session, w.port); assert.equal(result.kind, 'ready'); if (result.kind !== 'ready') throw Error();
  assert.equal(result.coordinator.restore('restore').kind, 'pending'); assert.equal(result.coordinator.snapshot().restorationRequired, true);
});
test('coordinator: writer-level lock loss after an issued storage write suppresses effects but cannot undo that write', () => {
  let c: TerrainCoordinator | undefined, raw = '', lose = false; const events: unknown[] = [];
  const writer = createCommitter({ getItem: () => raw, removeItem() {}, setItem(_k, v) { raw = v; } }, status => {
    if (lose && status === 'saved') c!.invalidate('lock-loss');
  });
  const created = createTerrainCoordinator(createTerrainGame(42), session, writer, e => events.push(e));
  if (created.kind !== 'ready') throw Error(); c = created.coordinator; c.restore('boot'); events.length = 0; lose = true;
  c.dispatch(c.capture('buy', buy)); assert.equal(events.length, 0); assert.equal(c.snapshot().state, 'blocked');
  assert.equal(c.snapshot().save.museum.owned.length, 0); assert.equal(JSON.parse(raw).museum.owned.length, 1); c.dispose();
});
test('coordinator: helper ownership, permanent upgrades and assignment use the same receipt publication path', () => {
  let old = owned();
  for (let i = 0; i < 30; i++) { old = arriveVisitor(old); const id = old.visitors.nextId - 1;
    old = collectTicketRevenue(finishVisit(payVisitor(old, id, ROOM1_PLAY_V1.cashier, true), id)); }
  const h = harness(native(old)); assert.equal(h.send({ family: 'museum', command: { kind: 'buy-helper', id: 'helper-1' } }).kind, 'published');
  for (const id of ['boots', 'shovel', 'helper-tools']) assert.equal(h.send({ family: 'museum', command: { kind: 'buy-upgrade', id } }).kind, 'published');
  const s = h.c.snapshot().save;
  assert.equal(h.send({ family: 'helper', command: { kind: 'assign', siteId: sites[1].id, session, expected: s.helpers.owned[0] } }).kind, 'published');
  assert.equal(h.c.snapshot().save.helpers.owned[0].siteId, sites[1].id); assert.equal(h.events.length, 5);
  assert.equal(h.send({ family: 'museum', command: { kind: 'buy-upgrade', id: 'helper-tools' } }).kind, 'unchanged'); assert.equal(h.events.length, 5);
});
test('coordinator: direct arrival, departure and paid retirement retain structured events and ledger', () => {
  const h = harness(native(visitorCheckpoint())), position = { x: ROOM1_PLAY_V1.cashier.x, z: ROOM1_PLAY_V1.cashier.z };
  for (let i = 0; i < 2; i++) {
    const nextId = h.c.snapshot().save.visitors.nextId;
    assert.equal(h.send({ family: 'visitor', command: { kind: 'arrive', nextId } }).kind, 'published');
    assert.equal(h.send({ family: 'visitor', command: { kind: 'admit', id: nextId, fare: 4, position, readyAtDesk: true } }).kind, 'published');
  }
  const before = h.c.snapshot().save;
  assert.equal(h.send({ family: 'visitor', command: { kind: 'depart', id: before.visitors.visits[0].id, paid: 4, position: ROOM1_VISITOR_LAYOUT_V1.door } }).kind, 'published');
  assert.equal(h.send({ family: 'visitor', command: { kind: 'retire-paid', reason: 'restore' } }).kind, 'published');
  assert.deepEqual(h.c.snapshot().save.visitors.sales, before.visitors.sales); assert.equal(h.c.snapshot().save.pendingTicketRevenue, before.pendingTicketRevenue);
  assert.equal(h.c.snapshot().save.visitors.visits.length, 0); assert.equal(h.events.length, 6);
});
test('coordinator: user command IDs cannot occupy a future automatic frame identity', () => {
  const h = harness(recovered()), before = h.c.snapshot();
  const e = h.c.capture(`frame:${before.sequence}`, { family: 'completion', command: { kind: 'begin', session, siteId: sites[0].id } });
  assert.equal(h.c.dispatch(e).kind, 'rejected'); assert.equal(h.c.snapshot().sequence, before.sequence);
  for (let i = 0; i < 7; i++) h.c.step({ seconds: 0.05, direction: { x: 0, z: 0 } });
  assert.equal(h.events.length, 1);
});
test('coordinator: malformed non-cloneable command rejects without a write or wedging the gate', () => {
  const h = harness(), e = h.c.capture('malformed', buy);
  assert.equal(h.c.dispatch({ ...e, operation: { ...e.operation, extra: () => {} } } as never).kind, 'rejected');
  assert.equal(h.writer.control.attempts.length, 0); assert.equal(h.send(buy).kind, 'published');
});
test('coordinator: delayed failure notification is tied to its exact pending operation', () => {
  const h = harness(createTerrainGame(42), true), original = h.c.snapshot(); h.send(buy);
  h.writer.control.fail = true; h.writer.complete(); assert.equal(h.c.snapshot().state, 'failed');
  assert.equal(h.c.snapshot().save, original.save); assert.equal(h.events.length, 0);
  const lateFailure = h.writer.control.failures.at(-1)!;
  h.writer.control.fail = false; h.c.retry(); assert.equal(h.c.snapshot().state, 'ready'); lateFailure(); assert.equal(h.c.snapshot().state, 'ready');
  h.writer.control.automatic = false; h.send(camp); lateFailure(); assert.equal(h.c.snapshot().state, 'pending');
  h.c.invalidate('lock-loss'); h.c.load(createTerrainGame(42), 'fresh'); lateFailure(); assert.equal(h.c.snapshot().state, 'restoring');
});
