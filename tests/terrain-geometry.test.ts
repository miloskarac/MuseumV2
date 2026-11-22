import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTerrainGeometry, TERRAIN_SUPPORT_V1 } from '../src/game/terrain-geometry.ts';
import type { TerrainLayout } from '../src/game/terrain-geometry.ts';
import { createTerrainMovement, resolvePlayerTerrainMovement, settleTerrainPlayerY } from '../src/game/terrain-movement.ts';
import { createTerrainContract, createSiteTerrain, activeTerrainLayer, applyTerrainDamage } from '../src/game/terrain.ts';
import type { ColumnTerrainState, SiteTerrainState } from '../src/game/terrain.ts';
import { ROOM1_PLAY_V1 } from '../src/persistence/contracts/room1-play-v1.ts';
import { ROOM1_TERRAIN_V1 } from '../src/persistence/contracts/room1-terrain-v1.ts';
import { freshJourney, groundHeight, tileSurface } from '../src/game/journey.ts';
import { movePlayer, isWalkable, WALK_SPEED, PLAYER_RADIUS } from '../src/game/navigation.ts';
import { createRoom1Game, migrateRoom1Game } from '../src/game/room1-economy.ts';
import { travelTo } from '../src/game/world-map.ts';
import { advanceMuseum, museumJourney } from '../src/game/purchases.ts';
import { migrateSchema26Terrain } from '../src/persistence/terrain-migration.ts';
import { parseRoom1Game } from '../src/persistence/room1-game-save.ts';
import { room1BeforeSite2 } from './helpers/walchia-fixture.ts';
import { resolveRoom1TerrainGeometry } from '../src/game/terrain-room1-adapter.ts';
import { selectPlayerDigTarget, playerTerrainGeometry, applyPlayerDigContact } from '../src/game/terrain-player-digging.ts';

const site = ROOM1_PLAY_V1.sites[1], cell = (row: number, column: number) => site.cells.find(c => c.row === row && c.column === column)!;
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, `${a} != ${b}`);
function fixture(layers = 4, values: (row: number, column: number) => ColumnTerrainState = () => ({ completedLayers: 0, damage: 0 })) {
  const contract = createTerrainContract({ siteId: site.id, revision: 1, columnIds: site.cells.map(c => c.id), layerHeight: 0.7,
    baseDurability: 2, materials: { 'legacy-soil': { coefficient: 1 } }, layerMaterials: Array(layers).fill('legacy-soil') })!;
  const terrain = createSiteTerrain(contract, Object.fromEntries(site.cells.map(c => [c.id, values(c.row, c.column)])))!;
  const geometry = createTerrainGeometry(terrain, site, 'room1-two-hit-v1'); assert.ok(geometry);
  return { terrain, geometry, movement: createTerrainMovement(geometry)! };
}

test('geometry: untouched, one/multiple removed layers, full depth and exact layer bounds', () => {
  const { geometry: g } = fixture(4, (_, c) => ({ completedLayers: Math.min(c, 4), damage: 0 }));
  for (let c = 0; c < 5; c++) {
    close(g.column(cell(2, c).id)!.physicalY, -c * 0.7);
    close(g.surfaceHeight(cell(2, c).id)!, -c * 0.7);
    assert.equal(g.column(cell(2, c).id)!.cleared, c === 4);
  }
  assert.deepEqual(g.layer(0), { topY: 0, bottomY: -0.7, centerY: -0.35, height: 0.7 });
  close(g.layer(3)!.topY, -2.1); close(g.layer(3)!.bottomY, -2.8);
  for (const invalid of [-1, 4, 0.5, NaN]) assert.equal(g.layer(invalid), null);
  assert.equal(g.column('unknown'), null); assert.equal(g.surfaceHeight('unknown'), null);
});

