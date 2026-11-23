import test from 'node:test';
import assert from 'node:assert/strict';
import { createTerrainVisitorRuntime, stepTerrainVisitorSimulation, prepareTerrainVisitorRestoration } from '../src/game/terrain-visitor-simulation.ts';
import type { TerrainVisitorRuntime, TerrainVisitorInput } from '../src/game/terrain-visitor-simulation.ts';
import { terrainVisitorLayout, terrainVisitorWalkable, terrainVisitorPath, terrainViewingPositions, terrainQueuePoint,
  ROOM1_VISITOR_LAYOUT_V1 as frozen } from '../src/game/terrain-visitor-layout.ts';
import { resolveTerrainRoom1 } from '../src/game/terrain-room1-adapter.ts';
import { ROOM1_PLAY_V1 } from '../src/persistence/contracts/room1-play-v1.ts';
import { createVisitorSimulation, visitorPath, visitorWalkable, viewingPositions } from '../src/game/visitor-simulation.ts';
import { museumLayout } from '../src/game/museum-layout.ts';
import { CASHIER, CASHIER_STATION, CASH_PILE, VISITOR_DOOR, ENTRANCE_POSTS, queuePoint, VISITORS } from '../src/content/visitors.ts';
import { BENCH, PLANTS, PORTAL } from '../src/game/navigation.ts';
import { parseTerrainGame } from '../src/persistence/terrain-save.ts';
import type { TerrainGameSave } from '../src/persistence/terrain-save.ts';
import { createCommitter } from '../src/app/commit.ts';
import { payVisitor } from '../src/game/visitors.ts';
import { buyPurchase } from '../src/game/purchases.ts';
import { prepareTerrainMuseumCommand, captureTerrainMuseumGuard } from '../src/game/terrain-museum.ts';
import { native, visitorCheckpoint, populate, seededRandom, contract, session } from './helpers/terrain-visitor-fixture.ts';

