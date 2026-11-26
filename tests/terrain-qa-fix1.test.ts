import test from 'node:test';
import assert from 'node:assert/strict';
import { createQaTerrainFixture } from '../src/qa/terrain-fixtures.ts';
import { resolveRoom1TerrainGeometry, resolveTerrainRoom1 } from '../src/game/terrain-room1-adapter.ts';
import { selectPlayerDigTarget, applyPlayerDigContact } from '../src/game/terrain-player-digging.ts';
import { preparePlayerTerrainTransaction } from '../src/game/terrain-transactions.ts';
import { createTerrainRuntime, createTerrainRuntimeContext, stepTerrainRuntime } from '../src/app/terrain-runtime.ts';
import { prepareNativeTerrainCommand, isTerrainPrepared } from '../src/app/terrain-commands.ts';
import type { TerrainNativeCommand } from '../src/app/terrain-commands.ts';
import type { TerrainGameSave } from '../src/persistence/terrain-save.ts';
import { validateTerrainGame } from '../src/persistence/terrain-save.ts';
import { ROOM1_PLAY_V1 } from '../src/persistence/contracts/room1-play-v1.ts';
import { ROOM1_VISITOR_LAYOUT_V1 } from '../src/game/terrain-visitor-layout.ts';
import { isWalkable, movePlayer } from '../src/game/navigation.ts';
import { resolveTerrainPresentation } from '../src/presentation/terrain-views.ts';
import { createQaTerrainController } from '../src/qa/terrain-controller.ts';

const session = 'qa-fix1', direction = { x: 0, z: 0 };
const input = (position: { x: number; z: number; y?: number }) => ({ position, direction, enabled: true, moving: false });
const second = ROOM1_PLAY_V1.sites[1];
function apply(save: TerrainGameSave, op: TerrainNativeCommand) {
  const r = prepareNativeTerrainCommand(save, op, session, 0);
  assert.ok(isTerrainPrepared(r), JSON.stringify(r)); return structuredClone(r.candidate);
}

test('QA-FIX-1: unlocked second layer rejects rim contact without changing terrain, rewards, fossils or helpers', () => {
  const s = createQaTerrainFixture('rim'), g = resolveRoom1TerrainGeometry(s)!.geometry;
  const cell = second.cells.find(c => c.row === 7 && c.column === 3)!;
  const rim = { x: cell.x, z: g.pitBounds.maxZ + .55, y: .04 };
  assert.equal(g.support(rim)!.rim, true); assert.equal(g.groundHeight(rim), 0);
  assert.equal(g.surfaceHeight(cell.id), -.7); assert.equal(g.withinReach(cell.id, rim), true);
  const target = selectPlayerDigTarget(s, input(cell), session)!;
  assert.equal(target.block.layer, 1); assert.equal(selectPlayerDigTarget(s, input(rim), session), null);
  const before = structuredClone(s), rejected = preparePlayerTerrainTransaction(s, { input: input(rim), target }, session);
  assert.equal(rejected.kind, 'rejected');
  if (rejected.kind === 'rejected') assert.equal(rejected.issues[0].code, 'out-of-reach');
  assert.deepEqual(s, before);
  // Even a forged lower Y cannot bypass authoritative rim support.
  assert.equal(applyPlayerDigContact(s, input({ ...rim, y: -.66 }), target, session).kind, 'rejected');
});

test('QA-FIX-1: close downward digging and supported lower soil remain reachable; actual unsettled Y is checked', () => {
  const s = createQaTerrainFixture('rim'), cell = second.cells[20];
  const target = selectPlayerDigTarget(s, input(cell), session)!;
  for (const y of [-.66, .04]) assert.equal(applyPlayerDigContact(s, input({ ...cell, y }), target, session).kind, 'applied');
  for (const y of [1, NaN, Infinity]) assert.deepEqual(applyPlayerDigContact(s, input({ ...cell, y }), target, session),
    { kind: 'rejected', reason: 'out-of-reach' });
  assert.equal(selectPlayerDigTarget(s, input({ ...cell, y: 1 }), session), null);
  const partial = preparePlayerTerrainTransaction(s, { input: input({ ...cell, y: -.66 }), target }, session);
  assert.equal(partial.kind, 'prepared'); if (partial.kind !== 'prepared') return;
  const next = selectPlayerDigTarget(partial.candidate, input({ ...cell, y: -.73 }), session)!;
  assert.equal(preparePlayerTerrainTransaction(partial.candidate, { input: input({ ...cell, y: -.73 }), target: next }, session).kind, 'prepared');
});

