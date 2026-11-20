import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTerrainGame, parseTerrainGame, validateTerrainGame, resolveSavedTerrain,
  terrainFindExposed, terrainRewardCleared } from '../src/persistence/terrain-save.ts';
import type { TerrainGameSave } from '../src/persistence/terrain-save.ts';
import { migrateSchema26Terrain } from '../src/persistence/terrain-migration.ts';
import { parseSchema26TerrainSource } from '../src/persistence/contracts/room1-save-v26.ts';
import { ROOM1_TERRAIN_V1, room1SoilUnits, legacyProgressFromColumn } from '../src/persistence/contracts/room1-terrain-v1.ts';
import { resolveTerrainGameplay, terrainRoom1Progress } from '../src/game/terrain-progression.ts';
import { createRoom1Game, migrateRoom1Game } from '../src/game/room1-economy.ts';
import type { Room1GameSave } from '../src/game/room1-economy.ts';
import { parseRoom1Game } from '../src/persistence/room1-game-save.ts';
import { parseMvpSave } from '../src/persistence/mvp-save.ts';
import { parseSave } from '../src/persistence/save.ts';
import { advanceMuseum, museumJourney, buyPurchase, placeOwnedGroup } from '../src/game/purchases.ts';
import { room1BeforeSite2, threeRoom1Displays, recoverWalchia } from './helpers/walchia-fixture.ts';
import { travelTo } from '../src/game/world-map.ts';
import { settleDeliveries } from '../src/game/storage.ts';
import { startHelperTask, helperLayer } from '../src/game/helpers.ts';
import { ROOM1_SITES, sitesFor, discoveriesFor } from '../src/content/journey.ts';
import { exhibitsFor, partsFor } from '../src/content/exhibit.ts';
import { findIsExposed } from '../src/game/burial.ts';
import { tileDepth } from '../src/game/journey.ts';
import { layerCleared } from '../src/game/economy.ts';
import { room1Complete, mvpDisplays, mvpTicketPrice, nextMvpStand } from '../src/game/mvp-progression.ts';

const historical = JSON.parse(readFileSync(new URL('./fixtures/save-compatibility.json', import.meta.url), 'utf8'));
const historical26 = (name: string): Room1GameSave => {
  const s = parseRoom1Game(JSON.stringify(historical[name]), 42); assert.ok(s); return s;
};
function migrate(s: Room1GameSave) {
  const original = structuredClone(s), r = migrateSchema26Terrain(s);
  assert.equal(r.kind, 'migrated', JSON.stringify(r)); assert.deepEqual(s, original);
  if (r.kind !== 'migrated') throw Error('Migration failed');
  assert.deepEqual(parseTerrainGame(JSON.stringify(r.save)), r.save);
  return r;
}
const nonTerrain26 = ({ version: _v, dig: _d, helpers: _h, ...s }: Room1GameSave) => s;
const nonTerrain27 = ({ version: _v, terrain: _t, helpers: _h, gameplayContract: _g, ...s }: TerrainGameSave) => s;
function secondSite() {
  return travelTo(travelTo(migrateRoom1Game(room1BeforeSite2()), { kind: 'site-camp', siteId: 'eryops-dig' }),
    { kind: 'site-pit', siteId: 'eryops-dig' });
}
function progressAt(s: Room1GameSave, columnId: string, progress: number) {
  const next = advanceMuseum(s, { ...museumJourney(s), dig: { ...s.dig, [columnId]: progress } }) as Room1GameSave;
  assert.ok(parseRoom1Game(JSON.stringify(next), 42)); return next;
}
function fullRoom() {
  let s = buyPurchase(recoverWalchia(threeRoom1Displays()), 'stand-walchia');
  s = advanceMuseum(s, placeOwnedGroup(s, 'walchia', 'walchia-whole', 'walchia-whole')) as Room1GameSave;
  assert.ok(parseRoom1Game(JSON.stringify(s), 42)); return s;
}
function nextFloat(value: number, direction: 1 | -1) {
  const buffer = new ArrayBuffer(8), view = new DataView(buffer);
  view.setFloat64(0, value); view.setBigUint64(0, view.getBigUint64(0) + BigInt(direction));
  return view.getFloat64(0);
}

