import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PLAYER_DIG_V1, selectPlayerDigTarget, applyPlayerDigContact, stepPlayerTerrainDigging, playerTerrainGeometry } from '../src/game/terrain-player-digging.ts';
import type { PlayerDigInput, PlayerTerrainSwing } from '../src/game/terrain-player-digging.ts';
import { createRoom1Game, migrateRoom1Game } from '../src/game/room1-economy.ts';
import type { Room1GameSave } from '../src/game/room1-economy.ts';
import type { TerrainGameSave } from '../src/persistence/terrain-save.ts';
import { validateTerrainGame } from '../src/persistence/terrain-save.ts';
import { migrateSchema26Terrain } from '../src/persistence/terrain-migration.ts';
import { parseRoom1Game } from '../src/persistence/room1-game-save.ts';
import { advanceMuseum, museumJourney } from '../src/game/purchases.ts';
import { travelTo } from '../src/game/world-map.ts';
import { ROOM1_SITES, SHOVEL_SECONDS, SHOVEL_CONTACT } from '../src/content/journey.ts';
import { diggableCells, groundHeight, tileSurface, stepDigging } from '../src/game/journey.ts';
import { activeTerrainLayer, applyTerrainDamage } from '../src/game/terrain.ts';
import { playerDigRate } from '../src/game/upgrade-stats.ts';
import { room1BeforeSite2 } from './helpers/walchia-fixture.ts';
const session = 'qa-session-1';
const input = (p = ROOM1_SITES[0].cells[0]): PlayerDigInput => ({ position: { x: p.x, z: p.z }, moving: false, direction: { x: 0, z: 0 }, enabled: true });
function pit(second = false) {
  const old = second ? migrateRoom1Game(room1BeforeSite2()) : createRoom1Game(42);
  const siteId = ROOM1_SITES[second ? 1 : 0].id;
  return travelTo(travelTo(old, { kind: 'site-camp', siteId }), { kind: 'site-pit', siteId });
}
function terrain(old: Room1GameSave) {
  const r = migrateSchema26Terrain(old); assert.equal(r.kind, 'migrated');
  if (r.kind !== 'migrated') throw Error(JSON.stringify(r)); return r.save;
}
function progressed(old: Room1GameSave, dig: Record<string, number>) {
  const next = advanceMuseum(old, { ...museumJourney(old), dig: { ...old.dig, ...dig } }) as Room1GameSave;
  assert.ok(parseRoom1Game(JSON.stringify(next), 42)); return next;
}
// Test-only assembly of a PARTIAL proposal. Completed blocks need a future
// atomic economy/fossil transaction; tests construct those using old commands.
function partial(save: TerrainGameSave, target = selectPlayerDigTarget(save, input(), session)!) {
  const r = applyPlayerDigContact(save, input(), target, session); assert.equal(r.kind, 'applied');
  if (r.kind !== 'applied') throw Error();
  assert.equal(r.removedBlock, null);
  const next = { ...save, terrain: { ...save.terrain, [target.block.siteId]: { ...save.terrain[target.block.siteId], columns: r.state.columns } } };
  assert.equal(validateTerrainGame(next).valid, true); return next;
}

test('player terrain: automatic eligibility needs enabled stationary input, not a dig button', () => {
  const save = terrain(pit()); assert.ok(selectPlayerDigTarget(save, input(), session));
  for (const patch of [{ moving: true }, { direction: { x: 1, z: 0 } }, { direction: { x: 0, z: -1 } },
    { enabled: false }, { position: { x: NaN, z: 0 } }]) {
    assert.equal(selectPlayerDigTarget(save, { ...input(), ...patch }, session), null);
    assert.deepEqual(stepPlayerTerrainDigging(save, { ...input(), ...patch }, 0.05, null, session), { swing: null, contact: null });
  }
});

test('player terrain: selection agrees with existing nearest eligible cell on both historical sites', () => {
  for (const second of [false, true]) {
    const old = pit(second), save = terrain(old), site = ROOM1_SITES[second ? 1 : 0];
    for (const cell of site.cells) {
      const target = selectPlayerDigTarget(save, input(cell), session);
      assert.equal(target?.block.columnId, diggableCells(museumJourney(old), cell, site)[0]?.cell.id);
      assert.equal(target?.block.siteId, site.id); assert.equal(target?.block.layer, 0);
      assert.deepEqual(target?.expected, { completedLayers: 0, damage: 0 });
    }
  }
});