const input: TerrainVisitorInput = { session, enabled: true, pending: false, player: { x: CASHIER_STATION.x, z: CASHIER_STATION.z }, seconds: 0.05 };
const away = { x: 0, z: -5 };
function runtime(s: TerrainGameSave, seed = 1) {
  const r = createTerrainVisitorRuntime(s, session, contract, seed); assert.ok(r); return r;
}
function step(s: TerrainGameSave, r: TerrainVisitorRuntime, patch: Partial<TerrainVisitorInput> = {}) {
  const result = stepTerrainVisitorSimulation(s, r, { ...input, ...patch }, contract);
  assert.notEqual(result.kind, 'rejected', JSON.stringify(result)); if (result.kind === 'rejected') throw Error(); return result;
}
function near(a: { x: number; z: number }, b: { x: number; z: number }) {
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 1e-8, `${JSON.stringify(a)} != ${JSON.stringify(b)}`);
}
test('native visitor geometry: captured missing constants match schema 26 and frozen C.1 owns timing', () => {
  assert.deepEqual(frozen.door, VISITOR_DOOR); assert.deepEqual(frozen.cashier, CASHIER);
  assert.deepEqual(frozen.posts, ENTRANCE_POSTS); assert.deepEqual(frozen.bench, BENCH);
  assert.deepEqual(frozen.plants, PLANTS.map(p => ({ ...p, width: 1, depth: 1 }))); assert.deepEqual(frozen.portal, PORTAL);
  for (const key of ['x', 'z', 'width', 'depth', 'pickupRadius'] as const) assert.equal(frozen.cash[key], CASH_PILE[key]);
  for (let i = 0; i < 6; i++) assert.deepEqual(terrainQueuePoint(i), queuePoint(i));
  assert.deepEqual(ROOM1_PLAY_V1.visitors, VISITORS); assert.deepEqual(ROOM1_PLAY_V1.capacity, { waiting: 6, admitted: 6 });
});
test('native visitor geometry: paths, viewing slots and interaction exclusions match the live layout', () => {
  for (const count of [0, 1, 2, 3, 4]) {
    const old = visitorCheckpoint(count), legacy = museumLayout(old), layout = terrainVisitorLayout(resolveTerrainRoom1(native(old))!);
    assert.equal(layout.key, legacy.key); assert.deepEqual(layout.bounds, legacy.bounds);
    const targets = [...frozen.queue];
    for (const e of ROOM1_PLAY_V1.exhibits.slice(0, count)) {
      const positions = terrainViewingPositions(e.id, layout, () => 0.5), expected = viewingPositions(e.id as 'dimetrodon', legacy, () => 0.5);
      assert.deepEqual(positions, expected); targets.push(...positions);
    }
    assert.equal(terrainVisitorWalkable(CASHIER_STATION, layout), false);
    for (const target of targets) {
      const path = terrainVisitorPath(frozen.door, target, layout), expected = visitorPath(VISITOR_DOOR, target, legacy);
      assert.ok(path.length); assert.deepEqual(path, expected);
      let from = frozen.door;
      for (const to of path) {
        for (let t = 0; t <= 1; t += 0.05) {
          const p = { x: from.x + (to.x - from.x) * t, z: from.z + (to.z - from.z) * t };
          assert.equal(terrainVisitorWalkable(p, layout), visitorWalkable(p, legacy)); assert.ok(terrainVisitorWalkable(p, layout));
        }
        from = to;
      }
    }
  }
});
for (const count of [1, 4]) test(`native visitor simulation: ${count}-display frame-by-frame route and financial compatibility`, () => {
  let old = visitorCheckpoint(count), s = native(old), r = runtime(s, 42);
  const legacy = createVisitorSimulation(seededRandom(42)); legacy.reset(old); let admissions = 0, departures = 0, arrivals = 0;
  for (let frame = 0; frame < 1800; frame++) {
    old = legacy.step(old, input.player, input.seconds);
    const result = step(s, r); r = result.runtime;
    if (result.kind === 'prepared') {
      if (result.transaction.effects.kind === 'admit') admissions++;
      if (result.transaction.effects.kind === 'depart') departures++;
      if (result.transaction.effects.kind === 'arrive') arrivals++;
      s = result.transaction.candidate;
    }
    assert.deepEqual(s.visitors, old.visitors, `frame ${frame}`); assert.equal(s.pendingTicketRevenue, old.pendingTicketRevenue);
    assert.equal(s.economy.coins, old.economy.coins);
    const poses = legacy.poses(); assert.equal(r.actors.length, poses.length);
    r.actors.forEach((a, i) => { assert.equal(a.pose.id, poses[i].id); assert.equal(a.pose.paid, poses[i].paid);
      assert.equal(a.pose.moving, poses[i].moving); near(a.pose, poses[i]); near(a.pose.direction, poses[i].direction); });
  }
  assert.ok(arrivals >= 5); assert.ok(admissions >= 3); assert.ok(departures > 0);
  assert.deepEqual(s, native(old));
});
for (const [count, seconds] of [[1, 12], [2, 10], [3, 8], [4, 8]])
  test(`native visitor simulation: ${count} displays preserve ${seconds}-second arrival interval`, () => {
    const s = native(visitorCheckpoint(count)); const r = structuredClone(runtime(s)); r.arrival = seconds - 0.1;
    const before = step(s, r, { player: away }); assert.equal(before.kind, 'transient');
    const due = step(s, before.runtime, { player: away }); assert.equal(due.kind, 'prepared');
    if (due.kind === 'prepared') assert.equal(due.transaction.effects.kind, 'arrive');
  });