test('geometry: two-hit dent is cosmetic, quantized and never a completed layer', () => {
  for (const damage of [0, 0.2, 1 - 2e-9, 1, 1.9, 2 - 1e-10]) {
    const { geometry: g, terrain } = fixture(4, () => ({ completedLayers: 1, damage }));
    const c = g.column(cell(2, 2).id)!;
    close(c.physicalY, -0.7); close(c.surfaceY, damage < 1 - 1e-9 ? -0.7 : -0.77);
    assert.equal(c.completedLayers, 1); assert.equal(activeTerrainLayer(terrain), 1);
    assert.equal(createTerrainGeometry(terrain, site, 'flat')!.surfaceHeight(cell(2, 2).id), -0.7);
  }
});

test('geometry: neighbors report signed physical and appearance differences without diagonal neighbors', () => {
  const { geometry: g } = fixture(4, (_, c) => ({ completedLayers: Math.min(c, 3), damage: c === 1 ? 1 : 0 }));
  const neighbors = g.neighbors(cell(2, 2).id)!;
  assert.equal(neighbors.length, 4);
  close(neighbors.find(n => n.columnId === cell(2, 1).id)!.surfaceDelta, 0.63);
  close(neighbors.find(n => n.columnId === cell(2, 1).id)!.physicalDelta, 0.7);
  assert.equal(g.neighbors(cell(0, 0).id)!.length, 2); assert.equal(g.neighbors('missing'), null);
});

test('geometry: highest overlapping surface supports feet and crossing an edge permits descent', () => {
  const { geometry: g } = fixture(4, (_, c) => ({ completedLayers: c < 3 ? 1 : 2, damage: 0 }));
  const a = cell(2, 2), b = cell(2, 3), boundary = { x: (a.x + b.x) / 2, z: a.z };
  const support = g.support(boundary)!;
  assert.deepEqual(support.columnIds, [a.id, b.id]); close(support.height, -0.7);
  close(g.groundHeight({ x: boundary.x + PLAYER_RADIUS - 1e-8, z: a.z })!, -0.7);
  close(g.groundHeight({ x: boundary.x + PLAYER_RADIUS + 1e-8, z: a.z })!, -1.4);
  assert.equal(TERRAIN_SUPPORT_V1.radius, PLAYER_RADIUS);
});

test('movement: walking across steps matches schema-26 positions, support and downward settling', () => {
  const { geometry: g, movement: m } = fixture(4, (_, c) => ({ completedLayers: Math.min(c, 3), damage: 0 }));
  const legacySite = { ...site, grid: { ...site.grid, levels: 4, floorY: -2.8 } };
  const legacy = { ...freshJourney(), activeSiteId: site.id, dig: Object.fromEntries(site.cells.map(c => [c.id, Math.min(c.column, 3) / 4])) };
  let pose = { x: cell(3, 0).x, z: cell(3, 0).z, y: 0.04 }, lowest = 0;
  for (let i = 0; i < 80; i++) {
    const direction = { x: 1, z: 0 }, expected = movePlayer({ x: pose.x, z: pose.z }, direction, 0.02, 'excavation');
    const supportY = groundHeight(legacy, expected, legacySite), next = m.step(pose, direction, 0.02)!;
    assert.ok(next); assert.equal(next.position.x, expected.x); assert.equal(next.position.z, expected.z);
    close(next.supportY, supportY); close(next.position.y, Math.max(supportY + 0.04, pose.y - 0.02 * 3.5));
    close(g.groundHeight(next.position)!, next.supportY); lowest = Math.min(lowest, next.position.y); pose = next.position;
  }
  assert.ok(lowest < -2); assert.equal(activeTerrainLayer(g.terrain), 0);
});

test('movement: lower support never grants permission to excavate a locked deeper block', () => {
  const { geometry: g, movement: m, terrain } = fixture(4, (_, c) => ({ completedLayers: c === 7 ? 0 : 2, damage: 0 }));
  const p = cell(3, 2), next = m.step({ x: p.x, z: p.z, y: -1.36 }, { x: 1, z: 0 }, 0.05)!;
  assert.ok(next.moving); close(next.supportY, -1.4); assert.equal(g.depth.activeLayerTopY, 0);
  const result = applyTerrainDamage(terrain, { target: { siteId: site.id, contractRevision: 1, columnId: p.id, layer: 2 },
    expected: { completedLayers: 2, damage: 0 }, damage: 1 });
  assert.equal(result.state, terrain); assert.equal(result.acceptedDamage, 0);
});