test('player terrain: swing keeps original target even when a neighbor becomes nearer at contact', () => {
  const save = terrain(pit()), a = ROOM1_SITES[0].cells[0], b = ROOM1_SITES[0].cells[1];
  let swing: PlayerTerrainSwing | null = null;
  for (let i = 0; i < 14; i++) swing = stepPlayerTerrainDigging(save, input(a), 0.05, swing, session).swing;
  const original = swing!.target; assert.equal(original.block.columnId, a.id);
  assert.equal(selectPlayerDigTarget(save, input(b), session)!.block.columnId, b.id);
  const hit = stepPlayerTerrainDigging(save, input(b), 0.05, swing, session);
  assert.equal(hit.contact?.kind, 'applied');
  if (hit.contact?.kind === 'applied') {
    assert.equal(hit.contact.target.block.columnId, a.id); assert.equal(hit.contact.state.columns[a.id].damage, 1);
    assert.equal(hit.contact.state.columns[b.id], undefined);
  }
});

test('player terrain: unrelated soil change leaves a still-eligible captured block valid', () => {
  const old = pit(), save = terrain(old), target = selectPlayerDigTarget(save, input(), session)!;
  const changed = terrain(progressed(old, { [ROOM1_SITES[0].cells[20].id]: 0.5 }));
  assert.equal(applyPlayerDigContact(changed, input(), target, session).kind, 'applied');
});

test('player terrain: stale target cancels strike and never redirects to neighboring soil', () => {
  const save = terrain(pit()), target = selectPlayerDigTarget(save, input(), session)!, changed = partial(save, target);
  const swing = { target, elapsed: 0.7, contacted: false };
  const hit = stepPlayerTerrainDigging(changed, input(), 0.05, swing, session);
  assert.deepEqual(hit, { swing: null, contact: { kind: 'rejected', reason: 'stale-or-locked' } });
  const next = stepPlayerTerrainDigging(changed, input(), 0.05, hit.swing, session);
  assert.equal(next.contact, null); assert.deepEqual(next.swing!.target.expected, { completedLayers: 0, damage: 1 });
});

test('player terrain: exact identity, expected progress and session are mandatory; replay cannot dig twice', () => {
  const save = terrain(pit()), target = selectPlayerDigTarget(save, input(), session)!, before = structuredClone(save);
  for (const block of [{ ...target.block, siteId: 'eryops-dig' }, { ...target.block, columnId: 'unknown' },
    { ...target.block, layer: 1 }, { ...target.block, contractRevision: 2 }])
    assert.equal(applyPlayerDigContact(save, input(), { ...target, block }, session).kind, 'rejected');
  assert.equal(applyPlayerDigContact(save, input(), { ...target, expected: { completedLayers: 0, damage: 0.1 } }, session).kind, 'rejected');
  assert.equal(applyPlayerDigContact(save, input(), target, 'new-reset-session').kind, 'rejected');
  assert.equal(stepPlayerTerrainDigging(save, input(), 0.05, { target, elapsed: 0.7, contacted: false }, 'new-reset-session').swing, null);
  const next = partial(save, target); assert.equal(applyPlayerDigContact(next, input(), target, session).kind, 'rejected');
  assert.deepEqual(save, before); assert.equal(selectPlayerDigTarget(save, input(), ''), null);
});

test('player terrain: global layer lock blocks deeper exposed soil without blocking lower support geometry', () => {
  const site = ROOM1_SITES[1], low = site.cells[0], upper = site.cells[63];
  const old = progressed(pit(true), Object.fromEntries(site.cells.map(c => [c.id, c === upper ? 0 : 0.5]))), save = terrain(old);
  const geometry = playerTerrainGeometry(save)!;
  assert.equal(geometry.groundHeight(low), -0.7); assert.equal(geometry.surfaceHeight(low.id), -0.7);
  assert.equal(selectPlayerDigTarget(save, input(low), session), null);
  const target = { session, block: { siteId: site.id, contractRevision: 1, columnId: low.id, layer: 1 }, expected: { completedLayers: 1, damage: 0 } };
  assert.equal(applyPlayerDigContact(save, input(low), target, session).kind, 'rejected');
});

test('player terrain: last upper block unlocks the next layer through the terrain authority', () => {
  const site = ROOM1_SITES[1], last = site.cells[0];
  const old = progressed(pit(true), Object.fromEntries(site.cells.map(c => [c.id, c === last ? 0.25 : 0.5]))), save = terrain(old);
  const target = selectPlayerDigTarget(save, input(last), session)!, hit = applyPlayerDigContact(save, input(last), target, session);
  assert.equal(hit.kind, 'applied'); if (hit.kind !== 'applied') throw Error();
  assert.equal(hit.removedBlock!.layer, 0); assert.equal(activeTerrainLayer(hit.state), 1);
  const settled = terrain(progressed(old, { [last.id]: 0.5 }));
  assert.equal(selectPlayerDigTarget(settled, input(last), session)!.block.layer, 1);
  assert.equal(applyPlayerDigContact(settled, input(last), target, session).kind, 'rejected');
});

