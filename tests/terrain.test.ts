import test from 'node:test';
import assert from 'node:assert/strict';
import { createTerrainContract, createSiteTerrain, validTerrainContract, validColumnTerrainState, validSiteTerrainState,
  resolveTerrainColumn, activeTerrainLayer, exposedTerrainBlock, remainingTerrainDurability,
  terrainLayerRemoved, terrainColumnCleared, terrainLayerGeometry, terrainColumnSurfaceHeight,
  terrainSiteDepth, applyTerrainDamage } from '../src/game/terrain.ts';
import type { ColumnTerrainState, TerrainContractDefinition, SiteTerrainState, TerrainDamageAction } from '../src/game/terrain.ts';
import { TERRAIN_MATERIALS, INITIAL_TERRAIN_LAYER_MATERIALS } from '../src/content/terrain-materials.ts';
import { ROOM1_SITES, HITS_PER_LAYER } from '../src/content/journey.ts';
import { tileDepth } from '../src/game/journey.ts';

// Synthetic legacy material: one unit of damage per contact, two contacts/block.
// No live site, timing, strength, content or save definition is altered.
const definition = (layers = 2): TerrainContractDefinition => ({ siteId: 'test-site', revision: 1,
  columnIds: ['a', 'b'], layerHeight: 0.7, baseDurability: 2,
  materials: { legacy: { coefficient: 1 } }, layerMaterials: Array(layers).fill('legacy') });
function fixture(columns: Record<string, ColumnTerrainState> = {}, layers = 2) {
  const contract = createTerrainContract(definition(layers)); assert.ok(contract);
  const state = createSiteTerrain(contract, columns); assert.ok(state); return state;
}
const action = (state: SiteTerrainState, columnId = 'a', layer = 0, damage = 1): TerrainDamageAction => ({
  target: { siteId: state.contract.siteId, contractRevision: state.contract.revision, columnId, layer }, damage,
});
function unchanged(state: SiteTerrainState, hit: TerrainDamageAction) {
  const result = applyTerrainDamage(state, hit);
  assert.strictEqual(result.state, state); assert.equal(result.acceptedDamage, 0); assert.equal(result.removedBlock, null);
}

test('terrain: known omitted columns are untouched; unknown identities never become new columns', () => {
  const s = fixture();
  assert.deepEqual(s.columns, {}); assert.deepEqual(resolveTerrainColumn(s, 'a'), { completedLayers: 0, damage: 0 });
  assert.equal(resolveTerrainColumn(s, 'missing'), null); assert.equal(remainingTerrainDurability(s, 'missing'), null);
  assert.equal(activeTerrainLayer(s), 0); assert.equal(remainingTerrainDurability(s, 'a'), 2);
  assert.deepEqual(exposedTerrainBlock(s, 'a'), { siteId: 'test-site', contractRevision: 1, columnId: 'a', layer: 0, materialId: 'legacy', durability: 2 });
  assert.equal(exposedTerrainBlock(s, 'missing'), null); assert.equal(terrainColumnCleared(s, 'missing'), false);
});

test('terrain: partial damage is pure, bounded, and leaves unrelated columns shared and unchanged', () => {
  const s = fixture({ b: { completedLayers: 0, damage: 0.5 } }), before = structuredClone(s);
  const r = applyTerrainDamage(s, action(s));
  assert.equal(r.acceptedDamage, 1); assert.equal(r.removedBlock, null);
  assert.deepEqual(r.state.columns.a, { completedLayers: 0, damage: 1 });
  assert.strictEqual(r.state.columns.b, s.columns.b); assert.strictEqual(r.state.contract, s.contract);
  assert.equal(remainingTerrainDurability(r.state, 'a'), 1); assert.deepEqual(s, before);
  assert.ok(validSiteTerrainState(r.state));
});

