import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { preparePlayerTerrainTransaction } from '../src/game/terrain-transactions.ts';
import type { PlayerTerrainTransactionCommand } from '../src/game/terrain-transactions.ts';
import { selectPlayerDigTarget } from '../src/game/terrain-player-digging.ts';
import { resolveTerrainColumn } from '../src/game/terrain.ts';
import { migrateSchema26Terrain } from '../src/persistence/terrain-migration.ts';
import { validateTerrainGame, parseTerrainGame, resolveSavedTerrain, terrainFindExposed } from '../src/persistence/terrain-save.ts';
import type { TerrainGameSave } from '../src/persistence/terrain-save.ts';
import { ROOM1_PLAY_V1 } from '../src/persistence/contracts/room1-play-v1.ts';
import { room1TerrainContent, room1SoilUnits } from '../src/persistence/contracts/room1-terrain-v1.ts';
import { createRoom1Game, migrateRoom1Game } from '../src/game/room1-economy.ts';
import type { Room1GameSave } from '../src/game/room1-economy.ts';
import { parseRoom1Game } from '../src/persistence/room1-game-save.ts';
import { advanceMuseum, museumJourney } from '../src/game/purchases.ts';
import { travelTo } from '../src/game/world-map.ts';
import { digAt } from '../src/game/journey.ts';
import { settleDeliveries } from '../src/game/storage.ts';
import { startHelperTask, workHelper } from '../src/game/helpers.ts';
import { room1BeforeSite2 } from './helpers/walchia-fixture.ts';
import { createCommitter } from '../src/app/commit.ts';
import { SAVE_KEY } from '../src/persistence/save.ts';
import { ROOM1_SITES } from '../src/content/journey.ts';

const session = 'test-play-session', sites = ROOM1_PLAY_V1.sites;
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/save-compatibility.json', import.meta.url), 'utf8'));
function migrate(old: Room1GameSave) {
  const r = migrateSchema26Terrain(old); assert.equal(r.kind, 'migrated', JSON.stringify(r));
  if (r.kind !== 'migrated') throw Error(); return r.save;
}
function pit(second = false) {
  const old = second ? migrateRoom1Game(room1BeforeSite2()) : createRoom1Game(42), siteId = sites[second ? 1 : 0].id;
  return travelTo(travelTo(old, { kind: 'site-camp', siteId }), { kind: 'site-pit', siteId });
}
function command(save: TerrainGameSave, columnId?: string): PlayerTerrainTransactionCommand {
  const site = sites.find(s => s.id === save.activeSiteId)!;
  const cell = columnId ? site.cells.find(c => c.id === columnId)! : site.cells[0];
  const input = { position: { x: cell.x, z: cell.z }, moving: false, direction: { x: 0, z: 0 }, enabled: true };
  const target = selectPlayerDigTarget(save, input, session); assert.ok(target);
  if (columnId) assert.equal(target.block.columnId, columnId);
  return { input, target };
}
function prepared(save: TerrainGameSave, c = command(save)) {
  const before = structuredClone(save), result = preparePlayerTerrainTransaction(save, c, session);
  assert.deepEqual(save, before); assert.equal(result.kind, 'prepared', JSON.stringify(result));
  if (result.kind !== 'prepared') throw Error();
  assert.equal(validateTerrainGame(result.candidate).valid, true);
  return result;
}
function rewardCell(save: TerrainGameSave, outcome: 0 | 1) {
  const content = room1TerrainContent(save.activeSiteId)!;
  return room1SoilUnits(content).find(u => u.layer === 0 && save.economy.sites[save.activeSiteId].outcomes[u.id] === outcome)!.columnId;
}
function unchangedOtherFields(a: TerrainGameSave, b: TerrainGameSave) {
  const { terrain: _ta, economy: _ea, ...otherA } = a, { terrain: _tb, economy: _eb, ...otherB } = b;
  assert.deepEqual(otherA, otherB);
}