test('schema 27: fresh creation uses explicit frozen contracts and matches migrated fresh finances', () => {
  const s = createTerrainGame(42), migrated = migrate(createRoom1Game(42)).save;
  assert.deepEqual(s, migrated); assert.equal(s.version, 27); assert.equal('dig' in s, false);
  assert.deepEqual(s.gameplayContract, { id: 'room1', revision: 1 });
  assert.deepEqual(Object.keys(s.terrain), ['courtyard-dig']); assert.deepEqual(s.terrain['courtyard-dig'].columns, {});
  const site = resolveSavedTerrain(s, 'courtyard-dig')!;
  assert.equal(site.contract.layers.length, 1); assert.equal(site.contract.layers[0].durability, 2);
  assert.ok(Object.isFrozen(site.contract)); assert.ok(Object.isFrozen(site.contract.layers));
  assert.equal(s.economy.coins, 20); assert.deepEqual(s.helpers, { version: 2, nextTask: 1, owned: [] });
  for (const seed of [-1, 0.5, NaN, Infinity, 0x100000000]) assert.throws(() => createTerrainGame(seed));
});

for (const name of Object.keys(historical)) test(`schema 27: historical ${name} preserves every non-terrain account and entitlement`, () => {
  const s = historical26(name), r = migrate(s).save;
  assert.deepEqual(parseSchema26TerrainSource(JSON.stringify(s)), s);
  assert.deepEqual(nonTerrain27(r), nonTerrain26(s));
  assert.deepEqual(r.helpers.owned.map(({ task: _t, ...h }) => h), s.helpers.owned.map(({ task: _t, ...h }) => h));
  assert.notStrictEqual(r.economy, s.economy);
  for (const site of ROOM1_TERRAIN_V1) for (const id of site.terrain.columnIds) if (Object.hasOwn(s.dig, id)) {
    const column = r.terrain[site.siteId].columns[id];
    assert.equal(legacyProgressFromColumn(column, site.terrain.layers.length), s.dig[id]);
  }
});

for (const siteIndex of [0, 1]) test(`schema 27: depth ${siteIndex + 1} preserves arbitrary fractions, completed columns and uneven depths`, () => {
  const site = ROOM1_SITES[siteIndex], base = siteIndex ? secondSite() : createRoom1Game(42);
  const id = site.cells.find(c => !c.discoveryId)!.id;
  for (const p of [0, Number.MIN_VALUE, 0.123456789, 1 / 3, 0.5, 0.75, 1]) {
    const s = progressAt(base, id, p), r = migrate(s);
    const column = r.save.terrain[site.id].columns[id];
    assert.equal(legacyProgressFromColumn(column, site.grid.levels), p);
    assert.equal(column.completedLayers, Math.floor(p * site.grid.levels));
    assert.equal(column.damage, (p * site.grid.levels % 1) * 2);
    assert.deepEqual(r.save.economy, s.economy);
    if (column.damage !== tileDepth(p, site.grid.levels).hits) assert.ok(r.notices.some(n => n.code === 'off-grid-progress-preserved'));
  }
});

for (const siteIndex of [0, 1]) test(`schema 27: exact and adjacent layer boundaries at historical depth ${siteIndex + 1} have explicit outcomes`, () => {
  const site = ROOM1_SITES[siteIndex], base = siteIndex ? secondSite() : createRoom1Game(42);
  const id = site.cells.find(c => !c.discoveryId)!.id, layers = site.grid.levels;
  for (let layer = 0; layer < layers; layer++) {
    const boundary = (layer + 1) / layers;
    for (const p of [boundary, boundary - 2e-9 / layers, ...(boundary < 1 ? [nextFloat(boundary, 1)] : [])]) {
      const s = progressAt(base, id, p), r = migrate(s).save;
      assert.equal(r.terrain[site.id].columns[id].completedLayers, tileDepth(p, layers).level);
      assert.equal(terrainRewardCleared(r, site.id, id, layer), layerCleared(s.dig, id, layer, layers));
    }
    for (const p of [nextFloat(boundary, -1), boundary - 0.75e-9 / layers]) {
      const s = progressAt(base, id, p), before = structuredClone(s), r = migrateSchema26Terrain(s);
      assert.equal(r.kind, 'blocked'); assert.equal('save' in r, false); assert.deepEqual(s, before);
      if (r.kind === 'blocked') assert.ok(r.issues.some(i => i.code === 'legacy-boundary-conflict' && i.path === `dig.${id}`));
      assert.equal(layerCleared(s.dig, id, layer, layers), true);
      assert.ok(p < boundary, 'strict coverage is still buried despite the legacy cleared reward');
    }
  }
});