test('geometry: rim and ladder retain existing center-boundary and ramp semantics', () => {
  const { geometry: g } = fixture(4, () => ({ completedLayers: 4, damage: 0 }));
  for (const p of [{ x: g.pitBounds.minX, z: 0 }, { x: g.pitBounds.maxX, z: 0 },
    { x: site.grid.x, z: g.pitBounds.minZ }, { x: site.grid.x, z: g.pitBounds.maxZ }, site.interaction]) {
    assert.equal(g.support(p)!.rim, true); assert.equal(g.groundHeight(p), 0);
  }
  close(g.support({ x: g.ladderX, z: g.pitBounds.maxZ - 0.375 })!.ladderY!, -1.4);
  close(g.groundHeight({ x: g.ladderX, z: g.pitBounds.maxZ - 0.75 })!, -2.8);
  assert.equal(g.support({ x: g.ladderX + 0.601, z: g.pitBounds.maxZ - 0.375 })!.ladderY, null);
});

test('movement: enter by ladder, descend to pit floor, and leave across the rim', () => {
  const { geometry: g, movement: m } = fixture(4, () => ({ completedLayers: 4, damage: 0 }));
  let pose = { ...site.interaction, y: 0.04 }, minY = 0;
  for (let i = 0; i < 75; i++) {
    const next = m.step(pose, { x: 0, z: -1 }, 0.01)!; assert.ok(next); pose = next.position; minY = Math.min(minY, pose.y);
  }
  assert.ok(minY > g.depth.floorY + 0.04, 'existing downward settling continues after entering the pit');
  for (let i = 0; i < 25; i++) { pose = m.step(pose, { x: 0, z: 0 }, 0.01)!.position; minY = Math.min(minY, pose.y); }
  close(minY, g.depth.floorY + 0.04);
  for (let i = 0; i < 75; i++) { const next = m.step(pose, { x: 0, z: 1 }, 0.01)!; assert.ok(next); pose = next.position; }
  close(pose.y, 0.04); close(pose.z, site.interaction.z);
});

test('movement: pit wall collisions, diagonal sliding, bounds and long-frame clamp match navigation', () => {
  const { movement: m } = fixture();
  for (const direction of [{ x: -1, z: 0 }, { x: 0, z: -1 }, { x: Math.SQRT1_2, z: -Math.SQRT1_2 }]) {
    let pose = { x: cell(2, 2).x, z: cell(2, 2).z, y: 0.04 };
    for (let i = 0; i < 100; i++) {
      const expected = movePlayer({ x: pose.x, z: pose.z }, direction, 999, 'excavation'), result = m.step(pose, direction, 999)!;
      assert.deepEqual({ x: result.position.x, z: result.position.z }, expected); assert.equal(m.walkable(expected), isWalkable(expected, 'excavation'));
      pose = result.position;
    }
  }
});

test('movement: settling rises immediately, descends at 3.5, snaps at zero dt and rejects invalid input', () => {
  assert.equal(settleTerrainPlayerY(0, -1, 0.01), 0.04);
  close(settleTerrainPlayerY(-1.4, 0.04, 0.1)!, -0.31);
  close(settleTerrainPlayerY(-1.4, 100, 0)!, -1.36);
  for (const args of [[NaN, 0, 1], [0, Infinity, 1], [0, 0, -1], [0, 0, NaN]]) assert.equal(settleTerrainPlayerY(...args as [number, number, number]), null);
  const { movement: m, geometry } = fixture(), p = { x: cell(2, 2).x, z: cell(2, 2).z, y: 0.04 };
  for (const dt of [-1, Infinity, NaN]) assert.equal(m.step(p, { x: 0, z: 0 }, dt), null);
  assert.equal(m.step(p, { x: 2, z: 0 }, 0.01), null);
  assert.equal(m.step({ ...p, x: NaN }, { x: 0, z: 0 }, 0.01), null);
  assert.equal(m.step({ ...p, y: Infinity }, { x: 0, z: 0 }, 0.01), null);
  assert.equal(m.step({ ...p, x: 1000 }, { x: 0, z: 0 }, 0.01), null);
  assert.equal(m.walkable({ x: NaN, z: 0 }), false);
  for (const rate of [0, -1, 2, Infinity, NaN]) assert.equal(createTerrainMovement(geometry, rate), null);
});