test('native visitor simulation: one-second attended service, readiness, pause and no catch-up', () => {
  const s = native(populate(0, 1)); let r = runtime(s);
  for (let i = 0; i < 19; i++) { const result = step(s, r); assert.equal(result.kind, 'transient'); r = result.runtime; }
  assert.ok(r.service > 0.94); const due = step(s, r); assert.equal(due.kind, 'prepared');
  if (due.kind === 'prepared') assert.equal(due.transaction.effects.kind, 'admit');
  for (const patch of [{ enabled: false }, { pending: true }, { seconds: 0 }, { seconds: -1 }, { seconds: NaN }, { seconds: Infinity }]) {
    const paused = step(s, r, patch); assert.equal(paused.kind, 'paused'); assert.deepEqual(paused.runtime, r);
  }
  const left = step(s, r, { player: away }); assert.equal(left.runtime.service, 0);
  const empty = native(visitorCheckpoint()), long = step(empty, runtime(empty), { seconds: 100000 });
  assert.equal(long.kind, 'transient'); assert.equal(long.runtime.arrival, 0.05);
  const atDoor = structuredClone(runtime(s)); atDoor.actors[0].pose.x = frozen.door.x; atDoor.actors[0].pose.z = frozen.door.z;
  assert.equal(step(s, atDoor).runtime.service, 0);
});
test('native visitor simulation: full queue clears arrival backlog; paid capacity blocks service but permits waiting', () => {
  const full = native(populate(6, 6)), r = structuredClone(runtime(full)); r.arrival = 11.99; r.service = 0.99;
  const result = step(full, r); assert.equal(result.kind, 'transient'); assert.equal(result.runtime.arrival, 0); assert.equal(result.runtime.service, 0);
  const paid = native(populate(6, 0)), pending = structuredClone(runtime(paid)); pending.arrival = 11.99;
  const arrival = step(paid, pending); assert.equal(arrival.kind, 'prepared');
  if (arrival.kind === 'prepared') assert.equal(arrival.transaction.effects.kind, 'arrive');
});
test('native visitor simulation: invalid native context/runtime and old lock/session reject rather than normalize', () => {
  const s = native(visitorCheckpoint()), r = runtime(s);
  for (const bad of [{ id: 'future', revision: 1 }, { id: 'room1', revision: 2 }, undefined])
    assert.equal(stepTerrainVisitorSimulation(s, r, input, bad).kind, 'rejected');
  for (const version of [26, 28]) assert.equal(stepTerrainVisitorSimulation({ ...s, version }, r, input, contract).kind, 'rejected');
  assert.equal(stepTerrainVisitorSimulation(s, r, { ...input, session: 'other' }, contract).kind, 'rejected');
  assert.equal(stepTerrainVisitorSimulation(s, { ...r, arrival: NaN }, input, contract).kind, 'rejected');
  assert.equal(stepTerrainVisitorSimulation(s, r, { ...input, player: { x: NaN, z: 0 } }, contract).kind, 'rejected');
  assert.equal(createTerrainVisitorRuntime(s, '', contract), null); assert.equal(createTerrainVisitorRuntime(s, session, contract, -1), null);
});
test('native visitor simulation: unchanged source/runtime, deterministic random stream and frozen proposals', () => {
  const s = native(populate(1, 0)), r = runtime(s), before = structuredClone({ s, r });
  const a = step(s, r), b = step(s, r); assert.deepEqual(a, b); assert.deepEqual({ s, r }, before);
  assert.notEqual(a.runtime.randomState, r.randomState); assert.ok(Object.isFrozen(a.runtime.actors[0].path));
});
test('native visitor simulation: paid restoration versus interrupted unpaid admission has no duplicate money or arrivals', () => {
  const unpaid = native(populate(0, 2)), paid = native(payVisitor(populate(0, 2), 1, input.player, true));
  for (const s of [unpaid, paid]) {
    const loaded = parseTerrainGame(JSON.stringify(s))!, result = prepareTerrainVisitorRestoration(loaded, session, contract);
    assert.notEqual(result.kind, 'rejected'); if (result.kind === 'rejected') throw Error();
    const after = result.kind === 'prepared' ? result.transaction.candidate : loaded;
    assert.deepEqual(after.visitors.sales, s.visitors.sales); assert.equal(after.pendingTicketRevenue, s.pendingTicketRevenue);
    assert.equal(after.visitors.nextId, s.visitors.nextId); assert.equal(after.economy.coins, s.economy.coins);
    assert.equal(result.runtime.arrival, 0); assert.equal(result.runtime.service, 0);
    after.visitors.visits.forEach((v, i) => { assert.equal(v.paid, 0); near(result.runtime.actors[i].pose, terrainQueuePoint(i)); });
  }
});
test('native visitor simulation: reload during queue walking preserves identities and restarts only transient clocks', () => {
  let s = native(visitorCheckpoint()), r = structuredClone(runtime(s)); r.arrival = 11.99;
  const arrival = step(s, r, { player: away }); assert.equal(arrival.kind, 'prepared'); if (arrival.kind !== 'prepared') throw Error();
  s = arrival.transaction.candidate; r = arrival.runtime;
  for (let i = 0; i < 5; i++) r = step(s, r, { player: away }).runtime;
  assert.notDeepEqual({ x: r.actors[0].pose.x, z: r.actors[0].pose.z }, terrainQueuePoint(0));
  const loaded = parseTerrainGame(JSON.stringify(s))!, restored = prepareTerrainVisitorRestoration(loaded, 'reload', contract);
  assert.equal(restored.kind, 'transient'); if (restored.kind !== 'transient') throw Error();
  near(restored.runtime.actors[0].pose, terrainQueuePoint(0)); assert.equal(restored.runtime.arrival, 0); assert.equal(restored.runtime.service, 0);
  assert.equal(loaded.visitors.nextId, 2); assert.deepEqual(loaded.visitors.visits, [{ id: 1, paid: 0 }]);
  assert.equal(loaded.pendingTicketRevenue, 0);
});
for (const kind of ['admit', 'depart', 'restore'] as const)
  test(`native visitor simulation: interrupted ${kind} publishes neither payment nor departure runtime before persistence`, () => {
    const s = native(populate(kind === 'admit' ? 0 : 1, 1)); let r = structuredClone(runtime(s));
    if (kind === 'admit') r.service = 0.95;
    if (kind === 'depart') {
      const actor = r.actors.find(a => a.paid)!;
      Object.assign(actor.pose, frozen.door); actor.stops = [null]; actor.stop = 0;
      actor.path = []; actor.target = { ...frozen.door }; actor.layout = terrainVisitorLayout(resolveTerrainRoom1(s)!).key;
    }
    const proposal = kind === 'restore' ? prepareTerrainVisitorRestoration(s, session, contract) : step(s, r);
    assert.equal(proposal.kind, 'prepared', JSON.stringify(proposal)); if (proposal.kind !== 'prepared') throw Error();
    let live = s, raw = JSON.stringify(s), liveRuntime = r, failed = true, publications = 0;
    const writes: string[] = [];
    const writer = createCommitter<TerrainGameSave>({ getItem: () => raw, removeItem() {}, setItem(_k, v) {
      writes.push(v); if (failed) throw Error('quota'); raw = v;
    } }, () => {}, { set: () => 0, clear() {} });
    writer.enable(); assert.equal(writer.commit(proposal.transaction.candidate, saved => { live = saved; liveRuntime = proposal.runtime; publications++; }), 'failed');
    assert.equal(live, s); assert.equal(liveRuntime, r); assert.equal(publications, 0);
    for (let i = 0; i < 3; i++) { const paused = step(live, liveRuntime, { pending: true, seconds: 1000 });
      assert.equal(paused.kind, 'paused'); assert.deepEqual(paused.runtime, r); }
    if (kind === 'admit') { assert.equal(liveRuntime.actors[0].pose.paid, false); assert.equal(liveRuntime.service, 0.95); }
    else assert.ok(liveRuntime.actors.some(a => a.paid), 'paid actor is not removed on failed departure/restoration');
    failed = false; assert.equal(writer.flush(), 'saved'); assert.equal(publications, 1); assert.equal(new Set(writes).size, 1);
    assert.deepEqual(live, proposal.transaction.candidate); assert.equal(liveRuntime, proposal.runtime); assert.equal(writer.flush(), 'idle'); writer.dispose();
    const resumed = step(live, liveRuntime); if (kind === 'admit') assert.ok(resumed.runtime.actors[0].pose.paid);
    if (kind === 'depart') assert.ok(!resumed.runtime.actors.some(a => a.pose.id === s.visitors.visits[0].id));
  });