test('schema 27: immediately below a half-hit threshold preserves raw damage and reports legacy quantization', () => {
  const p = nextFloat(0.25, -1), site = ROOM1_SITES[1], id = site.cells.find(c => !c.discoveryId)!.id;
  const r = migrate(progressAt(secondSite(), id, p));
  assert.equal(tileDepth(p, 2).hits, 1); assert.ok(r.save.terrain[site.id].columns[id].damage < 1);
  assert.equal(legacyProgressFromColumn(r.save.terrain[site.id].columns[id], 2), p);
  assert.ok(r.notices.some(n => n.code === 'off-grid-progress-preserved'));
});

test('schema 27: fossil exposure uses covering completed layers, including the sloping Eryops spine and Walchia', () => {
  for (const site of ROOM1_TERRAIN_V1) for (const find of site.finds) {
    const liveSite = ROOM1_SITES.find(s => s.id === site.siteId)!;
    let s = site.siteId === 'courtyard-dig' ? createRoom1Game(42) : secondSite();
    for (const c of find.coverage) s = progressAt(s, c.columnId, c.completedLayers / site.terrain.layers.length);
    const exposed = migrate(s).save;
    assert.equal(terrainFindExposed(exposed, find.discoveryId), true);
    assert.equal(terrainFindExposed(exposed, find.discoveryId), findIsExposed(s.dig, liveSite, find.discoveryId));
    const c = find.coverage[0], threshold = c.completedLayers / site.terrain.layers.length;
    // Rebuild without rewinding previously claimed rewards.
    let buried = site.siteId === 'courtyard-dig' ? createRoom1Game(42) : secondSite();
    for (const cover of find.coverage) buried = progressAt(buried, cover.columnId,
      cover === c ? threshold - 1e-6 : cover.completedLayers / site.terrain.layers.length);
    const r = migrate(buried).save;
    assert.equal(terrainFindExposed(r, find.discoveryId), false);
    assert.equal(terrainFindExposed(r, find.discoveryId), findIsExposed(buried.dig, liveSite, find.discoveryId));
  }
});

test('schema 27: closed sites, all four displays, collected fossils and current admission survive migration', () => {
  const s = fullRoom(), r = migrate(s).save;
  assert.deepEqual(r.closedSites, ['courtyard-dig', 'eryops-dig']); assert.deepEqual(r.collected, s.collected);
  assert.deepEqual(r.placed, s.placed); assert.deepEqual(r.visitors, s.visitors); assert.deepEqual(r.economy, s.economy);
  assert.deepEqual(terrainRoom1Progress(r)!.displayedExhibitIds, mvpDisplays(s));
  assert.equal(terrainRoom1Progress(r)!.room1Complete, true); assert.equal(terrainRoom1Progress(r)!.ticketPrice, 12);
});

test('schema 27: cleaning masks, stored finds, in-flight custody and upgrades are retained without settling delivery', () => {
  const s = historical26('managed21'), r = migrate(s).save;
  assert.ok(Object.keys(s.cleaning).length); assert.equal(s.custody['eryops-spine-find'].location, 'delivery');
  for (const key of ['cleaning', 'custody', 'collected', 'upgrades', 'visitors', 'pendingTicketRevenue'] as const) assert.deepEqual(r[key], s[key]);
  assert.equal(r.upgrades.owned.length, 3);
  assert.equal(r.custody['eryops-spine-find'].location, 'delivery');
});

function helperFixture() {
  let s = settleDeliveries(historical26('managed21'));
  const cell = ROOM1_SITES[1].cells.find(c => helperLayer(s, 'eryops-dig', c.id))!;
  s = progressAt(s, cell.id, 0.13);
  s = startHelperTask(s, cell.id); assert.ok(s.helpers.owned[0].task);
  s.helpers.owned[0].task!.work = s.helpers.owned[0].task!.required / 3;
  s.helpers.owned[0].phase = 'digging';
  assert.ok(parseRoom1Game(JSON.stringify(s), 42)); return s;
}