test('player terrain: wrong room, wrong active site, unowned access and closed site reject without changes', () => {
  const old = pit(), save = terrain(old), target = selectPlayerDigTarget(save, input(), session)!;
  const hub = terrain(travelTo(old, { kind: 'hub' }));
  assert.equal(applyPlayerDigContact(hub, input(), target, session).kind, 'rejected');
  const closedCamp = terrain(travelTo(migrateRoom1Game(room1BeforeSite2()), { kind: 'site-camp', siteId: 'courtyard-dig' }));
  assert.equal(applyPlayerDigContact(closedCamp, input(), target, session).kind, 'rejected');
  for (const patch of [{ activeSiteId: 'eryops-dig' }, { closedSites: ['courtyard-dig'] }, { version: 28 }]) {
    const s = { ...save, ...patch }, before = structuredClone(s);
    assert.equal(applyPlayerDigContact(s, input(), target, session).kind, 'rejected'); assert.deepEqual(s, before);
  }
  const unowned = terrain(pit(true)); unowned.world.owned = [];
  assert.equal(selectPlayerDigTarget(unowned, input(ROOM1_SITES[1].cells[0]), session), null);
});

test('player terrain: horizontal reach uses footprint distance and rejects beyond the existing boundary', () => {
  const save = terrain(pit()), cell = ROOM1_SITES[0].cells[0], geometry = playerTerrainGeometry(save)!;
  const target = selectPlayerDigTarget(save, input(cell), session)!, half = ROOM1_SITES[0].grid.tileSize / 2;
  const inside = { x: cell.x + half + 0.65 - 1e-12, z: cell.z }, outside = { x: cell.x + half + 0.65 + 1e-12, z: cell.z };
  assert.equal(geometry.withinReach(cell.id, inside), true); assert.equal(geometry.withinReach(cell.id, outside), false);
  assert.equal(applyPlayerDigContact(save, input(inside), target, session).kind, 'applied');
  assert.equal(applyPlayerDigContact(save, input(outside), target, session).kind, 'rejected');
});

test('player terrain: vertical reach threshold is inclusive, finite and independent of damage power', () => {
  const save = terrain(pit()), cell = ROOM1_SITES[0].cells[0], geometry = playerTerrainGeometry(save)!;
  const limit = 0.7 * 1.1 + 1e-6;
  for (const sign of [-1, 1]) {
    assert.equal(geometry.withinReach(cell.id, cell, sign * limit), true);
    assert.equal(geometry.withinReach(cell.id, cell, sign * (limit + 1e-12)), false);
  }
  assert.equal(geometry.withinReach(cell.id, cell, NaN), false);
});

test('player terrain: actual lower footing rejects an upper strike that is horizontally in reach', () => {
  const site = ROOM1_SITES[1], low = site.cells[0], upper = site.cells[1];
  const save = terrain(progressed(pit(true), { [low.id]: 1 }));
  const target = selectPlayerDigTarget(save, input(upper), session)!;
  assert.equal(target.block.columnId, upper.id);
  assert.equal(playerTerrainGeometry(save)!.groundHeight(low), -1.4);
  assert.deepEqual(applyPlayerDigContact(save, input(low), target, session), { kind: 'rejected', reason: 'out-of-reach' });
});

test('player terrain: all recovered finds stop excavation before cleanup or closure is changed', () => {
  const old = pit(), original = terrain(old), target = selectPlayerDigTarget(original, input(), session)!;
  const site = ROOM1_SITES[0];
  const cleared = progressed(old, Object.fromEntries(site.cells.map(c => [c.id, 1])));
  const recovered = advanceMuseum(cleared, { ...museumJourney(cleared), collected: [...site.requiredDiscoveryIds] }) as Room1GameSave;
  const save = terrain(recovered), before = structuredClone(save);
  assert.deepEqual(save.closedSites, []);
  assert.equal(selectPlayerDigTarget(save, input(), session), null);
  assert.deepEqual(applyPlayerDigContact(save, input(), target, session), { kind: 'rejected', reason: 'inactive' });
  assert.deepEqual(save, before);
});