test('QA-FIX-1: stationary native runtime rejects rim digging then descends and digs on the lower surface', () => {
  const s = createQaTerrainFixture('rim'), context = createTerrainRuntimeContext(s);
  let runtime = createTerrainRuntime(s, session);
  for (let i = 0; i < 45; i++) {
    const r = stepTerrainRuntime(s, runtime, { seconds: .05, direction }, context);
    assert.equal(r.result.kind, 'unchanged'); runtime = r.runtime;
  }
  assert.equal(runtime.player.position.y, .04); assert.equal(runtime.player.swing, null);
  for (let i = 0; i < 12; i++) runtime = stepTerrainRuntime(s, runtime, { seconds: .05, direction: { x: 0, z: -1 } }, context).runtime;
  assert.ok(runtime.player.position.y < -.5);
  let contacts = 0;
  for (let i = 0; i < 20; i++) {
    const r = stepTerrainRuntime(s, runtime, { seconds: .05, direction }, context); runtime = r.runtime;
    if (isTerrainPrepared(r.result)) { contacts++; assert.equal(r.family, 'player'); }
  }
  assert.equal(contacts, 1);
});

for (const fixture of ['helper', 'rim', 'closed'] as const) test(`QA-FIX-1: upgrades ${fixture} retain affordability, prerequisites, exact price and ownership limits`, () => {
  let s = createQaTerrainFixture(fixture);
  if (s.room !== 'museum') s = apply(s, { family: 'travel', command: { kind: 'travel', destination: { kind: 'hub' } } });
  if (!s.helpers.owned.length) s = apply(s, { family: 'museum', command: { kind: 'buy-helper', id: 'helper-1' } });
  const lowSource = structuredClone(s);
  // Earn test funds with native visitor receipts, never a wallet edit.
  while (s.economy.coins < 100) {
    const id = s.visitors.nextId, fare = resolveTerrainRoom1(s)!.progress.ticketPrice;
    s = apply(s, { family: 'visitor', command: { kind: 'arrive', nextId: id } });
    const { x, z } = ROOM1_PLAY_V1.cashier;
    s = apply(s, { family: 'visitor', command: { kind: 'admit', id, fare, position: { x, z }, readyAtDesk: true } });
    s = apply(s, { family: 'visitor', command: { kind: 'depart', id, paid: fare, position: ROOM1_VISITOR_LAYOUT_V1.door } });
    const cash = ROOM1_VISITOR_LAYOUT_V1.cash, position = { x: cash.x, z: cash.z };
    s = apply(s, { family: 'visitor', command: { kind: 'collect-cash', position, previous: position } });
  }
  if (!s.helpers.owned.length) s = apply(s, { family: 'museum', command: { kind: 'buy-helper', id: 'helper-1' } });
  for (const offer of ROOM1_PLAY_V1.upgrades) {
    assert.equal(resolveTerrainRoom1(s)!.upgrade(offer.id).status, 'ready');
    const op = { family: 'museum', command: { kind: 'buy-upgrade', id: offer.id } } as const;
    const bought = apply(s, op);
    assert.equal(s.economy.coins - bought.economy.coins, offer.cost);
    assert.equal(bought.upgrades.owned.filter(u => u.id === offer.id).length, 1);
    assert.equal(resolveTerrainRoom1(bought)!.upgrade(offer.id).status, 'owned');
    assert.equal(prepareNativeTerrainCommand(bought, op, session, 1).kind, 'unchanged');
    // Spend down through legitimate partial payments (deposits have no reward).
    let poor = structuredClone(lowSource);
    for (const other of ROOM1_PLAY_V1.upgrades) {
      if (other.id !== offer.id && poor.economy.coins >= offer.cost && resolveTerrainRoom1(poor)!.upgrade(other.id).status === 'ready')
        poor = apply(poor, { family: 'museum', command: { kind: 'buy-upgrade', id: other.id } });
    }
    for (const stand of ['stand-walchia', 'stand-trilobite', 'stand-eryops']) {
      const view = resolveTerrainPresentation(poor, session); assert.equal(view.kind, 'ready'); if (view.kind !== 'ready') throw Error();
      const spot = view.view.purchases.stands.find(p => p.id === stand)?.position;
      if (!spot) continue;
      while (poor.economy.coins >= offer.cost) {
        const r = prepareNativeTerrainCommand(poor, { family: 'museum', command: { kind: 'contribute-stand', id: stand, position: { x: spot.x, z: spot.z } } }, session, 0);
        if (!isTerrainPrepared(r)) break; poor = structuredClone(r.candidate);
      }
    }
    assert.ok(poor.economy.coins < offer.cost);
    assert.equal(validateTerrainGame(poor).valid, true);
    assert.equal(resolveTerrainRoom1(poor)!.upgrade(offer.id).status, 'insufficient');
    const before = structuredClone(poor), r = prepareNativeTerrainCommand(poor, op, session, 2);
    assert.equal(r.kind, 'rejected'); assert.deepEqual(poor, before);
  }
});