test('terrain transaction: partial damage preserves manifest, wallet and every unrelated field', () => {
  const save = migrate(pit()), c = command(save, rewardCell(save, 1)), r = prepared(save, c);
  assert.equal(r.effects.completed, false); assert.equal(r.effects.acceptedDamage, 1);
  assert.equal(r.effects.reward.status, 'partial'); assert.equal(r.effects.reward.credited, 0);
  assert.deepEqual(r.effects.before, { completedLayers: 0, damage: 0 });
  assert.deepEqual(r.effects.after, { completedLayers: 0, damage: 1 });
  assert.deepEqual(r.candidate.economy, save.economy); unchangedOtherFields(save, r.candidate);
});

test('terrain transaction: rewarded completion uses the frozen identity, exact outcome and wallet delta once', () => {
  const save = migrate(pit()), id = rewardCell(save, 1), half = prepared(save, command(save, id)).candidate;
  const r = prepared(half, command(half, id)), key = `${save.activeSiteId}/v1/${id}/0`;
  assert.deepEqual(r.effects.block, { siteId: save.activeSiteId, contractRevision: 1, columnId: id, layer: 0 });
  assert.equal(r.effects.completed, true); assert.deepEqual(r.effects.after, { completedLayers: 1, damage: 0 });
  assert.deepEqual(r.effects.reward, { id: key, manifestRevision: 1, levels: 1, outcome: 1, status: 'credited', credited: 1, coinsBefore: 20, coinsAfter: 21 });
  assert.deepEqual(r.candidate.economy.sites[save.activeSiteId].claimed, [key]);
  assert.deepEqual(r.candidate.economy.sites[save.activeSiteId].outcomes, save.economy.sites[save.activeSiteId].outcomes);
  assert.deepEqual(r.candidate.economy.sites[save.activeSiteId].excluded, save.economy.sites[save.activeSiteId].excluded);
  unchangedOtherFields(half, r.candidate);
});

test('terrain transaction: zero-value completion removes terrain without a claim or wallet credit', () => {
  const save = migrate(pit()), id = rewardCell(save, 0), half = prepared(save, command(save, id)).candidate;
  const r = prepared(half, command(half, id));
  assert.equal(r.effects.completed, true); assert.equal(r.effects.reward.status, 'zero');
  assert.equal(r.effects.reward.credited, 0); assert.deepEqual(r.candidate.economy, save.economy);
});

test('terrain transaction: replay and conflicting expected progress return no candidate and do not mutate input', () => {
  const save = migrate(pit()), c = command(save), next = prepared(save, c).candidate;
  for (const cmd of [c, { ...c, target: { ...c.target, expected: { completedLayers: 0, damage: 0.2 } } }]) {
    const original = structuredClone(next), r = preparePlayerTerrainTransaction(next, cmd, session);
    assert.equal(r.kind, 'rejected'); assert.equal('candidate' in r, false); assert.equal('effects' in r, false);
    if (r.kind === 'rejected') assert.equal(r.issues[0].code, 'stale-or-locked');
    assert.deepEqual(next, original);
  }
});

test('terrain transaction: serialization/reload cannot replay completed rewards', () => {
  const save = migrate(pit()), id = rewardCell(save, 1), half = prepared(save, command(save, id)).candidate, c = command(half, id);
  const done = prepared(half, c), loaded = parseTerrainGame(JSON.stringify(done.candidate))!; assert.ok(loaded);
  assert.deepEqual(loaded, done.candidate); assert.equal(preparePlayerTerrainTransaction(loaded, c, session).kind, 'rejected');
  assert.equal(loaded.economy.coins, 21); assert.equal(loaded.economy.sites[save.activeSiteId].claimed.length, 1);
});

test('terrain transaction: only the exact target column changes, with excess strike damage discarded', () => {
  let old = pit(true); const site = sites[1], id = site.cells[0].id;
  old = advanceMuseum(old, { ...museumJourney(old), dig: { ...old.dig, [id]: 0.4375 } }) as Room1GameSave;
  const save = migrate(old), r = prepared(save, command(save, id));
  assert.equal(r.effects.acceptedDamage, 0.25); assert.deepEqual(r.effects.after, { completedLayers: 1, damage: 0 });
  for (const c of site.cells.filter(c => c.id !== id)) assert.deepEqual(r.candidate.terrain[site.id].columns[c.id], save.terrain[site.id].columns[c.id]);
  assert.deepEqual(r.candidate.terrain[sites[0].id], save.terrain[sites[0].id]);
  assert.deepEqual(r.candidate.economy.sites[sites[0].id], save.economy.sites[sites[0].id]);
});