test('player terrain: uneven support and first-hit surfaces retain compatibility; contact candidates stay within historical reach', () => {
  for (const second of [false, true]) {
    const site = ROOM1_SITES[second ? 1 : 0];
    const old = progressed(pit(second), Object.fromEntries(site.cells.map((c, i) => [c.id, [0, 0.5 / site.grid.levels, 1][i % 3]])));
    const save = terrain(old), g = playerTerrainGeometry(save)!;
    for (const cell of site.cells) {
      assert.equal(g.surfaceHeight(cell.id), tileSurface(old.dig[cell.id], site));
      assert.equal(g.groundHeight(cell), groundHeight(museumJourney(old), cell, site));
      const selected = selectPlayerDigTarget(save, input(cell), session);
      if (selected) assert.ok(diggableCells(museumJourney(old), cell, site).some(c => c.cell.id === selected.block.columnId));
    }
    assert.equal(g.groundHeight(site.interaction), groundHeight(museumJourney(old), site.interaction, site));
  }
});

test('player terrain: two one-power strikes preserve partial state then remove only one block', () => {
  const save = terrain(pit()), next = partial(save), target = selectPlayerDigTarget(next, input(), session)!;
  const hit = applyPlayerDigContact(next, input(), target, session); assert.equal(hit.kind, 'applied');
  if (hit.kind !== 'applied') throw Error();
  assert.equal(hit.acceptedDamage, 1); assert.deepEqual(hit.state.columns[target.block.columnId], { completedLayers: 1, damage: 0 });
  assert.deepEqual(hit.removedBlock, target.block); assert.equal(Object.keys(hit.state.columns).length, 1);
  const settled = terrain(progressed(pit(), { [target.block.columnId]: 1 }));
  assert.equal(applyPlayerDigContact(settled, input(), target, session).kind, 'rejected');
});

test('player terrain: excess power is discarded with no cross-layer or cross-column spill', () => {
  const site = ROOM1_SITES[1], cell = site.cells[0], old = progressed(pit(true), { [cell.id]: 0.4375 }), save = terrain(old);
  const target = selectPlayerDigTarget(save, input(cell), session)!, before = structuredClone(save);
  const r = applyPlayerDigContact(save, input(cell), target, session); assert.equal(r.kind, 'applied');
  if (r.kind !== 'applied') throw Error();
  assert.equal(r.acceptedDamage, 0.25); assert.deepEqual(r.state.columns[cell.id], { completedLayers: 1, damage: 0 });
  assert.equal(Object.keys(r.state.columns).length, 1); assert.equal(activeTerrainLayer(r.state), 0);
  const authoritative = applyTerrainDamage({ contract: r.state.contract, columns: save.terrain[site.id].columns }, { target: target.block, expected: target.expected, damage: 1 });
  assert.deepEqual(r.state, authoritative.state); assert.deepEqual(save, before);
});

test('player terrain: swing timing and shovel upgrade cadence match existing stepDigging with power fixed at one', () => {
  const data = JSON.parse(readFileSync(new URL('./fixtures/save-compatibility.json', import.meta.url), 'utf8'));
  const upgraded = parseRoom1Game(JSON.stringify(data.managed21), 42)!;
  for (const old of [pit(), upgraded]) {
    const site = ROOM1_SITES.find(s => s.id === old.activeSiteId)!, cell = site.cells.find(c => diggableCells(museumJourney(old), c, site).length)!;
    const save = terrain(old); let swing: PlayerTerrainSwing | null = null, legacy = null as Parameters<typeof stepDigging>[3];
    let contacts = 0;
    for (let i = 0; i < 22; i++) {
      const a = stepPlayerTerrainDigging(save, input(cell), 0.05, swing, session);
      const b = stepDigging(museumJourney(old), cell, 0.05, legacy, true, site, playerDigRate(old));
      assert.equal(!!a.contact, b.hit); assert.equal(a.swing?.elapsed, b.swing?.elapsed);
      if (a.contact?.kind === 'applied') { contacts++; assert.equal(a.contact.acceptedDamage, 1); }
      swing = a.swing; legacy = b.swing;
    }
    assert.equal(contacts, 1);
  }
  assert.equal(PLAYER_DIG_V1.seconds, SHOVEL_SECONDS); assert.equal(PLAYER_DIG_V1.contact, SHOVEL_CONTACT);
});

test('player terrain: post-contact recovery cannot strike again; movement and invalid time cancel clocks', () => {
  const save = terrain(pit()), target = selectPlayerDigTarget(save, input(), session)!;
  const contacted = { target, elapsed: 0.75, contacted: true };
  const changed = partial(save, target);
  assert.equal(stepPlayerTerrainDigging(changed, input(), 0.05, contacted, session).contact, null);
  for (const seconds of [0, -1, NaN, Infinity]) assert.equal(stepPlayerTerrainDigging(save, input(), seconds, contacted, session).swing, null);
  assert.equal(stepPlayerTerrainDigging(save, { ...input(), moving: true }, 0.05, contacted, session).swing, null);
  assert.equal(stepPlayerTerrainDigging(save, input(), 99, null, session).swing!.elapsed, 0.05);
});
