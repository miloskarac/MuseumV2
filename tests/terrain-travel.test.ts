import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { captureTerrainTravelGuard, prepareTerrainTravelCommand, resolveTerrainTravelSpawn, ROOM1_TRAVEL_V1 } from '../src/game/terrain-travel.ts';
import type { TerrainTravelAction } from '../src/game/terrain-travel.ts';
import { createTerrainGame, validateTerrainGame, parseTerrainGame } from '../src/persistence/terrain-save.ts';
import type { TerrainGameSave } from '../src/persistence/terrain-save.ts';
import { room1TerrainContent, room1SoilUnits } from '../src/persistence/contracts/room1-terrain-v1.ts';
import { ROOM1_PLAY_V1 } from '../src/persistence/contracts/room1-play-v1.ts';
import { createRoom1Game, migrateRoom1Game } from '../src/game/room1-economy.ts';
import type { Room1GameSave } from '../src/game/room1-economy.ts';
import { parseRoom1Game, loadRoom1Game } from '../src/persistence/room1-game-save.ts';
import { buySite, travelTo, travelSpawn } from '../src/game/world-map.ts';
import type { WorldLocation } from '../src/game/world-map.ts';
import { buyPurchase, advanceMuseum, museumJourney } from '../src/game/purchases.ts';
import { startHelperTask, workHelper } from '../src/game/helpers.ts';
import { settleDeliveries } from '../src/game/storage.ts';
import { ROOM1_SITES, sitePlot } from '../src/content/journey.ts';
import { MAP_SITES } from '../src/content/world-map.ts';
import { ECONOMY } from '../src/content/economy.ts';
import { ARRIVAL } from '../src/game/navigation.ts';
import { resolveTerrainRoom1 } from '../src/game/terrain-room1-adapter.ts';
import { prepareTerrainMuseumCommand, captureTerrainMuseumGuard } from '../src/game/terrain-museum.ts';
import { prepareTerrainSiteCompletion } from '../src/game/terrain-site-completion.ts';
import { createCommitter } from '../src/app/commit.ts';
import { native, visitorCheckpoint, populate, contract, session } from './helpers/terrain-visitor-fixture.ts';
import { room1BeforeSite2, threeRoom1Displays, recoverWalchia } from './helpers/walchia-fixture.ts';

const sequence = 1;
const sites = ROOM1_PLAY_V1.sites, first = sites[0].id, second = sites[1].id;
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/save-compatibility.json', import.meta.url), 'utf8'));
function owned() { return migrateRoom1Game(room1BeforeSite2()); }
function purchaseReady() {
  const old = owned(), paid = old.world.owned[0].paid;
  return { ...old, economy: { ...old.economy, coins: old.economy.coins + paid }, world: { ...old.world, owned: [] } };
}
function pit(siteId = second) {
  return travelTo(travelTo(siteId === first ? createRoom1Game(42) : owned(), { kind: 'site-camp', siteId }), { kind: 'site-pit', siteId });
}
function cmd(s: unknown, action: TerrainTravelAction) {
  // Capture unmodified invalid snapshots too for explicit rejection/dependency tests.
  return { ...action, guard: { session, sequence, expected: structuredClone(s) } };
}
function run(s: unknown, action: TerrainTravelAction) {
  const before = structuredClone(s), r = prepareTerrainTravelCommand(s, cmd(s, action), session, contract, sequence);
  assert.deepEqual(s, before); return r;
}
function prepared(s: unknown, action: TerrainTravelAction) {
  const r = run(s, action); assert.equal(r.kind, 'prepared', JSON.stringify(r)); if (r.kind !== 'prepared') throw Error();
  assert.equal(validateTerrainGame(r.candidate).valid, true); return r;
}
function rejected(s: unknown, action: TerrainTravelAction, code: string) {
  const r = run(s, action); assert.equal(r.kind, 'rejected', JSON.stringify(r)); if (r.kind === 'rejected') assert.equal(r.issues[0].code, code);
  assert.equal('candidate' in r, false); assert.equal('effects' in r, false);
}
function unchangedFields(a: TerrainGameSave, b: TerrainGameSave, allowed: string[]) {
  for (const key of Object.keys(a)) if (!allowed.includes(key)) assert.deepEqual(a[key as keyof TerrainGameSave], b[key as keyof TerrainGameSave], key);
}
const travel = (destination: WorldLocation): TerrainTravelAction => ({ kind: 'travel', destination });
const restore: TerrainTravelAction = { kind: 'restore', destination: 'saved' };

