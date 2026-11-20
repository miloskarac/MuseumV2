import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TERRAIN_SAVE_SLOTS, preserveTerrainSource, prepareTerrainMigration, approveTerrainRecovery } from '../src/persistence/terrain-recovery.ts';
import type { TerrainRecoveryDecision, TerrainSourceSnapshot } from '../src/persistence/terrain-recovery.ts';
import { captureTerrainSource, proposeTerrainReplacement } from '../src/persistence/terrain-recovery-storage.ts';
import { parseRoom1Game } from '../src/persistence/room1-game-save.ts';
import { createRoom1Game } from '../src/game/room1-economy.ts';
import { ROOM1_SITES } from '../src/content/journey.ts';
import { settleDeliveries } from '../src/game/storage.ts';
import { startHelperTask, workHelper } from '../src/game/helpers.ts';
import { advanceMuseum, museumJourney } from '../src/game/purchases.ts';
import { digAt } from '../src/game/journey.ts';
import { parseTerrainGame } from '../src/persistence/terrain-save.ts';
import { migrateSchema26Terrain } from '../src/persistence/terrain-migration.ts';
import { legacyProgressFromColumn } from '../src/persistence/contracts/room1-terrain-v1.ts';

const fixtures = JSON.parse(readFileSync(new URL('./fixtures/save-compatibility.json', import.meta.url), 'utf8'));
const cell = ROOM1_SITES[1].cells.find(c => c.id === 'eryops-r0-c0')!;
function activeTask() {
  const parsed = parseRoom1Game(JSON.stringify(fixtures.managed21), 42); assert.ok(parsed);
  let s = startHelperTask(settleDeliveries(parsed), cell.id);
  s = workHelper(s, cell, 0.05);
  assert.ok(s.helpers.owned[0].task!.work > 0);
  assert.equal(s.helpers.owned[0].task!.start, 0.5);
  return s;
}
function contention() {
  const s = activeTask(), hit = advanceMuseum(s, digAt(museumJourney(s), cell)) as typeof s;
  assert.equal(hit.dig[cell.id], 0.75); assert.deepEqual(hit.helpers, s.helpers);
  return hit;
}
const snapshotOf = (save: unknown) => preserveTerrainSource('qa', ` \n${JSON.stringify(save, null, 2)}\n`);
function approval(snapshot: TerrainSourceSnapshot): TerrainRecoveryDecision {
  const review = prepareTerrainMigration(snapshot); assert.equal(review.kind, 'recovery-available');
  if (review.kind !== 'recovery-available') throw Error(JSON.stringify(review));
  return { kind: 'approve-stale-task-removal', slot: snapshot.slot, raw: snapshot.raw, taskId: review.taskId };
}
function recovered(snapshot = snapshotOf(contention())) {
  const result = approveTerrainRecovery(snapshot, approval(snapshot));
  assert.equal(result.kind, 'migrated'); if (result.kind !== 'migrated') throw Error(JSON.stringify(result));
  return result;
}

test('recovery: capture preserves exact raw text before any reader can discard a stale task', () => {
  const source = snapshotOf(contention()), reads: string[] = [];
  const reader = { getItem(key: string) { reads.push(key); return source.raw; } };
  const capture = captureTerrainSource(reader, 'qa'); assert.equal(capture.kind, 'captured');
  if (capture.kind !== 'captured') throw Error();
  assert.deepEqual(reads, [TERRAIN_SAVE_SLOTS.qa.sourceKey]);
  assert.equal(capture.snapshot.raw, source.raw); assert.ok(Object.isFrozen(capture.snapshot));
  assert.equal(parseRoom1Game(source.raw, 42)!.helpers.owned[0].task, null);
  assert.ok(JSON.parse(capture.snapshot.raw).helpers.owned[0].task);
  assert.equal(captureTerrainSource({ getItem: () => null }, 'qa').kind, 'missing');
  assert.equal(captureTerrainSource({ getItem() { throw Error(); } }, 'qa').kind, 'unavailable');
});

test('recovery: valid active private work migrates untouched and pauses, without recovery approval', () => {
  const s = activeTask(), snapshot = snapshotOf(s), result = prepareTerrainMigration(snapshot);
  assert.equal(result.kind, 'migrated'); if (result.kind !== 'migrated') throw Error();
  const h = result.save.helpers.owned[0], old = s.helpers.owned[0];
  assert.equal(h.phase, 'paused'); assert.equal(h.task!.work, old.task!.work);
  assert.equal(h.task!.required, old.task!.required); assert.equal(h.task!.id, old.task!.id);
  assert.equal(h.siteId, old.siteId); assert.equal(h.paid, old.paid);
  assert.equal(result.snapshot.raw, snapshot.raw);
});