test('terrain transaction: deeper exposed columns stay locked while any upper column remains', () => {
  let old = pit(true); const site = sites[1], id = site.cells[0].id;
  old = advanceMuseum(old, { ...museumJourney(old), dig: { ...old.dig, [id]: 0.5 } }) as Room1GameSave;
  const save = migrate(old), c = command(save, site.cells[1].id);
  c.input.position = { x: site.cells[0].x, z: site.cells[0].z };
  c.target = { ...c.target, block: { ...c.target.block, columnId: id, layer: 1 }, expected: { completedLayers: 1, damage: 0 } };
  assert.equal(preparePlayerTerrainTransaction(save, c, session).kind, 'rejected');
});

test('terrain transaction: Site 2 layer-one completion preserves exact historical economy behavior', () => {
  const site = sites[1]; let old = pit(true);
  old = advanceMuseum(old, { ...museumJourney(old), dig: { ...old.dig, ...Object.fromEntries(site.cells.map(c => [c.id, 0.5])) } }) as Room1GameSave;
  const save = migrate(old), id = site.cells[0].id, half = prepared(save, command(save, id)).candidate;
  const r = prepared(half, command(half, id)); assert.equal(r.effects.block.layer, 1); assert.equal(r.effects.reward.levels, 2);
  assert.equal(r.effects.reward.id, `${site.id}/v1/${id}/1`);
  old = advanceMuseum(old, digAt(digAt(museumJourney(old), site.cells[0], site), site.cells[0], site)) as Room1GameSave;
  assert.deepEqual(r.candidate.economy, old.economy);
});

test('terrain transaction: a fully cleared site cannot produce additional damage or rewards', () => {
  const old = pit(), save = migrate(old), c = command(save);
  const cleared = advanceMuseum(old, { ...museumJourney(old), dig: Object.fromEntries(sites[0].cells.map(c => [c.id, 1])) }) as Room1GameSave;
  const all = migrate(cleared), original = structuredClone(all);
  assert.equal(preparePlayerTerrainTransaction(all, c, session).kind, 'rejected'); assert.deepEqual(all, original);
});

test('terrain transaction: closed site, wrong room, wrong site and wrong session are rejected', () => {
  const save = migrate(pit()), c = command(save);
  const closed = migrate(travelTo(migrateRoom1Game(room1BeforeSite2()), { kind: 'site-camp', siteId: sites[0].id }));
  assert.ok(closed.closedSites.includes(sites[0].id)); assert.equal(preparePlayerTerrainTransaction(closed, c, session).kind, 'rejected');
  assert.equal(preparePlayerTerrainTransaction(migrate(travelTo(pit(), { kind: 'hub' })), c, session).kind, 'rejected');
  assert.equal(preparePlayerTerrainTransaction(save, { ...c, target: { ...c.target, block: { ...c.target.block, siteId: sites[1].id } } }, session).kind, 'rejected');
  assert.equal(preparePlayerTerrainTransaction(save, c, 'new-session').kind, 'rejected');
});

test('terrain transaction: invalid/future gameplay, terrain and manifest contracts fail without a candidate', () => {
  const save = migrate(pit()), c = command(save);
  const mutations = [
    (s: TerrainGameSave) => { (s as { version: number }).version = 28; },
    (s: TerrainGameSave) => { s.gameplayContract = { id: 'future', revision: 1 } as typeof s.gameplayContract; },
    (s: TerrainGameSave) => { s.terrain[s.activeSiteId].contractRevision = 2 as 1; },
    (s: TerrainGameSave) => { s.economy.sites[s.activeSiteId].layout = 2 as 1; },
    (s: TerrainGameSave) => { s.economy.sites[s.activeSiteId].levels = 9; },
    (s: TerrainGameSave) => { s.economy.sites[s.activeSiteId].outcomes[c.target.block.columnId] = 1; },
    (s: TerrainGameSave) => { s.economy.coins = Number.MAX_SAFE_INTEGER; },
  ];
  for (const mutate of mutations) {
    const source = structuredClone(save); mutate(source); const before = structuredClone(source);
    const r = preparePlayerTerrainTransaction(source, c, session); assert.equal(r.kind, 'invalid-source');
    assert.equal('candidate' in r, false); assert.deepEqual(source, before);
  }
  const wrong = { ...c, target: { ...c.target, block: { ...c.target.block, contractRevision: 2 } } };
  assert.equal(preparePlayerTerrainTransaction(save, wrong, session).kind, 'rejected');
});