test('geometry: resolved contracts support 9, 16 and 32 layers without consulting legacy depth fields', () => {
  for (const layers of [9, 16, 32]) {
    const { geometry: g, movement: m } = fixture(layers, () => ({ completedLayers: layers - 1, damage: 1 }));
    assert.equal(g.depth.layerCount, layers); close(g.depth.totalDepth, layers * 0.7);
    close(g.depth.floorY, -layers * 0.7); close(g.depth.activeLayerTopY!, -(layers - 1) * 0.7);
    close(g.layer(layers - 1)!.bottomY, g.depth.floorY);
    close(g.groundHeight(cell(3, 3))!, -(layers - 0.9) * 0.7);
    const result = m.step({ x: cell(3, 3).x, z: cell(3, 3).z, y: 0 }, { x: 0, z: 0 }, 0)!;
    close(result.position.y, result.supportY + 0.04);
    const cleared = fixture(layers, () => ({ completedLayers: layers, damage: 0 })).geometry;
    close(cleared.surfaceHeight(cell(3, 3).id)!, g.depth.floorY);
    assert.equal(cleared.depth.activeLayer, null); assert.equal(cleared.depth.activeLayerTopY, null);
  }
});

test('geometry: support and visual dent match historical Room 1 columns and representative positions', () => {
  for (const s of ROOM1_PLAY_V1.sites) {
    const contract = ROOM1_TERRAIN_V1.find(t => t.siteId === s.id)!.terrain;
    const dig = Object.fromEntries(s.cells.map((c, i) => [c.id, [0, 0.5 / s.grid.levels, 1 / s.grid.levels, 1][i % 4]]));
    const columns = Object.fromEntries(s.cells.map(c => { const n = dig[c.id] * s.grid.levels; return [c.id, { completedLayers: Math.floor(n), damage: 2 * (n % 1) }]; }));
    const g = createTerrainGeometry(createSiteTerrain(contract, columns)!, s, 'room1-two-hit-v1')!;
    const legacy = { ...freshJourney(), dig };
    for (const c of s.cells) {
      assert.equal(g.surfaceHeight(c.id), tileSurface(dig[c.id], s));
      for (const dx of [0, -0.3, 0.3, s.grid.tileSize / 2]) {
        const p = { x: c.x + dx, z: c.z }; assert.equal(g.groundHeight(p), groundHeight(legacy, p, s));
      }
    }
  }
});

test('geometry: vertical digging reach uses the shared support and preserves inclusive boundaries', () => {
  const { geometry: g } = fixture(4, (_, c) => ({ completedLayers: c === 2 ? 2 : 0, damage: 0 }));
  const low = cell(2, 2), upper = cell(2, 3), limit = 0.7 * 1.1 + 1e-6;
  assert.equal(g.withinReach(upper.id, low), false);
  assert.equal(g.withinReach(upper.id, upper, limit), true);
  assert.equal(g.withinReach(upper.id, upper, -limit), true);
  assert.equal(g.withinReach(upper.id, upper, limit + 1e-12), false);
  assert.equal(g.withinReach(upper.id, upper, NaN), false);
  assert.equal(g.withinReach('missing', low), false);
});