test('native visitor simulation: reset/block cancels pending financial and runtime effects', () => {
  for (const cancel of ['reset', 'block'] as const) {
    const s = native(populate(0, 1)), r = structuredClone(runtime(s)); r.service = 0.95;
    const proposal = step(s, r); assert.equal(proposal.kind, 'prepared'); if (proposal.kind !== 'prepared') throw Error();
    let published = 0;
    const writer = createCommitter<TerrainGameSave>({ getItem: () => null, removeItem() {}, setItem() { throw Error('quota'); } }, () => {}, { set: () => 0, clear() {} });
    writer.enable(); writer.commit(proposal.transaction.candidate, () => published++); writer[cancel](); writer.flush(); assert.equal(published, 0);
    assert.equal(stepTerrainVisitorSimulation(s, r, { ...input, session: 'reset' }, contract).kind, 'rejected'); writer.dispose();
  }
});
test('native visitor simulation: stand construction rebuilds routes and preserves fare during the tour', () => {
  let old = populate(1, 0), s = native(old), r = runtime(s);
  // Place the visitor on the future trilobite stand while it is still empty.
  r = structuredClone(r); Object.assign(r.actors[0].pose, { x: 2.7, z: 4.5 });
  old = buyPurchase(old, 'stand-trilobite');
  const purchase = prepareTerrainMuseumCommand(s, { kind: 'buy-stand', id: 'stand-trilobite', guard: captureTerrainMuseumGuard(s, session) }, session, contract);
  assert.equal(purchase.kind, 'prepared'); if (purchase.kind !== 'prepared') throw Error(); s = purchase.candidate;
  assert.deepEqual(s, native(old)); const result = step(s, r);
  assert.ok(terrainVisitorWalkable(result.runtime.actors[0].pose, terrainVisitorLayout(resolveTerrainRoom1(s)!)));
  assert.equal(s.visitors.visits[0].paid, 4);
});
test('native visitor simulation: live configuration mutation cannot change frozen routes or timing', () => {
  const s = native(populate(1, 0)), r = runtime(s), expected = step(s, r), x = VISITOR_DOOR.x, speed = VISITORS.speed;
  try {
    VISITOR_DOOR.x = 99; (VISITORS as { speed: number }).speed = 99; assert.deepEqual(step(s, r), expected);
  } finally { VISITOR_DOOR.x = x; (VISITORS as { speed: number }).speed = speed; }
});