test('native travel: Site 2 purchase costs frozen 20 coins, without Eryops completion or first-visit initialization', () => {
  const old = purchaseReady(), s = native(old), r = prepared(s, { kind: 'buy-site', siteId: second });
  assert.equal(resolveTerrainRoom1(s)!.siteAccess(second).price, 20);
  assert.equal(resolveTerrainRoom1(s)!.progress.displayedExhibitIds.includes('eryops'), false);
  assert.deepEqual(r.candidate, native(buySite(old, second))); assert.equal(r.effects.charged, 20);
  assert.deepEqual(r.effects.ownership, { id: second, source: 'purchase', paid: 20 });
  assert.equal(r.candidate.terrain[second], undefined); assert.equal(r.candidate.economy.sites[second], undefined);
  unchangedFields(s, r.candidate, ['economy', 'world']); assert.deepEqual(r.candidate.economy.sites, s.economy.sites);
  assert.deepEqual(run(r.candidate, { kind: 'buy-site', siteId: second }), { kind: 'unchanged' });
  assert.deepEqual(run(s, { kind: 'buy-site', siteId: first }), { kind: 'unchanged' });
});
test('native travel: legitimate two-display progression buys the Eryops stand before Site 2, then enters it', () => {
  let old = purchaseReady(); old.museum.owned = old.museum.owned.filter(o => o.id !== 'stand-eryops'); old.economy.coins += 16;
  let s = native(old); rejected(s, { kind: 'buy-site', siteId: second }, 'eryopsStandFirst');
  const stand = prepareTerrainMuseumCommand(s, { kind: 'buy-stand', id: 'stand-eryops', guard: captureTerrainMuseumGuard(s, session) }, session, contract);
  assert.equal(stand.kind, 'prepared'); if (stand.kind !== 'prepared') throw Error();
  s = prepared(stand.candidate, { kind: 'buy-site', siteId: second }).candidate;
  s = prepared(s, travel({ kind: 'site-camp', siteId: second })).candidate;
  s = prepared(s, travel({ kind: 'site-pit', siteId: second })).candidate;
  assert.equal(s.room, 'excavation'); assert.deepEqual(resolveTerrainRoom1(s)!.progress.displayedExhibitIds, ['dimetrodon', 'trilobite']);
});
test('native travel: prerequisite, insufficient funds, unknown sites and outside-museum purchase compatibility', () => {
  rejected(createTerrainGame(42), { kind: 'buy-site', siteId: second }, 'eryopsStandFirst');
  const poor = buyPurchase(visitorCheckpoint(2), 'stand-eryops'); // No balance: the stand remains unowned.
  rejected(native(poor), { kind: 'buy-site', siteId: second }, 'eryopsStandFirst');
  const s = native(purchaseReady()); s.economy.coins -= 16; s.upgrades.owned.push({ id: 'boots', paid: 16 });
  rejected(s, { kind: 'buy-site', siteId: second }, 'insufficient');
  for (const siteId of ['missing', 'future-site-03']) rejected(s, { kind: 'buy-site', siteId }, 'future');
  const old = travelTo(purchaseReady(), { kind: 'site-camp', siteId: first });
  assert.deepEqual(prepared(native(old), { kind: 'buy-site', siteId: second }).candidate, native(buySite(old, second)));
});
test('native travel: first camp visit materializes the frozen terrain and deterministic manifest atomically', () => {
  const old = owned(), s = native(old), r = prepared(s, travel({ kind: 'site-camp', siteId: second }));
  const content = room1TerrainContent(second)!;
  assert.deepEqual(r.candidate, native(travelTo(old, { kind: 'site-camp', siteId: second })));
  assert.deepEqual(r.effects.materializedSites, [second]); assert.deepEqual(r.candidate.terrain[second], { contractRevision: 1, contentRevision: 1, columns: {} });
  assert.equal(r.candidate.economy.sites[second].levels, 2); assert.equal(r.candidate.economy.sites[first].levels, 1);
  assert.deepEqual(Object.keys(r.candidate.economy.sites[second].outcomes), room1SoilUnits(content).map(u => u.id));
  assert.equal(Object.keys(r.candidate.economy.sites[second].outcomes).length, 128);
  assert.deepEqual(r.candidate.economy.sites[second].claimed, []); assert.deepEqual(r.candidate.economy.sites[second].excluded, []);
  assert.equal(r.candidate.economy.coins, s.economy.coins); assert.deepEqual(r.candidate.terrain[first], s.terrain[first]);
  assert.ok(sites[0].requiredDiscoveryIds.includes('trilobite-slab')); assert.ok(sites[1].requiredDiscoveryIds.includes('walchia-slab'));
});
for (const siteId of [first, second]) test(`native travel: camp, pit, return camp and museum match schema 26 for ${siteId}`, () => {
  let old = siteId === first ? createRoom1Game(42) : owned(), s = native(old);
  for (const target of [{ kind: 'site-camp', siteId }, { kind: 'site-pit', siteId }, { kind: 'site-camp', siteId }, { kind: 'hub' }] as const) {
    const r = prepared(s, travel(target)); old = travelTo(old, target); s = r.candidate;
    assert.deepEqual(s, native(old)); const expected = travelSpawn(old);
    assert.deepEqual(r.effects.spawn, { x: expected.x, z: expected.z }); assert.deepEqual(r.effects.direction, { x: 0, z: -1 });
    assert.deepEqual(resolveTerrainTravelSpawn(s), r.effects.spawn);
  }
  assert.deepEqual(run(s, travel({ kind: 'hub' })), { kind: 'unchanged' });
});
test('native travel: direct pit shortcuts, wrong camp, unknown and unowned destinations are rejected', () => {
  const s = native(owned()); rejected(s, travel({ kind: 'site-pit', siteId: second }), 'travel-ineligible');
  rejected(createTerrainGame(42), travel({ kind: 'site-camp', siteId: second }), 'travel-ineligible');
  rejected(s, travel({ kind: 'site-camp', siteId: 'future-site-03' }), 'travel-ineligible');
  const camp = prepared(s, travel({ kind: 'site-camp', siteId: first })).candidate;
  rejected(camp, travel({ kind: 'site-pit', siteId: second }), 'travel-ineligible');
  // Ownership alone cannot bypass the independent historical site-closure prerequisite.
  const notClosed = native(owned()); notClosed.closedSites = [];
  rejected(notClosed, travel({ kind: 'site-camp', siteId: second }), 'site-prerequisite');
});
test('native travel: repeated visits retain partial/off-grid terrain, manifests, rewards and cleaning exactly', () => {
  let old = pit(), site = sites[1];
  old = advanceMuseum(old, { ...museumJourney(old), dig: { ...old.dig, [site.cells[0].id]: 0.125, [site.cells[1].id]: 0.5 } }) as Room1GameSave;
  let s = native(old); const original = structuredClone(s);
  for (let i = 0; i < 3; i++) for (const target of [{ kind: 'hub' }, { kind: 'site-camp', siteId: second }, { kind: 'site-pit', siteId: second }] as const) {
    const r = prepared(s, travel(target)); s = parseTerrainGame(JSON.stringify(r.candidate))!;
    assert.deepEqual(r.effects.materializedSites, []); assert.deepEqual(s.terrain, original.terrain); assert.deepEqual(s.economy, original.economy);
  }
  assert.deepEqual(prepared(s, restore).candidate, s);
});
test('native travel: first materialization ignores mutable live depths, reward tuning and site prices', () => {
  const s = native(owned()), expected = prepared(s, travel({ kind: 'site-camp', siteId: second })), priceSource = native(purchaseReady());
  const levels = ROOM1_SITES[1].grid.levels, chance = ECONOMY.dropChance, price = MAP_SITES[1].cost;
  try {
    ROOM1_SITES[1].grid.levels = 8; (ECONOMY as { dropChance: number }).dropChance = 1; (MAP_SITES[1] as { cost: number }).cost = 999;
    assert.deepEqual(prepared(s, travel({ kind: 'site-camp', siteId: second })), expected);
    assert.equal(prepared(priceSource, { kind: 'buy-site', siteId: second }).effects.charged, 20);
  } finally { ROOM1_SITES[1].grid.levels = levels; (ECONOMY as { dropChance: number }).dropChance = chance; (MAP_SITES[1] as { cost: number }).cost = price; }
});
test('native travel: missing half of terrain/manifest pair and changed outcomes are rejected without repair or reroll', () => {
  const s = native(pit());
  for (const mutate of [(v: TerrainGameSave) => { delete v.terrain[second]; }, (v: TerrainGameSave) => { delete v.economy.sites[second]; },
    (v: TerrainGameSave) => { const key = Object.keys(v.economy.sites[second].outcomes)[0]; v.economy.sites[second].outcomes[key] ^= 1; }]) {
    const bad = structuredClone(s); mutate(bad);
    for (const action of [restore, travel({ kind: 'hub' })]) { const r = run(bad, action); assert.equal(r.kind, 'invalid-source'); assert.equal('candidate' in r, false); }
  }
});
test('native travel: helper private work is paused with travel without cancellation, terrain credit or assignment loss', () => {
  let old = settleDeliveries(parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!);
  const cell = sites[1].cells[0]; old = workHelper(startHelperTask(old, cell.id), cell, 0.05);
  const s = native(old); s.helpers.owned[0].phase = 'digging'; const before = structuredClone(s.helpers);
  const r = prepared(s, travel({ kind: 'hub' }));
  assert.deepEqual(r.candidate, native(travelTo(old, { kind: 'hub' })));
  assert.deepEqual(r.candidate.helpers.owned[0], { ...before.owned[0], phase: 'paused' }); assert.deepEqual(r.effects.pausedHelperIds, ['helper-1']);
  assert.deepEqual(r.candidate.terrain, s.terrain); assert.deepEqual(r.candidate.economy, s.economy);
});
for (const target of [{ kind: 'hub' }, { kind: 'site-camp', siteId: first }, { kind: 'site-camp', siteId: second }] as const)
  test(`native travel: interrupted delivery settles at its original site during ${JSON.stringify(target)}`, () => {
    const old = parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!, s = native(old);
    const deliveries = Object.keys(s.custody).filter(id => s.custody[id].location === 'delivery'); assert.ok(deliveries.length);
    const r = prepared(s, travel(target)); assert.deepEqual(r.candidate, native(travelTo(old, target)));
    assert.deepEqual(r.effects.settledDeliveries, deliveries);
    for (const id of deliveries) assert.deepEqual(r.candidate.custody[id], { siteId: s.custody[id].siteId, location: 'storage' });
    unchangedFields(s, r.candidate, ['room', 'activeSiteId', 'world', 'helpers', 'custody', 'visitors']);
    assert.deepEqual(r.candidate.collected, s.collected);
  });