test('schema 27: helper task targets translate, pause on restore, and private work never becomes terrain damage', () => {
  const s = helperFixture(), old = structuredClone(s), r = migrate(s).save;
  const before = s.helpers.owned[0].task!, helper = r.helpers.owned[0], task = helper.task!;
  assert.equal(helper.phase, 'paused'); assert.equal(helper.siteId, 'eryops-dig'); assert.equal(helper.paid, 60);
  assert.deepEqual(task.target, { siteId: before.siteId, contractRevision: 1, columnId: before.cellId, layer: before.layer });
  assert.equal(task.work, before.work); assert.equal(task.required, before.required); assert.equal(task.id, before.id);
  assert.equal(legacyProgressFromColumn(task.start, 2), before.start);
  assert.deepEqual(r.terrain['eryops-dig'].columns[before.cellId], task.start);
  assert.equal(r.terrain['eryops-dig'].columns[before.cellId].damage, 0.52);
  assert.deepEqual(s, old); assert.deepEqual(r.economy, s.economy);
  assert.deepEqual(parseTerrainGame(JSON.stringify(r)), r);
});

test('schema 27: invalid legacy helper work produces a recovery diagnostic instead of silently dropping its task', () => {
  const s = helperFixture(); s.helpers.owned[0].task!.work = s.helpers.owned[0].task!.required;
  const original = structuredClone(s), r = migrateSchema26Terrain(s);
  assert.equal(r.kind, 'blocked'); assert.equal('save' in r, false); assert.deepEqual(s, original);
  if (r.kind === 'blocked') {
    assert.ok(r.issues.every(i => i.code === 'source-recovery-required'));
    assert.ok(r.issues.some(i => i.path === '$.helpers.owned.0.task' && i.message.includes('to null')));
  }
});

test('schema 27: invalid native helper targets/private work are rejected rather than recovered away', () => {
  const good = migrate(helperFixture()).save;
  const changes = [
    (s: TerrainGameSave) => { s.helpers.owned[0].task!.target = { ...s.helpers.owned[0].task!.target, columnId: 'unknown' }; },
    (s: TerrainGameSave) => { s.helpers.owned[0].task!.target = { ...s.helpers.owned[0].task!.target, contractRevision: 2 }; },
    (s: TerrainGameSave) => { s.helpers.owned[0].task!.start = { completedLayers: 0, damage: 0 }; },
    (s: TerrainGameSave) => { s.helpers.owned[0].task!.work = Infinity; },
    (s: TerrainGameSave) => { s.helpers.owned[0].task!.work = s.helpers.owned[0].task!.required; },
    (s: TerrainGameSave) => { s.helpers.owned[0].task!.required += 1; },
    (s: TerrainGameSave) => { s.helpers.owned[0].siteId = null; },
    (s: TerrainGameSave) => { s.helpers.owned[0].paid = 0; },
    (s: TerrainGameSave) => { s.custody['eryops-spine-find'] = { siteId: 'eryops-dig', location: 'delivery', helperId: 'helper-1' }; },
  ];
  for (const change of changes) { const s = structuredClone(good); change(s); assert.equal(validateTerrainGame(s).valid, false); }
});

test('schema 27: partial damage near completion cannot mint a reward or expose a fossil', () => {
  const s = structuredClone(createTerrainGame(42)), site = ROOM1_TERRAIN_V1[0], units = room1SoilUnits(site);
  const unit = units.find(u => s.economy.sites[site.siteId].outcomes[u.id] === 1)!;
  s.terrain[site.siteId] = { ...s.terrain[site.siteId], columns: { [unit.columnId]: { completedLayers: 0, damage: nextFloat(2, -1) } } };
  assert.ok(parseTerrainGame(JSON.stringify(s)), 'native validation does not apply legacy reward epsilon to damage');
  assert.equal(terrainRewardCleared(s, site.siteId, unit.columnId, 0), false);
  s.economy.sites[site.siteId].claimed.push(unit.id); s.economy.coins++;
  assert.equal(validateTerrainGame(s).valid, false, 'even a balanced wallet cannot claim an incomplete block');
});