test('recovery: actual player/helper contention is offered explicitly with no migrated candidate', () => {
  const s = contention(), result = prepareTerrainMigration(snapshotOf(s));
  assert.equal(result.kind, 'recovery-available'); assert.equal('save' in result, false);
  if (result.kind !== 'recovery-available') throw Error();
  assert.equal(result.privateWork, s.helpers.owned[0].task!.work);
  assert.equal(result.issues[0].code, 'stale-player-contention');
  assert.equal(result.issues[0].path, '$.helpers.owned.0.task');
  assert.ok(JSON.parse(result.snapshot.raw).helpers.owned[0].task);
});

test('recovery: explicit removal preserves ownership, assignment, all accounts, fossils and progression', () => {
  const s = contention(), original = structuredClone(s), result = recovered(snapshotOf(s));
  const { version: _v, dig: _d, helpers: _h, ...before } = s;
  const { version: _nv, terrain: _t, gameplayContract: _g, helpers: _nh, ...after } = result.save;
  assert.deepEqual(after, before); assert.deepEqual(s, original);
  assert.deepEqual(result.save.helpers, { ...s.helpers, version: 2,
    owned: [{ ...s.helpers.owned[0], task: null, phase: 'idle' }] });
  for (const site of ROOM1_SITES) for (const c of site.cells) if (Object.hasOwn(s.dig, c.id))
    assert.equal(legacyProgressFromColumn(result.save.terrain[site.id].columns[c.id], site.grid.levels), s.dig[c.id]);
  assert.deepEqual(parseTerrainGame(JSON.stringify(result.save)), result.save);
});

test('recovery: retries neither dig twice nor settle another reward and retain original private work in the snapshot', () => {
  const s = contention(), snapshot = snapshotOf(s), decision = approval(snapshot);
  const a = approveTerrainRecovery(snapshot, decision), b = approveTerrainRecovery(snapshot, decision);
  assert.deepEqual(a, b); assert.equal(snapshot.raw, snapshotOf(s).raw);
  assert.equal(a.kind, 'migrated'); if (a.kind !== 'migrated') throw Error();
  assert.deepEqual(a.save.economy, s.economy); assert.equal(a.save.terrain['eryops-dig'].columns[cell.id].damage, 1);
  assert.equal(JSON.parse(a.snapshot.raw).helpers.owned[0].task.work, s.helpers.owned[0].task!.work);
  const manuallyCancelled = structuredClone(s);
  manuallyCancelled.helpers.owned[0] = { ...manuallyCancelled.helpers.owned[0], task: null, phase: 'idle' };
  const direct = migrateSchema26Terrain(manuallyCancelled); assert.equal(direct.kind, 'migrated');
  if (direct.kind === 'migrated') assert.deepEqual(a.save, direct.save);
});

test('recovery: hitting a different column preserves the unrelated active task and private work', () => {
  const s = activeTask(), other = ROOM1_SITES[1].cells.find(c => c.id !== cell.id && s.dig[c.id] === 0.5)!;
  const next = advanceMuseum(s, digAt(museumJourney(s), other)) as typeof s;
  assert.notDeepEqual(next.dig, s.dig); assert.equal(next.dig[cell.id], s.dig[cell.id]);
  const result = prepareTerrainMigration(snapshotOf(next)); assert.equal(result.kind, 'migrated');
  if (result.kind === 'migrated') assert.equal(result.save.helpers.owned[0].task!.work, s.helpers.owned[0].task!.work);
});

test('recovery: approval is mandatory and bound to the exact raw snapshot, slot and task', () => {
  const snapshot = snapshotOf(contention()), yes = approval(snapshot);
  for (const decision of [undefined, { ...yes, taskId: yes.taskId + 1 }, { ...yes, slot: 'production' },
    { ...yes, raw: yes.raw + ' ' }, { ...yes, kind: 'approve-migration' }]) {
    const r = approveTerrainRecovery(snapshot, decision as TerrainRecoveryDecision);
    assert.equal(r.kind, 'blocked'); assert.equal('save' in r, false);
  }
  const active = snapshotOf(activeTask());
  assert.equal(approveTerrainRecovery(active, { ...yes, raw: active.raw }).kind, 'blocked');
});