test('terrain: exact completion returns the removed identity, resets damage and cannot spill down', () => {
  const s = fixture({ a: { completedLayers: 0, damage: 1 } });
  const r = applyTerrainDamage(s, action(s));
  assert.deepEqual(r.removedBlock, action(s).target); assert.equal(r.acceptedDamage, 1);
  assert.deepEqual(r.state.columns.a, { completedLayers: 1, damage: 0 });
  assert.deepEqual(resolveTerrainColumn(r.state, 'b'), { completedLayers: 0, damage: 0 });
  assert.equal(activeTerrainLayer(r.state), 0); assert.equal(terrainLayerRemoved(r.state, 0), false);
  unchanged(r.state, action(s)); // Same removed block cannot be hit twice.
});

test('terrain: extreme excess damage completes only one block in one column and discards the rest', () => {
  const s = fixture({ a: { completedLayers: 0, damage: 0.5 } }, 32);
  const r = applyTerrainDamage(s, action(s, 'a', 0, Number.MAX_VALUE));
  assert.equal(r.acceptedDamage, 1.5); assert.deepEqual(r.state.columns.a, { completedLayers: 1, damage: 0 });
  assert.equal(Object.hasOwn(r.state.columns, 'b'), false);
  assert.equal(exposedTerrainBlock(r.state, 'a')!.layer, 1);
  unchanged(r.state, action(r.state, 'a', 1, 100));
});

test('terrain: last upper block unlocks the next layer for a separate subsequent action only', () => {
  const s = fixture({ a: { completedLayers: 1, damage: 0 }, b: { completedLayers: 0, damage: 1 } });
  unchanged(s, action(s, 'a', 1));
  const r = applyTerrainDamage(s, action(s, 'b', 0, 100));
  assert.equal(r.acceptedDamage, 1); assert.equal(activeTerrainLayer(r.state), 1);
  assert.equal(terrainLayerRemoved(r.state, 0), true); assert.equal(terrainLayerRemoved(r.state, 1), false);
  assert.deepEqual(r.state.columns.b, { completedLayers: 1, damage: 0 });
  const next = applyTerrainDamage(r.state, action(r.state, 'a', 1));
  assert.deepEqual(next.state.columns.a, { completedLayers: 1, damage: 1 });
});

test('terrain: uneven historical columns and locked deeper partial damage remain representable', () => {
  let s = fixture({ a: { completedLayers: 2, damage: 0.75 } }, 4);
  assert.ok(validSiteTerrainState(s)); assert.equal(activeTerrainLayer(s), 0);
  assert.equal(exposedTerrainBlock(s, 'a')!.layer, 2); assert.equal(remainingTerrainDurability(s, 'a'), 1.25);
  unchanged(s, action(s, 'a', 2));
  for (const layer of [0, 1]) s = applyTerrainDamage(s, action(s, 'b', layer, 2)).state;
  assert.equal(activeTerrainLayer(s), 2); assert.equal(s.columns.a.damage, 0.75);
  const r = applyTerrainDamage(s, action(s, 'a', 2, 1.25));
  assert.deepEqual(r.state.columns.a, { completedLayers: 3, damage: 0 });
});

test('terrain: a cleared column never blocks unfinished columns, and an empty pit has no block', () => {
  let s = fixture({ a: { completedLayers: 2, damage: 0 }, b: { completedLayers: 1, damage: 1 } });
  assert.equal(terrainColumnCleared(s, 'a'), true); assert.equal(activeTerrainLayer(s), 1);
  assert.equal(exposedTerrainBlock(s, 'a'), null); assert.equal(remainingTerrainDurability(s, 'a'), 0);
  unchanged(s, action(s, 'a', 1)); unchanged(s, action(s, 'a', 2));
  s = applyTerrainDamage(s, action(s, 'b', 1)).state;
  assert.equal(activeTerrainLayer(s), null); assert.equal(terrainLayerRemoved(s, 1), true);
  assert.equal(terrainColumnCleared(s, 'b'), true); assert.equal(terrainSiteDepth(s).activeLayerTopY, null);
  unchanged(s, action(s, 'b', 1));
});