test('native travel: paid visitors retire on museum departure while waiting IDs and cash survive', () => {
  const old = populate(2, 2), s = native(old), r = prepared(s, travel({ kind: 'site-camp', siteId: first }));
  assert.deepEqual(r.candidate, native(travelTo(old, { kind: 'site-camp', siteId: first })));
  assert.deepEqual(r.effects.retiredVisitorIds, [1, 2]); assert.deepEqual(r.candidate.visitors.visits, [{ id: 3, paid: 0 }, { id: 4, paid: 0 }]);
  assert.equal(r.candidate.pendingTicketRevenue, s.pendingTicketRevenue); assert.deepEqual(r.candidate.economy, s.economy);
});
test('native restoration: exact historical loaded delivery, visitor, storage, cleaning and paused-task behavior', () => {
  for (const key of Object.keys(fixtures)) {
    const old = parseRoom1Game(JSON.stringify(fixtures[key]), 42)!; assert.ok(old);
    const s = native(old), result = prepared(s, restore);
    const loaded = loadRoom1Game({ getItem: () => JSON.stringify(old), setItem() { assert.fail(); }, removeItem() { assert.fail(); } }, 42);
    assert.equal(loaded.kind, 'ready'); if (loaded.kind !== 'ready') throw Error();
    assert.deepEqual(result.candidate, native(loaded.save), key);
    const spawn = travelSpawn(loaded.save); assert.deepEqual(result.effects.spawn, { x: spawn.x, z: spawn.z });
    assert.deepEqual(result.candidate.economy, s.economy); assert.deepEqual(result.candidate.terrain, s.terrain);
    assert.deepEqual(prepared(result.candidate, restore).candidate, result.candidate);
  }
});
test('native restoration: partial pit reload keeps exact work and explicit returns use authorized camp/museum transitions', () => {
  let old = pit(first); old = advanceMuseum(old, { ...museumJourney(old), dig: { [sites[0].cells[0].id]: 0.5 } }) as Room1GameSave;
  const s = native(old), loaded = parseTerrainGame(JSON.stringify(s))!;
  const resumed = prepared(loaded, restore); assert.deepEqual(resumed.candidate, s); assert.deepEqual(resumed.effects.spawn, resolveTerrainTravelSpawn(s));
  for (const [destination, target] of [['museum', { kind: 'hub' }], ['camp', { kind: 'site-camp', siteId: first }]] as const) {
    const r = prepared(s, { kind: 'restore', destination }); assert.deepEqual(r.candidate, native(travelTo(old, target)));
    assert.deepEqual(r.candidate.terrain, s.terrain); assert.deepEqual(r.candidate.economy, s.economy);
  }
});
test('native restoration: valid active or paused helper tasks retain exact identity, assignment and private work', () => {
  let old = settleDeliveries(parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!);
  const cell = sites[1].cells[0]; old = workHelper(startHelperTask(old, cell.id), cell, 0.05);
  for (const phase of ['paused', 'digging'] as const) {
    const s = native(old); s.helpers.owned[0].phase = phase;
    const r = prepared(s, restore);
    assert.deepEqual(r.candidate.helpers.owned[0], { ...s.helpers.owned[0], phase: 'paused' });
    unchangedFields(s, r.candidate, ['helpers', 'visitors', 'custody']);
  }
});
test('native travel: old command cannot replay after a round trip returns to byte-identical state', () => {
  const s = createTerrainGame(42), action = travel({ kind: 'site-camp', siteId: first });
  const guard = captureTerrainTravelGuard(s, session, 1)!; const c = { ...action, guard };
  const away = prepareTerrainTravelCommand(s, c, session, contract, 1); assert.equal(away.kind, 'prepared'); if (away.kind !== 'prepared') throw Error();
  const back = prepareTerrainTravelCommand(away.candidate, { ...travel({ kind: 'hub' }),
    guard: captureTerrainTravelGuard(away.candidate, session, 2) }, session, contract, 2);
  assert.equal(back.kind, 'prepared'); if (back.kind !== 'prepared') throw Error(); assert.deepEqual(back.candidate, s);
  const replay = prepareTerrainTravelCommand(back.candidate, c, session, contract, 3);
  assert.equal(replay.kind, 'rejected'); if (replay.kind === 'rejected') assert.equal(replay.issues[0].code, 'stale-sequence');
  assert.equal(prepareTerrainTravelCommand(s, c, session, contract, NaN).kind, 'rejected');
  assert.equal(captureTerrainTravelGuard(s, session, -1), null);
});
for (const siteId of [first, second]) test(`native travel/restoration: closed ${siteId} stays closed, camp visit works, closed-pit metadata repairs explicitly`, () => {
  const old = siteId === first ? owned() : recoverWalchia(threeRoom1Displays()), s = native(old);
  assert.ok(s.closedSites.includes(siteId)); const camp = prepared(s, travel({ kind: 'site-camp', siteId })).candidate;
  rejected(camp, travel({ kind: 'site-pit', siteId }), 'travel-ineligible');
  const bad = { ...camp, room: 'excavation', world: { ...camp.world, location: { kind: 'site-pit', siteId } } };
  assert.equal(validateTerrainGame(bad).valid, false); assert.ok(captureTerrainTravelGuard(bad, session, sequence));
  const r = prepared(bad, restore); assert.equal(r.effects.repairedLocation, true); assert.deepEqual(r.candidate, camp);
  assert.deepEqual(r.effects.spawn, { x: sitePlot(sites.find(s => s.id === siteId)!).entrance.x, z: sitePlot(sites.find(s => s.id === siteId)!).entrance.z - 1.15 });
  assert.equal(run(bad, travel({ kind: 'hub' })).kind, 'invalid-source');
});
test('native restoration: malformed/unowned locations recover only metadata, never invalid finance or helper work', () => {
  const s = createTerrainGame(42);
  for (const location of [null, {}, { kind: 'unknown' }, { kind: 'site-camp', siteId: second }, { kind: 'site-pit', siteId: 'removed' }]) {
    const bad = { ...s, activeSiteId: 'removed', world: { ...s.world, location } };
    const r = prepared(bad, restore); assert.deepEqual(r.candidate, s); assert.equal(r.effects.repairedLocation, true);
    const corrupt = { ...bad, economy: { ...bad.economy, coins: 999 } };
    assert.equal(run(corrupt, restore).kind, 'invalid-source');
  }
});
test('native restoration: cleanup/exit resumes at the saved stage; ordinary travel and redirected restore cannot skip it', () => {
  for (const full of [false, true]) {
    let old = pit(first); old = advanceMuseum(old, { ...museumJourney(old),
      dig: Object.fromEntries(sites[0].cells.filter(c => full || c.discoveryId).map(c => [c.id, 1])), collected: [...sites[0].requiredDiscoveryIds] }) as Room1GameSave;
    const s = native(old), r = prepared(s, restore); assert.equal(r.effects.completion, full ? 'exit' : 'cleanup');
    assert.deepEqual(r.candidate, s); rejected(s, travel({ kind: 'hub' }), 'travel-ineligible');
    rejected(s, { kind: 'restore', destination: 'camp' }, 'travel-ineligible'); rejected(s, { kind: 'restore', destination: 'museum' }, 'travel-ineligible');
    rejected(s, { kind: 'buy-site', siteId: second }, 'busy');
    if (full) {
      const exited = prepareTerrainSiteCompletion(s, { kind: 'exit-pit', session, siteId: first, position: sites[0].interaction }, session);
      assert.equal(exited.kind, 'lifecycle-prepared'); if (exited.kind !== 'lifecycle-prepared') throw Error();
      const camp = prepared(exited.candidate, restore); assert.equal(camp.effects.completion, 'exit'); assert.deepEqual(camp.effects.spawn, sitePlot(sites[0]).entrance);
    }
  }
});
test('native restoration: schema-26 migration and stale helper work return dependencies without implicit approval', () => {
  const historical = parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!;
  const migration = run(historical, restore); assert.equal(migration.kind, 'dependency'); assert.equal('candidate' in migration, false);
  let old = settleDeliveries(historical), cell = sites[1].cells[0]; old = workHelper(startHelperTask(old, cell.id), cell, 0.05);
  const s = native(old); s.helpers.owned[0].task!.start.damage += 0.5;
  const r = run(s, restore); assert.equal(r.kind, 'dependency'); assert.equal('candidate' in r, false);
  if (r.kind === 'dependency') assert.ok(r.issues.some(i => i.code === 'helper-recovery-required'));
  assert.equal(run(s, travel({ kind: 'hub' })).kind, 'invalid-source');
});
test('native travel: malformed, future, unknown-contract, stale and replayed commands fail without mutation', () => {
  const s = native(owned()), action = travel({ kind: 'site-camp', siteId: second }), c = cmd(s, action);
  for (const bad of [null, {}, { ...c, kind: 'teleport' }, { ...c, destination: { kind: 'outdoor-hub' } }, { ...c, guard: {} }, { ...c, extra: true }])
    assert.equal(prepareTerrainTravelCommand(s, bad, session, contract, sequence).kind, 'invalid-command');
  for (const version of [26, 28]) { const bad = { ...s, version }; assert.equal(run(bad, action).kind, 'invalid-source'); }
  for (const reference of [undefined, { id: 'future', revision: 1 }, { id: 'room1', revision: 2 }])
    assert.equal(prepareTerrainTravelCommand(s, c, session, reference, sequence).kind, 'rejected');
  const unknown = { ...s, gameplayContract: { id: 'future', revision: 1 } }; assert.equal(run(unknown, restore).kind, 'invalid-source');
  assert.equal(prepareTerrainTravelCommand(s, c, 'new-session', contract, sequence).kind, 'rejected');
  const next = prepared(s, action).candidate; assert.equal(prepareTerrainTravelCommand(next, c, session, contract, sequence).kind, 'rejected');
  assert.deepEqual(run(next, action), { kind: 'unchanged' });
  assert.equal(captureTerrainTravelGuard(s, '', sequence), null); assert.equal(captureTerrainTravelGuard({}, session, sequence), null);
});
test('native travel: deterministic independent proposals, frozen effects, no source freezing and spawn parity', () => {
  const s = native(owned()), action = travel({ kind: 'site-camp', siteId: second }), r = prepared(s, action);
  assert.deepEqual(prepared(s, action), r); assert.ok(Object.isFrozen(r.candidate.terrain)); assert.ok(Object.isFrozen(r.effects.spawn));
  assert.equal(Object.isFrozen(s), false); assert.throws(() => r.candidate.economy.coins++, TypeError);
  assert.deepEqual(ROOM1_TRAVEL_V1.museumArrival, ARRIVAL); assert.equal(resolveTerrainTravelSpawn({}), null);
});
for (const kind of ['purchase', 'materialize', 'travel-delivery', 'restore-delivery', 'restore-location'] as const)
  test(`native travel: failed ${kind} retains old state and retries identical composed candidate before effects`, () => {
    let source: unknown = kind === 'purchase' ? native(purchaseReady()) : kind === 'materialize' ? native(owned())
      : kind === 'restore-location' ? native(visitorCheckpoint()) : native(parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!);
    if (kind === 'restore-location') { const s = source as TerrainGameSave; source = { ...s, room: 'excavation', world: { ...s.world, location: { kind: 'site-pit', siteId: first } } }; }
    const action: TerrainTravelAction = kind === 'purchase' ? { kind: 'buy-site', siteId: second } : kind.startsWith('restore') ? restore
      : travel(kind === 'materialize' ? { kind: 'site-camp', siteId: second } : { kind: 'hub' });
    const r = prepared(source, action), c = cmd(source, action); let live = source, raw = JSON.stringify(source), failed = true, effects = 0;
    const writes: string[] = [], jobs: (() => void)[] = [];
    const writer = createCommitter<TerrainGameSave>({ getItem: () => raw, removeItem() {}, setItem(_k, v) {
      writes.push(v); assert.equal(effects, 0); if (failed) throw Error('quota'); raw = v;
    } }, () => {}, { set(run) { jobs.push(run); return run; }, clear() {} });
    writer.enable(); const publish = (saved: TerrainGameSave) => { live = saved; effects++; };
    assert.equal(writer.commit(r.candidate, publish), 'failed'); assert.equal(live, source); assert.equal(raw, JSON.stringify(source)); assert.equal(effects, 0);
    assert.equal(writer.commit(r.candidate, publish), 'blocked'); assert.equal(writer.checkpoint(r.candidate), false); assert.equal(writer.flush(), 'failed');
    failed = false; assert.equal(writer.flush(), 'saved'); assert.equal(effects, 1); assert.equal(new Set(writes).size, 1);
    assert.deepEqual(live, r.candidate); assert.deepEqual(parseTerrainGame(raw), live); assert.equal(writer.flush(), 'idle');
    for (const job of jobs) job(); assert.equal(effects, 1);
    assert.equal(prepareTerrainTravelCommand(live, c, session, contract, sequence).kind, 'rejected'); writer.dispose();
  });
test('native travel: reset and lock replacement cancel pending departure/spawn effects', () => {
  for (const cancel of ['reset', 'block'] as const) {
    const s = native(parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!), action = travel({ kind: 'hub' }), r = prepared(s, action); let effects = 0;
    const writer = createCommitter<TerrainGameSave>({ getItem: () => null, removeItem() {}, setItem() { throw Error('quota'); } }, () => {}, { set: () => 0, clear() {} });
    writer.enable(); writer.commit(r.candidate, () => effects++); writer[cancel](); writer.flush(); assert.equal(effects, 0);
    assert.equal(prepareTerrainTravelCommand(s, cmd(s, action), 'replacement', contract, sequence).kind, 'rejected'); writer.dispose();
  }
});