test('schema 27: malformed envelopes/contracts/columns/rewards/receipts/progression are rejected', () => {
  const fresh = createTerrainGame(42), id = ROOM1_TERRAIN_V1[0].terrain.columnIds[0];
  const cases: [string, (s: any) => void][] = [
    ['schema', s => { s.version = 28; }], ['duplicate dig', s => { s.dig = {}; }],
    ['unknown root', s => { s.future = true; }], ['unknown gameplay', s => { s.gameplayContract.revision = 2; }],
    ['missing terrain', s => { delete s.terrain['courtyard-dig']; }],
    ['unknown site', s => { s.terrain.future = s.terrain['courtyard-dig']; }],
    ['terrain revision', s => { s.terrain['courtyard-dig'].contractRevision = 2; }],
    ['content revision', s => { s.terrain['courtyard-dig'].contentRevision = 2; }],
    ['writable layer count', s => { s.terrain['courtyard-dig'].layers = 32; }],
    ['unknown column', s => { s.terrain['courtyard-dig'].columns.unknown = { completedLayers: 0, damage: 0 }; }],
    ...[-1, 0.5, 2, Infinity].map(n => [`completed ${n}`, (s: any) => { s.terrain['courtyard-dig'].columns[id] = { completedLayers: n, damage: 0 }; }] as [string, (s: any) => void]),
    ...[-1, 2, NaN, Infinity].map(n => [`damage ${n}`, (s: any) => { s.terrain['courtyard-dig'].columns[id] = { completedLayers: 0, damage: n }; }] as [string, (s: any) => void]),
    ['cleared with damage', s => { s.terrain['courtyard-dig'].columns[id] = { completedLayers: 1, damage: 1 }; }],
    ['manifest depth', s => { s.economy.sites['courtyard-dig'].levels = 32; }],
    ['reward revision', s => { s.economy.sites['courtyard-dig'].layout = 2; }],
    ['unknown reward', s => { s.economy.sites['courtyard-dig'].outcomes['fake/v1/soil/0'] = 1; }],
    ['rerolled outcome', s => { const k = Object.keys(s.economy.sites['courtyard-dig'].outcomes)[0]; s.economy.sites['courtyard-dig'].outcomes[k] ^= 1; }],
    ['wallet', s => { s.economy.coins++; }], ['pending cash', s => { s.pendingTicketRevenue = 1; }],
    ['unearned fossil', s => { s.collected.push('walchia-slab'); }], ['unexposed mask', s => { s.cleaning['walchia-slab'] = [1]; }],
    ['unearned custody', s => { s.custody['walchia-slab'] = { location: 'storage', siteId: 'eryops-dig' }; }],
    ['upgrade receipt', s => { s.upgrades.owned.push({ id: 'boots', paid: 0 }); }],
    ['free room', s => { s.rooms.owned.push({ id: 'permian-room-2', source: 'purchase', paid: 0 }); }],
    ['unearned closure', s => { s.closedSites.push('courtyard-dig'); }],
    ['location recovery', s => { s.world.location = { kind: 'unknown' }; }],
  ];
  for (const [name, change] of cases) { const bad = structuredClone(fresh); change(bad); assert.equal(validateTerrainGame(bad).valid, false, name); }
  for (const value of [null, [], {}, { version: 27 }]) assert.equal(validateTerrainGame(value).valid, false);
  assert.equal(parseTerrainGame('{'), null);
});

test('schema 27: malformed collected/custody/upgrade evidence cannot be hidden by a valid museum projection', () => {
  const good = migrate(historical26('managed21')).save;
  for (const change of [
    (s: TerrainGameSave) => { s.custody['eryops-skull-find'].siteId = 'courtyard-dig'; },
    (s: TerrainGameSave) => { s.cleaning['eryops-skull-find'] = [0, 0]; },
    (s: TerrainGameSave) => { s.upgrades.owned[0].paid++; },
    (s: TerrainGameSave) => { s.visitors.sales.counts['999'] = 1; },
    (s: TerrainGameSave) => { s.museum.owned[0].paid++; },
  ]) { const s = structuredClone(good); change(s); assert.equal(validateTerrainGame(s).valid, false); }
});