test('terrain transaction: incomplete identities, arbitrary power and nonstationary/out-of-reach inputs fail closed', () => {
  const save = migrate(pit()), c = command(save);
  for (const cmd of [null, {}, { ...c, damage: 5 }, { ...c, target: { ...c.target, expected: undefined } },
    { ...c, input: { ...c.input, moving: true } }, { ...c, input: { ...c.input, position: { x: 1000, z: 1000 } } }]) {
    const r = preparePlayerTerrainTransaction(save, cmd as PlayerTerrainTransactionCommand, session);
    assert.equal(r.kind, 'rejected'); assert.equal('candidate' in r, false);
  }
});

test('terrain transaction: manifest outcomes never regenerate when mutable live site depths change', () => {
  const save = migrate(pit()), id = rewardCell(save, 1), half = prepared(save, command(save, id)).candidate, c = command(half, id);
  const expected = prepared(half, c), original = ROOM1_SITES.map(s => ({ levels: s.grid.levels, floorY: s.grid.floorY }));
  try {
    for (const s of ROOM1_SITES) { s.grid.levels = 32; s.grid.floorY = -22.4; }
    assert.deepEqual(prepared(half, c), expected);
  } finally { ROOM1_SITES.forEach((s, i) => Object.assign(s.grid, original[i])); }
});

test('terrain transaction: historical excluded and claimed rewards remain untouched on unrelated excavation', () => {
  const old = parseRoom1Game(JSON.stringify(fixtures.purchased14), 42)!; assert.ok(old);
  const source = travelTo(travelTo(old, { kind: 'site-camp', siteId: sites[1].id }), { kind: 'site-pit', siteId: sites[1].id });
  const save = migrate(source); assert.ok(save.economy.sites[sites[0].id].excluded.length > 0);
  const r = prepared(save); assert.deepEqual(r.candidate.economy, save.economy);
  const content = room1TerrainContent(sites[0].id)!, excluded = room1SoilUnits(content)[0];
  const c = command(save); c.target = { ...c.target, block: { siteId: sites[0].id, contractRevision: 1, columnId: excluded.columnId, layer: 0 } };
  assert.equal(preparePlayerTerrainTransaction(save, c, session).kind, 'rejected');
});

test('terrain transaction: exposed fossils are reported without cleaning, collection or custody mutations', () => {
  let old = pit(); const site = sites[0], content = room1TerrainContent(site.id)!, find = content.finds[0], last = find.coverage.at(-1)!;
  old = advanceMuseum(old, { ...museumJourney(old), dig: Object.fromEntries(find.coverage.map(c => [c.columnId, c === last ? 0.5 : 1])) }) as Room1GameSave;
  const save = migrate(old); assert.equal(terrainFindExposed(save, find.discoveryId), false);
  const r = prepared(save, command(save, last.columnId)); assert.equal(terrainFindExposed(r.candidate, find.discoveryId), true);
  assert.ok(r.effects.newlyExposedDiscoveryIds.includes(find.discoveryId));
  assert.ok(r.effects.pendingDependencies.some(d => d.code === 'fossil-transition-pending'));
  unchangedOtherFields(save, r.candidate);
});

function helperSave() {
  const old = parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!; assert.ok(old);
  const cell = sites[1].cells[0]; let next = startHelperTask(settleDeliveries(old), cell.id);
  next = workHelper(next, cell, 0.05); assert.ok(next.helpers.owned[0].task!.work > 0);
  return migrate(next);
}