test('recovery: malformed or inconsistent task metadata is never normalized into recovery', () => {
  const changes: [string, (s: any) => void][] = [
    ['extra task field', s => { s.helpers.owned[0].task.extra = 1; }],
    ['missing work', s => { delete s.helpers.owned[0].task.work; }],
    ['negative work', s => { s.helpers.owned[0].task.work = -1; }],
    ['completed work', s => { s.helpers.owned[0].task.work = 6; }],
    ['near-complete work', s => { s.helpers.owned[0].task.work = 6 - 5e-10; }],
    ['wrong required', s => { s.helpers.owned[0].task.required = 5; }],
    ['old task id', s => { s.helpers.nextTask++; }],
    ['unknown column', s => { s.helpers.owned[0].task.cellId = 'unknown'; }],
    ['wrong layer', s => { s.helpers.owned[0].task.layer = 0; }],
    ['unassigned', s => { s.helpers.owned[0].siteId = null; }],
    ['wrong site', s => { s.helpers.owned[0].task.siteId = 'courtyard-dig'; }],
    ['idle task', s => { s.helpers.owned[0].phase = 'idle'; }],
    ['unpaid helper', s => { s.helpers.owned[0].paid = 0; }],
    ['forged wallet', s => { s.economy.coins++; }],
    ['unrelated location recovery', s => { s.world.location = { kind: 'unknown' }; }],
    ['concurrent delivery', s => { s.custody['eryops-spine-find'] = { siteId: 'eryops-dig', location: 'delivery', helperId: 'helper-1' }; }],
  ];
  for (const [name, change] of changes) {
    const s = contention(); change(s); const snapshot = snapshotOf(s), r = prepareTerrainMigration(snapshot);
    assert.ok(r.kind === 'blocked' || r.kind === 'invalid-source', `${name}: ${r.kind}`);
    assert.equal('save' in r, false); assert.equal(r.snapshot.raw, snapshot.raw);
  }
});

test('recovery: a second hit completing the layer stays blocked even when schema 26 can recover it', () => {
  const one = contention(), two = advanceMuseum(one, digAt(museumJourney(one), cell));
  assert.equal(two.dig[cell.id], 1); assert.ok(parseRoom1Game(JSON.stringify(two), 42));
  const result = prepareTerrainMigration(snapshotOf(two)); assert.equal(result.kind, 'blocked');
  if (result.kind === 'blocked') assert.equal(result.issues[0].code, 'ambiguous-task-history');
  assert.equal('save' in result, false);
});

test('recovery: arbitrary fractional starts do not justify discarding a task', () => {
  const s = contention(); s.helpers.owned[0].task!.start = 0.51;
  s.helpers.owned[0].task!.required = (1 - 0.51) * 2 * 2 / 0.5 * 1.5;
  assert.equal(prepareTerrainMigration(snapshotOf(s)).kind, 'blocked');
});

test('recovery: legacy epsilon conflict remains blocked, including alongside an otherwise recoverable task', () => {
  for (const base of [createRoom1Game(42), contention()]) {
    const target = ROOM1_SITES[0].cells.find(c => !c.discoveryId)!;
    // Fresh source creates the correct legacy reward/accounting for this value.
    const s = base.version === 26 && base.helpers.owned.length === 0
      ? advanceMuseum(base, { ...museumJourney(base), dig: { ...base.dig, [target.id]: 0.9999999999999999 } })
      : advanceMuseum(base, { ...museumJourney(base), dig: { ...base.dig, 'eryops-r0-c1': 0.9999999999999999 } });
    assert.ok(parseRoom1Game(JSON.stringify(s), 42));
    const r = prepareTerrainMigration(snapshotOf(s)); assert.equal(r.kind, 'blocked'); assert.equal('save' in r, false);
    if (r.kind === 'blocked') assert.ok(r.issues.some(i => i.code === 'legacy-boundary-conflict' && i.path.startsWith('dig.')));
  }
});

