import test from 'node:test';
import assert from 'node:assert/strict';
import { createQaTerrainFixture } from '../src/qa/terrain-fixtures.ts';
import { createQaTerrainController } from '../src/qa/terrain-controller.ts';
import { resolveRoom1TerrainGeometry, resolveTerrainRoom1 } from '../src/game/terrain-room1-adapter.ts';
import { selectPlayerDigTarget, applyPlayerDigContact } from '../src/game/terrain-player-digging.ts';
import { preparePlayerTerrainTransaction } from '../src/game/terrain-transactions.ts';
import { prepareNativeTerrainCommand } from '../src/app/terrain-commands.ts';
import { validateTerrainGame } from '../src/persistence/terrain-save.ts';
import { resolveTerrainPresentation } from '../src/presentation/terrain-views.ts';
const session = 'fix1b';
const input = (position: { x: number; z: number; y?: number }) => ({ position, direction: { x: 0, z: 0 }, moving: false, enabled: true });

test('QA-FIX-1B: exact ladder lip and close rim cannot damage active subsurface soil', () => {
  const save = createQaTerrainFixture('rim'), { geometry: g, site } = resolveRoom1TerrainGeometry(save)!;
  const cell = site.cells.find(c => c.row === 7 && c.column === 3)!;
  const target = selectPlayerDigTarget(save, input(cell), session)!;
  for (const distance of [0, .000001, .06, .15, .25]) {
    const rim = { x: site.interaction.x, z: g.pitBounds.maxZ + distance, y: .04 };
    assert.equal(g.support(rim)!.rim, true);
    assert.equal(g.withinReach(cell.id, rim), true); // Old geometric envelope admitted this.
    assert.equal(selectPlayerDigTarget(save, input(rim), session), null);
    const before = structuredClone(save), r = preparePlayerTerrainTransaction(save, { input: input(rim), target }, session);
    assert.equal(r.kind, 'rejected'); if (r.kind === 'rejected') assert.equal(r.issues[0].code, 'out-of-reach');
    assert.deepEqual(save, before);
  }
  // Entering the ladder/pit preserves legitimate close downward excavation.
  const inside = { x: site.interaction.x, z: g.pitBounds.maxZ - .1, y: .04 };
  assert.equal(g.support(inside)!.rim, false);
  assert.equal(applyPlayerDigContact(save, input(inside), target, session).kind, 'applied');
  assert.equal(applyPlayerDigContact(save, input({ ...cell, y: -.66 }), target, session).kind, 'applied');
});

test('QA-FIX-1B: Site 1 rim can still dig the first layer, including its first-hit dent', () => {
  let save = createQaTerrainFixture('first');
  const { geometry: g, site } = resolveRoom1TerrainGeometry(save)!;
  const p = { x: site.interaction.x, z: g.pitBounds.maxZ + .06, y: .04 };
  for (let hit = 0; hit < 2; hit++) {
    const target = selectPlayerDigTarget(save, input(p), session); assert.ok(target); assert.equal(target.block.layer, 0);
    const result = preparePlayerTerrainTransaction(save, { input: input(p), target }, session);
    assert.equal(result.kind, 'prepared'); if (result.kind === 'prepared') save = result.candidate;
  }
});

test('QA-FIX-1B: complete room with purchased boots reports native insufficient funds and the one-level ownership limit', () => {
  const save = createQaTerrainFixture('room-complete');
  assert.equal(validateTerrainGame(save).valid, true); assert.equal(save.economy.coins, 11);
  assert.equal(save.closedSites.length, 2); assert.equal(resolveTerrainRoom1(save)!.progress.room1Complete, true);
  assert.deepEqual(save.upgrades.owned, [{ id: 'boots', paid: 16 }]);
  for (const id of ['shovel', 'helper-tools']) {
    const v = resolveTerrainPresentation(save, session); assert.equal(v.kind, 'ready'); if (v.kind !== 'ready') return;
    const offer = v.view.purchases.upgrades.find(u => u.offer!.id === id)!;
    assert.equal(offer.status, 'insufficient'); assert.equal(offer.canBuy, false);
    const r = prepareNativeTerrainCommand(save, { family: 'museum', command: { kind: 'buy-upgrade', id } }, session, 0);
    assert.equal(r.kind, 'rejected'); if (r.kind === 'rejected') assert.ok(r.issues.some(i => i.code === 'insufficient'));
  }
  assert.equal(prepareNativeTerrainCommand(save, { family: 'museum', command: { kind: 'buy-upgrade', id: 'boots' } }, session, 0).kind, 'unchanged');
});

test('QA-FIX-1B: diagnostics retain selected upgrade and real structured rejection without publishing', () => {
  const app = createQaTerrainController({ applyPublished: () => ({ kind: 'applied' }) as never,
    applyRuntime: () => ({ kind: 'applied' }) as never, consumeConfirmed: () => ({ kind: 'applied' }) as never, dispose() {} }, 'room-complete');
  try {
    const before = app.snapshot(); app.send({ family: 'museum', command: { kind: 'buy-upgrade', id: 'shovel' } });
    const action = app.inspect().lastAction as { operation: { command: { id: string } }; result: { kind: string }; walletBefore: number; walletAfter: number };
    assert.equal(action.operation.command.id, 'shovel'); assert.equal(action.result.kind, 'rejected');
    assert.equal(action.walletBefore, 11); assert.equal(action.walletAfter, 11); assert.equal(app.snapshot().save, before.save);
    app.reset('first'); assert.equal(app.inspect().lastAction, null);
  } finally { app.dispose(); }
});