test('geometry: malformed state, identity, grid, cells, appearance and unsupported material combinations fail closed', () => {
  const { terrain } = fixture();
  for (const value of [null, {}, { ...terrain, columns: undefined }, { ...terrain, contract: { ...terrain.contract, layerHeight: NaN } },
    { ...terrain, columns: { [cell(2, 2).id]: { completedLayers: 10, damage: 0 } } }])
    assert.equal(createTerrainGeometry(value as SiteTerrainState, site, 'room1-two-hit-v1'), null);
  const invalid = [null, { ...site, id: 'other' }, { ...site, grid: { ...site.grid, tileSize: 0 } },
    { ...site, grid: { ...site.grid, rows: 2.5 } }, { ...site, grid: { ...site.grid, tileSize: Infinity } },
    { ...site, interaction: { x: 1000, z: 0 } }, { ...site, cells: site.cells.slice(1) },
    { ...site, cells: [site.cells[0], ...site.cells.slice(0, -1)] },
    { ...site, cells: site.cells.map((c, i) => i === 0 ? { ...c, x: c.x + 0.1 } : c) },
    { ...site, cells: site.cells.map((c, i) => i === 0 ? { ...c, row: 8 } : c) }];
  for (const layout of invalid) assert.equal(createTerrainGeometry(terrain, layout as TerrainLayout, 'room1-two-hit-v1'), null);
  assert.equal(createTerrainGeometry(terrain, site, 'unknown' as 'flat'), null);
  const future = { ...terrain, contract: { ...terrain.contract, layers: terrain.contract.layers.map(l => ({ ...l, durability: 3 })) } };
  assert.equal(createTerrainGeometry(future, site, 'room1-two-hit-v1'), null); assert.ok(createTerrainGeometry(future, site, 'flat'));
  const extreme = { ...terrain, contract: { ...terrain.contract, layerHeight: 4e307 } };
  assert.equal(createTerrainGeometry(extreme, site, 'room1-two-hit-v1'), null);
});

test('geometry: query snapshots are isolated from later input mutation and invalid positions return no support', () => {
  const { terrain } = fixture(), mutable = structuredClone(terrain), layout = structuredClone(site);
  const g = createTerrainGeometry(mutable, layout, 'room1-two-hit-v1')!;
  mutable.columns[cell(2, 2).id].completedLayers = 4; layout.cells[18].x = 100;
  close(g.groundHeight(cell(2, 2))!, 0);
  assert.equal(g.groundHeight({ x: NaN, z: 0 }), null); assert.equal(g.support({ x: 0, z: Infinity }), null);
});

function migrated(second = false, lower = false) {
  let old = second ? migrateRoom1Game(room1BeforeSite2()) : createRoom1Game(42);
  const s = ROOM1_PLAY_V1.sites[second ? 1 : 0];
  old = travelTo(travelTo(old, { kind: 'site-camp', siteId: s.id }), { kind: 'site-pit', siteId: s.id });
  if (lower) old = advanceMuseum(old, { ...museumJourney(old), dig: { ...old.dig,
    ...Object.fromEntries(s.cells.map(c => [c.id, c.column === 7 ? 0 : 0.5])) } }) as typeof old;
  const r = migrateSchema26Terrain(old); assert.equal(r.kind, 'migrated'); if (r.kind !== 'migrated') throw Error(JSON.stringify(r));
  return { old, save: r.save, site: s };
}