test('recovery: invalid and unsupported sources have structured outcomes and no new-game fallback', () => {
  for (const raw of ['{', 'null', '{}', '{"version":26}']) {
    const r = prepareTerrainMigration(preserveTerrainSource('qa', raw)); assert.equal(r.kind, 'invalid-source');
    assert.equal(r.snapshot.raw, raw); assert.equal('save' in r, false);
  }
  for (const version of [25, 27, 99]) {
    const r = prepareTerrainMigration(snapshotOf({ ...createRoom1Game(42), version }));
    assert.equal(r.kind, 'unsupported-version'); assert.equal('save' in r, false);
  }
});

function memory(entries: [string, string][]) {
  const data = new Map(entries), reads: string[] = [];
  return { data, reads, getItem(key: string) { reads.push(key); return data.get(key) ?? null; } };
}
test('recovery storage: production and QA proposals are isolated and perform no writes', () => {
  const qa = snapshotOf(contention()), prod = preserveTerrainSource('production', JSON.stringify(createRoom1Game(5)));
  const port = memory([[TERRAIN_SAVE_SLOTS.qa.sourceKey, qa.raw], [TERRAIN_SAVE_SLOTS.production.sourceKey, prod.raw]]);
  const original = [...port.data];
  const q = proposeTerrainReplacement(port, qa, approval(qa)); assert.equal(q.kind, 'replacement-proposed');
  assert.deepEqual(port.reads, [TERRAIN_SAVE_SLOTS.qa.sourceKey, TERRAIN_SAVE_SLOTS.qa.archiveKey]);
  port.reads.length = 0;
  const p = proposeTerrainReplacement(port, prod, { kind: 'approve-migration', ...prod }); assert.equal(p.kind, 'replacement-proposed');
  assert.deepEqual(port.reads, [TERRAIN_SAVE_SLOTS.production.sourceKey, TERRAIN_SAVE_SLOTS.production.archiveKey]);
  assert.deepEqual([...port.data], original);
  if (p.kind !== 'replacement-proposed' || q.kind !== 'replacement-proposed') throw Error();
  assert.notEqual(q.archive.key, p.archive.key); assert.notEqual(q.replacement.key, p.replacement.key);
  assert.equal(JSON.parse(q.archive.value).raw, qa.raw); assert.equal(q.replacement.expected, qa.raw);
  assert.equal(JSON.parse(q.replacement.value).helpers.owned[0].task, null);
  assert.equal(JSON.parse(qa.raw).helpers.owned[0].task.work > 0, true);
});

test('recovery storage: missing approval, ordinary migration approval for stale work, and cross-slot approval fail', () => {
  const s = snapshotOf(contention()), port = memory([[TERRAIN_SAVE_SLOTS.qa.sourceKey, s.raw]]);
  for (const decision of [undefined, { kind: 'approve-migration', ...s }, { ...approval(s), slot: 'production' }]) {
    assert.equal(proposeTerrainReplacement(port, s, decision as TerrainRecoveryDecision).kind, 'blocked');
  }
  assert.equal(port.reads.length, 0);
});

test('recovery storage: changed source or conflicting archive blocks; identical archive retries are deterministic', () => {
  const s = snapshotOf(contention()), yes = approval(s), keys = TERRAIN_SAVE_SLOTS.qa;
  const port = memory([[keys.sourceKey, s.raw]]);
  const plan = proposeTerrainReplacement(port, s, yes); assert.equal(plan.kind, 'replacement-proposed');
  if (plan.kind !== 'replacement-proposed') throw Error();
  port.data.set(keys.sourceKey, s.raw + ' ');
  let r = proposeTerrainReplacement(port, s, yes); assert.equal(r.kind, 'blocked');
  if (r.kind === 'blocked') assert.equal(r.issues[0].code, 'source-changed');
  port.data.set(keys.sourceKey, s.raw); port.data.set(keys.archiveKey, 'earlier original');
  r = proposeTerrainReplacement(port, s, yes); assert.equal(r.kind, 'blocked');
  if (r.kind === 'blocked') assert.equal(r.issues[0].code, 'archive-conflict');
  assert.equal(port.data.get(keys.archiveKey), 'earlier original');
  port.data.set(keys.archiveKey, plan.archive.value);
  const a = proposeTerrainReplacement(port, s, yes), b = proposeTerrainReplacement(port, s, yes);
  assert.deepEqual(a, b); assert.equal(a.kind, 'replacement-proposed');
  if (a.kind === 'replacement-proposed') assert.equal(a.replacement.value, plan.replacement.value);
  assert.equal(proposeTerrainReplacement({ getItem() { throw Error(); } }, s, yes).kind, 'blocked');
});