test('schema 27: parsing is nonmutating and double migration is explicitly rejected; older readers remain isolated', () => {
  const s = createTerrainGame(42), snapshot = structuredClone(s);
  assert.ok(validateTerrainGame(s).valid); assert.deepEqual(s, snapshot);
  const r = migrateSchema26Terrain(s as unknown as Room1GameSave);
  assert.equal(r.kind, 'invalid'); if (r.kind === 'invalid') assert.equal(r.issues[0].code, 'source-version');
  assert.equal(parseRoom1Game(JSON.stringify(s), 42), null); assert.equal(parseMvpSave(JSON.stringify(s), 42), null);
  assert.equal(parseSave(JSON.stringify(s)), null); assert.equal(parseTerrainGame(JSON.stringify(createRoom1Game(42))), null);
});

test('schema 27: explicit gameplay reference resolves all Room 1 content independently of save version', () => {
  const s = createTerrainGame(42), contract = resolveTerrainGameplay(s.gameplayContract)!;
  assert.deepEqual(contract.exhibits.map(e => e.id), ['dimetrodon', 'trilobite', 'eryops', 'walchia']);
  assert.equal(contract.parts.length, 14); assert.ok(contract.parts.some(p => p.discoveryId === 'walchia-slab'));
  assert.deepEqual(contract.sites.map(site => site.terrain.layers.length), [1, 2]);
  assert.ok(contract.sites[1].finds.some(f => f.discoveryId === 'walchia-slab'));
  assert.deepEqual(contract.standPrices, { 'stand-dimetrodon': 12, 'stand-trilobite': 8, 'stand-eryops': 16, 'stand-walchia': 10, 'west-wing': 18 });
  assert.equal(contract.sitePrices['eryops-dig'], 20);
  assert.equal(resolveTerrainGameplay({ id: 'room1', revision: 2 }), null);
  assert.equal(resolveTerrainGameplay({ version: 27 }), null);
  assert.equal(resolveTerrainGameplay({ id: 'unknown', revision: 1 }), null);
  // Existing historical selectors remain untouched; schema 27 must NOT be cast
  // into their version switches. These assertions document the integration trap.
  assert.equal(exhibitsFor({ version: 25 }).length, 3); assert.equal(exhibitsFor({ version: 26 }).length, 4);
  assert.equal(partsFor({ version: 26 }).length, 14); assert.equal(discoveriesFor({ version: 26 }).length, 14);
  assert.ok(sitesFor({ version: 26 })[1].requiredDiscoveryIds.includes('walchia-slab'));
});

test('schema 27: Room 1 stand sequence, prices, completion and ownership match validated schema 26', () => {
  for (const old of [createRoom1Game(42), migrateRoom1Game(room1BeforeSite2()), threeRoom1Displays(), fullRoom()]) {
    const s = migrate(old).save, progress = terrainRoom1Progress(s)!;
    assert.deepEqual(progress.displayedExhibitIds, mvpDisplays(old)); assert.equal(progress.ticketPrice, mvpTicketPrice(old));
    assert.equal(progress.room1Complete, room1Complete(old)); assert.equal(progress.nextStandId, nextMvpStand(old) ?? null);
    assert.deepEqual(progress.ownedRoomIds, ['permian-room-1']); assert.deepEqual(s.rooms, old.rooms);
  }
  const three = terrainRoom1Progress(migrate(threeRoom1Displays()).save)!;
  assert.equal(three.room1Complete, false); assert.equal(three.nextStandId, 'stand-walchia'); assert.equal(three.ticketPrice, 10);
});

test('schema 27: migration and validation stay bound to historical geometry if future live depths change', () => {
  const old = helperFixture(), originalGrids = ROOM1_SITES.map(s => s.grid);
  try {
    for (const site of ROOM1_SITES) site.grid = { ...site.grid, levels: 32, floorY: -22.4 };
    const s = migrate(old).save;
    assert.equal(resolveSavedTerrain(s, 'eryops-dig')!.contract.layers.length, 2);
    assert.equal(s.economy.sites['eryops-dig'].levels, 2);
    assert.ok(validateTerrainGame(s).valid);
  } finally { ROOM1_SITES.forEach((s, i) => { s.grid = originalGrids[i]; }); }
});