test('terrain: nonpositive, nonfinite and nonnumeric damage is rejected without mutation', () => {
  const s = fixture();
  for (const damage of [0, -1, NaN, Infinity, -Infinity, '1', null, undefined])
    unchanged(s, { ...action(s), damage } as TerrainDamageAction);
  const partial = fixture({ a: { completedLayers: 0, damage: 1 } });
  unchanged(partial, action(partial, 'a', 0, Number.MIN_VALUE));
});

test('terrain: explicit site, revision, column, layer and target existence are required', () => {
  const s = fixture(), hit = action(s);
  for (const override of [{ siteId: 'other' }, { contractRevision: 2 }, { columnId: 'missing' },
    { columnId: 'toString' }, ...[-1, 0.5, 1, 2, NaN, Infinity].map(layer => ({ layer }))])
    unchanged(s, { ...hit, target: { ...hit.target, ...override } });
  unchanged(s, { ...hit, target: null } as unknown as TerrainDamageAction);
});

test('terrain: stale damage/depth preconditions reject replay; matching values accept a contact', () => {
  const s = fixture(), expected = { completedLayers: 0, damage: 0 };
  const hit = { ...action(s), expected }, r = applyTerrainDamage(s, hit);
  assert.equal(r.acceptedDamage, 1); unchanged(r.state, hit);
  unchanged(s, { ...hit, expected: { completedLayers: 1, damage: 0 } });
  unchanged(s, { ...hit, expected: { completedLayers: 0, damage: NaN } });
  const completion = { ...action(r.state), expected: { completedLayers: 0, damage: 1 } };
  const done = applyTerrainDamage(r.state, completion);
  assert.ok(done.removedBlock); unchanged(done.state, completion);
});

test('terrain: column validator rejects malformed progress but allows every valid completed depth', () => {
  const contract = fixture().contract;
  for (const completedLayers of [-1, 0.5, 3, NaN, Infinity, '0'])
    assert.equal(validColumnTerrainState(contract, { completedLayers, damage: 0 }), false);
  for (const damage of [-1, 2, 3, NaN, Infinity, '1', null])
    assert.equal(validColumnTerrainState(contract, { completedLayers: 0, damage }), false);
  assert.equal(validColumnTerrainState(contract, { completedLayers: 2, damage: 0.1 }), false);
  for (const completedLayers of [0, 1, 2]) assert.ok(validColumnTerrainState(contract, { completedLayers, damage: 0 }));
  for (const value of [null, {}, [], { completedLayers: 0 }]) assert.equal(validColumnTerrainState(contract, value), false);
  assert.equal(createSiteTerrain(contract, { unknown: { completedLayers: 0, damage: 0 } }), null);
  const bad = { contract, columns: { a: { completedLayers: 0, damage: 2 } } };
  assert.equal(validSiteTerrainState(bad), false); unchanged(bad, action(bad));
});

test('terrain: contract validation rejects ambiguous identities, missing layers and invalid geometry', () => {
  const c = fixture().contract;
  for (const override of [{ siteId: '' }, { revision: 0 }, { revision: 1.5 }, { revision: Infinity },
    { columnIds: [] }, { columnIds: ['a', 'a'] }, { columnIds: [''] }, { columnIds: new Array(2) },
    { layers: [] }, { layers: new Array(2) }, ...[0, -1, NaN, Infinity, Number.MAX_VALUE].map(layerHeight => ({ layerHeight }))])
    assert.equal(validTerrainContract({ ...c, ...override }), false);
  for (const durability of [0, -1, NaN, Infinity, '2'])
    assert.equal(validTerrainContract({ ...c, layers: [{ materialId: 'legacy', durability }] }), false);
  assert.equal(validTerrainContract({ ...c, layers: [{ materialId: '', durability: 2 }] }), false);
});