for (const fixture of ['first', 'steps'] as const) test(`QA-FIX-1: ${fixture} camp blocks its visible plot and permits crossing undrawn plots`, () => {
  const s = apply(createQaTerrainFixture(fixture), { family: 'travel', command: { kind: 'travel', destination: {
    kind: 'site-camp', siteId: fixture === 'first' ? 'courtyard-dig' : 'eryops-dig' } } });
  const c = createTerrainRuntimeContext(s), view = resolveTerrainPresentation(s, session);
  assert.equal(view.kind, 'ready'); if (view.kind !== 'ready') return;
  assert.equal(c.obstacles.length, 1); assert.deepEqual(view.view.camp.obstacles, c.obstacles);
  const r = c.obstacles[0]; assert.equal(isWalkable({ x: (r.minX + r.maxX) / 2, z: (r.minZ + r.maxZ) / 2 }, 'outdoors', c.obstacles), false);
  let position = { x: 4.5, z: -4.2 };
  for (let i = 0; i < 15; i++) position = movePlayer(position, { x: 0, z: 1 }, .05, 'outdoors', c.obstacles, c.bounds);
  assert.ok(position.z > -2); assert.equal(view.view.playerAt(position).walkable, true);
});

test('QA-FIX-1: closed-site upgrade failed save retries the identical candidate once and survives memory reload', () => {
  const app = createQaTerrainController({ applyPublished: () => ({ kind: 'applied' }) as never, applyRuntime: () => ({ kind: 'applied' }) as never,
    consumeConfirmed: () => ({ kind: 'applied' }) as never, dispose() {} }, 'closed');
  try {
    const before = app.snapshot(); app.writer.setMode('fail');
    const op = { family: 'museum', command: { kind: 'buy-upgrade', id: 'helper-tools' } } as const;
    app.send(op); assert.equal(app.snapshot().state, 'failed'); assert.deepEqual(app.snapshot().save, before.save);
    const candidate = app.writer.inspect().pending; assert.ok(candidate);
    app.retry(); assert.equal(app.writer.inspect().pending, candidate);
    app.writer.setMode('success'); app.retry(); assert.deepEqual(app.snapshot().save, candidate);
    const effects = app.inspect().effects; app.send(op); app.retry();
    assert.equal(app.inspect().effects, effects); assert.equal(app.snapshot().save!.economy.coins, before.save!.economy.coins - 30);
    app.reload(); assert.equal(app.snapshot().save!.upgrades.owned.filter(u => u.id === 'helper-tools').length, 1);
  } finally { app.dispose(); }
});