test('schema 27: Room 1 movement and digging share support, with walking below the global excavation layer', () => {
  for (const second of [false, true]) {
    const { save, old, site: s } = migrated(second, second), before = structuredClone(save);
    const m = resolvePlayerTerrainMovement(save)!, digging = playerTerrainGeometry(save)!, resolved = resolveRoom1TerrainGeometry(save)!;
    assert.ok(m); const p = s.cells[18], pose = { x: p.x, z: p.z, y: 0.04 };
    const next = m.step(pose, { x: 1, z: 0 }, 0.05)!;
    close(next.supportY, digging.groundHeight(next.position)!);
    close(next.supportY, groundHeight(museumJourney(old), next.position, s));
    close(next.supportY, resolved.geometry.groundHeight(next.position)!);
    if (second) {
      close(next.supportY, -0.7); assert.equal(resolved.geometry.depth.activeLayer, 0);
      const input = { position: p, moving: false, direction: { x: 0, z: 0 }, enabled: true };
      assert.equal(selectPlayerDigTarget(save, input, 'session'), null);
      const target = { session: 'session', block: { siteId: s.id, contractRevision: 1, columnId: p.id, layer: 1 }, expected: { completedLayers: 1, damage: 0 } };
      assert.equal(applyPlayerDigContact(save, input, target, 'session').kind, 'rejected');
    }
    assert.deepEqual(save, before);
  }
});

test('schema 27: movement rejects invalid/future contracts and wrong rooms without historical fallback', () => {
  const { save } = migrated();
  for (const value of [null, { ...save, version: 26 }, { ...save, version: 28 }, { ...save, gameplayContract: { id: 'future', revision: 1 } },
    { ...save, room: 'museum' }]) assert.equal(resolvePlayerTerrainMovement(value), null);
  const { save: second } = migrated(true); second.world.owned = [];
  assert.equal(resolvePlayerTerrainMovement(second), null);
});

test('movement: existing boots rate changes only horizontal speed, with the same support and settling', () => {
  const { geometry: g, movement: normal } = fixture(4, () => ({ completedLayers: 2, damage: 0 }));
  const fast = createTerrainMovement(g, 1.2)!, p = { x: cell(3, 3).x, z: cell(3, 3).z, y: 0.04 }, direction = { x: 1, z: 0 };
  const a = normal.step(p, direction, 0.05)!, b = fast.step(p, direction, 0.05)!;
  close(b.position.x - p.x, (a.position.x - p.x) * 1.2); assert.equal(b.position.y, a.position.y);
  const legacy = movePlayer(p, direction, 0.05, 'excavation', undefined, undefined, WALK_SPEED * 1.2);
  assert.equal(b.position.x, legacy.x); assert.equal(b.position.z, legacy.z);
});

test('schema 27: movement resolves owned boots from the saved contract, without changing vertical settling', () => {
  const data = JSON.parse(readFileSync(new URL('./fixtures/save-compatibility.json', import.meta.url), 'utf8'));
  const old = parseRoom1Game(JSON.stringify(data.managed21), 42)!;
  const result = migrateSchema26Terrain(old); assert.equal(result.kind, 'migrated'); if (result.kind !== 'migrated') throw Error();
  const m = resolvePlayerTerrainMovement(result.save)!; assert.ok(m);
  const p = { x: cell(3, 3).x, z: cell(3, 3).z, y: 0.04 }, direction = { x: 1, z: 0 };
  const actual = m.step(p, direction, 0.05)!, expected = movePlayer(p, direction, 0.05, 'excavation', undefined, undefined, WALK_SPEED * 1.2);
  assert.equal(actual.position.x, expected.x); assert.equal(actual.position.z, expected.z);
  close(actual.position.y, Math.max(actual.supportY + 0.04, p.y - 0.05 * 3.5));
});

test('geometry: arbitrary resolved layer height and resistance remain physical under the explicit flat profile', () => {
  const { terrain } = fixture(9, () => ({ completedLayers: 3, damage: 1 }));
  const changed = createSiteTerrain({ ...terrain.contract, layerHeight: 0.4,
    layers: terrain.contract.layers.map(() => ({ materialId: 'synthetic-rock', durability: 5 })) }, terrain.columns)!;
  const g = createTerrainGeometry(changed, site, 'flat')!; assert.ok(g);
  close(g.depth.totalDepth, 3.6); close(g.column(cell(2, 2).id)!.physicalY, -1.2);
  assert.equal(g.column(cell(2, 2).id)!.dentDepth, 0); close(g.groundHeight(cell(2, 2))!, -1.2);
});