test('terrain: material resolution requires explicit valid base, material and coefficient for every layer', () => {
  for (const baseDurability of [0, -1, NaN, Infinity]) assert.equal(createTerrainContract({ ...definition(), baseDurability }), null);
  for (const coefficient of [0, -1, NaN, Infinity, Number.MAX_VALUE])
    assert.equal(createTerrainContract({ ...definition(), materials: { legacy: { coefficient } } }), null);
  assert.equal(createTerrainContract({ ...definition(), materials: {} }), null);
  assert.equal(createTerrainContract({ ...definition(), layerMaterials: ['legacy', 'missing'] }), null);
  assert.equal(createTerrainContract({ ...definition(), layerMaterials: new Array(9) }), null);
  assert.equal(createTerrainContract({ ...definition(), layerMaterials: ['toString'] }), null);
});

test('terrain: approved first eight materials resolve base times coefficient without a deeper fallback', () => {
  const c = createTerrainContract({ ...definition(), baseDurability: 10, materials: TERRAIN_MATERIALS,
    layerMaterials: INITIAL_TERRAIN_LAYER_MATERIALS }); assert.ok(c);
  assert.deepEqual(c.layers.map(l => l.durability), [10, 10, 13, 13, 17, 17, 22, 22]);
  assert.deepEqual(c.layers.map(l => l.materialId), [...INITIAL_TERRAIN_LAYER_MATERIALS]);
  assert.equal(terrainLayerGeometry(c, 8), null);
  assert.equal(createTerrainContract({ ...definition(), materials: TERRAIN_MATERIALS,
    layerMaterials: [...INITIAL_TERRAIN_LAYER_MATERIALS, 'unconfigured'] }), null);
  assert.ok(Object.isFrozen(TERRAIN_MATERIALS)); assert.ok(Object.isFrozen(TERRAIN_MATERIALS['hard-soil']));
});

for (const layers of [9, 16, 32]) test(`terrain: an explicitly configured ${layers}-layer site excavates monotonically to its exact floor`, () => {
  let s = fixture({}, layers);
  for (let layer = 0; layer < layers; layer++) for (const id of ['a', 'b']) {
    const previous = s, r = applyTerrainDamage(s, action(s, id, layer, 100)); s = r.state;
    assert.equal(r.acceptedDamage, 2); assert.equal(r.removedBlock!.layer, layer);
    assert.equal(s.columns[id].completedLayers, layer + 1); assert.equal(s.columns[id].damage, 0);
    assert.ok(validSiteTerrainState(s));
    for (const columnId of ['a', 'b']) assert.ok(resolveTerrainColumn(s, columnId)!.completedLayers >= resolveTerrainColumn(previous, columnId)!.completedLayers);
  }
  assert.equal(activeTerrainLayer(s), null); assert.equal(terrainColumnSurfaceHeight(s, 'a'), -layers * 0.7);
  assert.equal(terrainSiteDepth(s).layerCount, layers); assert.equal(terrainSiteDepth(s).totalDepth, layers * 0.7);
});

test('terrain: depth beyond eight accepts a separately configured material with no color dependency', () => {
  const c = createTerrainContract({ ...definition(), baseDurability: 10,
    materials: { ...TERRAIN_MATERIALS, 'synthetic-only': { coefficient: 0.5 } },
    layerMaterials: [...INITIAL_TERRAIN_LAYER_MATERIALS, 'synthetic-only'] }); assert.ok(c);
  assert.equal(c.layers[8].durability, 5); assert.equal(c.layers[8].materialId, 'synthetic-only');
  const s = createSiteTerrain(c, { a: { completedLayers: 8, damage: 4 }, b: { completedLayers: 8, damage: 0 } })!;
  const r = applyTerrainDamage(s, action(s, 'a', 8, 2));
  assert.equal(r.acceptedDamage, 1); assert.equal(terrainColumnCleared(r.state, 'a'), true);
});