test('terrain transaction: player contention atomically retires only the conflicting task without crediting private work', () => {
  const save = helperSave(), id = save.helpers.owned[0].task!.target.columnId, original = structuredClone(save);
  const r = preparePlayerTerrainTransaction(save, command(save, id), session);
  assert.equal(r.kind, 'prepared');
  if (r.kind === 'prepared') {
    assert.equal(r.candidate.helpers.owned[0].task, null);
    assert.equal(r.candidate.helpers.owned[0].siteId, save.helpers.owned[0].siteId);
    assert.equal(r.effects.acceptedDamage, 1); assert.deepEqual(r.candidate.economy, save.economy);
    assert.equal(r.effects.helperTasks[0].reason, 'player-contention');
    assert.equal(r.effects.helperTasks[0].privateWork, save.helpers.owned[0].task!.work);
  }
  assert.deepEqual(save, original);
});

test('terrain transaction: unrelated active helper work and runtime phase remain intact', () => {
  const save = helperSave(); save.helpers.owned[0].phase = 'digging';
  const id = sites[1].cells.find(c => c.id !== save.helpers.owned[0].task!.target.columnId
    && resolveTerrainColumn(resolveSavedTerrain(save, sites[1].id)!, c.id)!.completedLayers === 1)!.id;
  const r = prepared(save, command(save, id)); assert.deepEqual(r.candidate.helpers, save.helpers);
  assert.equal(r.candidate.helpers.owned[0].phase, 'digging'); unchangedOtherFields(save, r.candidate);
});

test('terrain transaction: museum, fossil masks, visitor ledger, custody and upgrades remain unchanged', () => {
  const save = migrate(parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!);
  const r = prepared(save); unchangedOtherFields(save, r.candidate);
  assert.ok(Object.keys(save.cleaning).length); assert.ok(Object.keys(save.custody).length); assert.equal(save.upgrades.owned.length, 3);
});

test('terrain transaction: failed persistence retains exact candidate and retry publishes accounting/effects once', () => {
  const base = migrate(pit()), id = rewardCell(base, 1), half = prepared(base, command(base, id)).candidate;
  let live = half, raw = JSON.stringify(half), fail = true, effects = 0, preparations = 0;
  const writes: string[] = [], jobs: (() => void)[] = [];
  const committer = createCommitter<TerrainGameSave>({ getItem: () => raw, removeItem() {},
    setItem(key, value) { assert.equal(key, SAVE_KEY); writes.push(value); if (fail) throw Error('quota'); raw = value; } }, () => {},
    { set(run) { jobs.push(run); return run; }, clear() {} });
  committer.enable(); const c = command(live, id);
  preparations++; const transaction = prepared(live, c);
  assert.equal(effects, 0); assert.equal(live, half);
  const publish = (saved: TerrainGameSave) => { live = saved; effects += transaction.effects.reward.credited; };
  assert.equal(committer.commit(transaction.candidate, publish), 'failed');
  assert.equal(live, half); assert.equal(effects, 0); assert.equal(parseTerrainGame(raw)!.economy.coins, 20);
  assert.equal(committer.canMutate(), false); assert.equal(committer.commit(transaction.candidate, publish), 'blocked');
  assert.equal(committer.checkpoint(half), false);
  assert.equal(committer.flush(), 'failed'); assert.equal(effects, 0);
  fail = false; assert.equal(committer.flush(), 'saved'); assert.equal(effects, 1); assert.equal(live.economy.coins, 21);
  assert.deepEqual(live, transaction.candidate); assert.deepEqual(parseTerrainGame(raw), live);
  assert.equal(preparations, 1); assert.equal(new Set(writes).size, 1);
  assert.equal(committer.flush(), 'idle'); for (const job of jobs) job(); assert.equal(effects, 1);
  assert.equal(preparePlayerTerrainTransaction(live, c, session).kind, 'rejected'); committer.dispose();
});

test('terrain transaction: preparation is deterministic and returned candidate/effects cannot be changed by the caller', () => {
  const save = migrate(pit()), c = command(save), a = prepared(save, c), b = prepared(save, c);
  assert.deepEqual(a, b); assert.ok(Object.isFrozen(a.candidate.economy)); assert.ok(Object.isFrozen(a.effects.block));
  assert.throws(() => { a.candidate.economy.coins++; }, TypeError);
  save.economy.coins = 999; c.input.position.x = 999;
  assert.equal(a.candidate.economy.coins, 20); assert.deepEqual(a, b);
});