test('terrain: geometry uses the original top datum, full block heights and actual uneven surfaces', () => {
  const s = fixture({ a: { completedLayers: 2, damage: 0.5 }, b: { completedLayers: 1, damage: 1 } }, 4);
  assert.deepEqual(terrainLayerGeometry(s.contract, 0), { topY: 0, bottomY: -0.7, centerY: -0.35, height: 0.7 });
  assert.equal(terrainLayerGeometry(s.contract, 3)!.bottomY, -2.8);
  for (const layer of [-1, 0.5, 4, NaN]) assert.equal(terrainLayerGeometry(s.contract, layer), null);
  assert.equal(terrainColumnSurfaceHeight(s, 'a'), -1.4); assert.equal(terrainColumnSurfaceHeight(s, 'missing'), null);
  assert.deepEqual(terrainSiteDepth(s), { layerCount: 4, layerHeight: 0.7, totalDepth: 2.8, topY: 0, floorY: -2.8,
    activeLayer: 1, activeLayerTopY: -0.7, shallowestSurfaceY: -0.7, deepestSurfaceY: -1.4 });
  for (const layer of [-1, 0.5, 4, NaN]) assert.equal(terrainLayerRemoved(s, layer), false);
});

test('terrain: construction copies and freezes the contract, columns and nested state', () => {
  const d = { ...definition(), columnIds: ['a', 'b'], materials: { legacy: { coefficient: 1 } }, layerMaterials: ['legacy', 'legacy'] };
  const c = createTerrainContract(d)!;
  d.columnIds[0] = 'changed'; d.materials.legacy.coefficient = 999; d.layerMaterials[0] = 'missing';
  assert.equal(c.columnIds[0], 'a'); assert.equal(c.layers[0].durability, 2);
  const columns = { a: { completedLayers: 0, damage: 1 } }, s = createSiteTerrain(c, columns)!;
  columns.a.damage = 999; assert.equal(s.columns.a.damage, 1);
  for (const value of [c, c.columnIds, c.layers, c.layers[0], s, s.columns, s.columns.a, resolveTerrainColumn(s, 'b')]) assert.ok(Object.isFrozen(value));
  const r = applyTerrainDamage(s, action(s));
  assert.ok(Object.isFrozen(r.state)); assert.ok(Object.isFrozen(r.state.columns)); assert.ok(Object.isFrozen(r.state.columns.a));
});

test('terrain: stable column IDs that match object prototype names still resolve only their own data', () => {
  const c = createTerrainContract({ ...definition(1), columnIds: ['__proto__', 'toString'] })!;
  const s = createSiteTerrain(c)!;
  assert.deepEqual(resolveTerrainColumn(s, 'toString'), { completedLayers: 0, damage: 0 });
  const r = applyTerrainDamage(s, action(s, '__proto__', 0, 2));
  assert.equal(r.state.columns['__proto__'].completedLayers, 1); assert.equal(activeTerrainLayer(r.state), 0);
  assert.ok(validSiteTerrainState(r.state));
});

for (const site of ROOM1_SITES) test(`terrain: ${site.id} legacy fixture preserves every two-hit block representation`, () => {
  const { levels, floorY } = site.grid;
  const c = createTerrainContract({ ...definition(levels), siteId: site.id, columnIds: site.cells.map(cell => cell.id),
    layerHeight: -floorY / levels, baseDurability: HITS_PER_LAYER })!;
  for (let hits = 0; hits <= levels * HITS_PER_LAYER; hits++) {
    const legacy = tileDepth(hits / (levels * HITS_PER_LAYER), levels);
    const column = { completedLayers: legacy.level, damage: legacy.hits };
    assert.ok(validColumnTerrainState(c, column));
    const s = createSiteTerrain(c, Object.fromEntries(c.columnIds.map(id => [id, column])))!;
    assert.equal(terrainColumnCleared(s, c.columnIds[0]), legacy.cleared);
    if (!legacy.cleared) {
      const r = applyTerrainDamage(s, action(s, c.columnIds[0], legacy.level));
      const next = tileDepth((hits + 1) / (levels * HITS_PER_LAYER), levels);
      assert.deepEqual(r.state.columns[c.columnIds[0]], { completedLayers: next.level, damage: next.hits });
    }
  }
});
