import type { Room1GameSave } from '../game/room1-economy.ts';
import type { TerrainGameSave, TerrainSaveIssue } from './terrain-save.ts';
import { sameTerrainSaveValue } from './terrain-save.ts';
import { migrateSchema26Terrain } from './terrain-migration.ts';
import { parseSchema26TerrainSource } from './contracts/room1-save-v26.ts';
import { room1TerrainContent } from './contracts/room1-terrain-v1.ts';
import { SAVE_KEY } from './save.ts';

export type TerrainSaveSlot = 'production' | 'qa';
export const TERRAIN_SAVE_SLOTS = Object.freeze({
  production: Object.freeze({ sourceKey: SAVE_KEY, archiveKey: `${SAVE_KEY}:schema26-original` }),
  qa: Object.freeze({ sourceKey: `${SAVE_KEY}:terrain-migration-qa`, archiveKey: `${SAVE_KEY}:terrain-migration-qa:schema26-original` }),
});
export type TerrainSourceSnapshot = Readonly<{ slot: TerrainSaveSlot; raw: string }>;
export function preserveTerrainSource(slot: TerrainSaveSlot, raw: string): TerrainSourceSnapshot {
  if (!Object.hasOwn(TERRAIN_SAVE_SLOTS, slot) || typeof raw !== 'string') throw Error('Invalid source slot or raw snapshot');
  // Keep the exact bytes represented by the string, including whitespace and
  // stale metadata. Never replace this with a historical reader's output.
  return Object.freeze({ slot, raw });
}
export type TerrainRecoveryDecision = Readonly<{
  kind: 'approve-stale-task-removal'; slot: TerrainSaveSlot; raw: string; taskId: number;
}>;
export type TerrainPreparation = { snapshot: TerrainSourceSnapshot } & (
  | { kind: 'migrated'; save: TerrainGameSave; notices: TerrainSaveIssue[] }
  | { kind: 'recovery-available'; taskId: number; privateWork: number; issues: TerrainSaveIssue[] }
  | { kind: 'blocked' | 'invalid-source' | 'unsupported-version'; issues: TerrainSaveIssue[] }
);
const issue = (code: string, path: string, message: string): TerrainSaveIssue => ({ code, path, message });
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const exact = (v: unknown, keys: string[]) => record(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const paused = (s: Room1GameSave): Room1GameSave => ({ ...s, helpers: { ...s.helpers,
  owned: s.helpers.owned.map(h => ({ ...h, phase: h.task ? 'paused' : 'idle' })) } });

// Prove only a same-layer, first player half-hit. Rewinding it changes no
// completed-layer reward or fossil exposure, so the ENTIRE predecessor can be
// validated without inventing historical money, custody or discovery evidence.
function classifyContention(source: Room1GameSave):
  { safe: true; recovered: Room1GameSave; taskId: number; privateWork: number } | { safe: false; issue: TerrainSaveIssue } {
  const reject = (code: string, path: string, message: string) => ({ safe: false as const, issue: issue(code, path, message) });
  const h = source.helpers?.owned?.[0], t = h?.task, path = '$.helpers.owned.0.task';
  if (!h || source.helpers.owned.length !== 1 || !exact(t, ['id', 'siteId', 'cellId', 'layer', 'start', 'work', 'required']))
    return reject('unsafe-task-shape', path, 'No uniquely identified, structurally valid stale task. Keep the original save.');
  if (!t || !Number.isSafeInteger(t.id) || t.id < 1 || t.id !== source.helpers.nextTask - 1
    || !Number.isInteger(t.layer) || !Number.isFinite(t.start) || !Number.isFinite(t.work)
    || !Number.isFinite(t.required) || t.work < 0 || t.required <= 0 || t.work + 1e-9 >= t.required
    || !['paused', 'digging'].includes(h.phase) || h.siteId !== t.siteId)
    return reject('unsafe-task-metadata', path, 'Task identity, assignment, phase or unfinished private work is inconsistent. Do not discard it.');
  const site = room1TerrainContent(t.siteId), layers = site?.terrain.layers.length;
  if (!site || !layers || !site.terrain.columnIds.includes(t.cellId) || t.layer < 0 || t.layer >= layers
    || source.room !== 'excavation' || source.activeSiteId !== t.siteId || source.closedSites.includes(t.siteId))
    return reject('unsafe-task-context', path, 'Task is not at a known, open, active excavation target.');
  if (t.start !== t.layer / layers || source.dig[t.cellId] !== (t.layer + 0.5) / layers || t.required !== 6)
    return reject('ambiguous-task-history', path, 'Only one exact first half-hit in the same layer is recoverable; other history needs review.');
  const recovered = structuredClone(source);
  recovered.helpers.owned[0] = { ...recovered.helpers.owned[0], task: null, phase: 'idle' };
  const checked = parseSchema26TerrainSource(JSON.stringify(recovered));
  if (!checked || !sameTerrainSaveValue(checked, recovered))
    return reject('unrelated-source-recovery', '$', 'Removing this task does not yield an otherwise unchanged valid source.');
  const predecessor = structuredClone(source);
  predecessor.dig[t.cellId] = t.start;
  const before = parseSchema26TerrainSource(JSON.stringify(predecessor));
  if (!before || !sameTerrainSaveValue(before, paused(predecessor)))
    return reject('unproven-task-predecessor', path, 'The earlier task cannot be validated with all other saved state unchanged.');
  // Also retain the existing epsilon and native validation guards for BOTH
  // snapshots. Neither speculative state is returned or written during review.
  const priorMigration = migrateSchema26Terrain(predecessor);
  if (priorMigration.kind !== 'migrated') return { safe: false, issue: priorMigration.issues[0] };
  return { safe: true, recovered, taskId: t.id, privateWork: t.work };
}

function prepare(snapshot: TerrainSourceSnapshot, decision?: TerrainRecoveryDecision): TerrainPreparation {
  const original = preserveTerrainSource(snapshot.slot, snapshot.raw);
  const fail = (kind: 'blocked' | 'invalid-source' | 'unsupported-version', issues: TerrainSaveIssue[]): TerrainPreparation => ({ kind, snapshot: original, issues });
  let value: unknown;
  try { value = JSON.parse(original.raw); } catch { return fail('invalid-source', [issue('source-json', '$', 'Save is not valid JSON; retain the original text.')]); }
  if (!record(value) || !Number.isSafeInteger(value.version)) return fail('invalid-source', [issue('source-envelope', '$.version', 'Expected a versioned save object.')]);
  if (value.version !== 26) return fail('unsupported-version', [issue('source-version', '$.version', 'This preparation API accepts only schema 26; no conversion was attempted.')]);
  const parsed = parseSchema26TerrainSource(original.raw);
  if (!parsed) return fail('invalid-source', [issue('source-invalid', '$', 'Historical validation rejected the source. No recovery is authorized.')]);
  const source = value as unknown as Room1GameSave, direct = migrateSchema26Terrain(source);
  if (direct.kind === 'migrated') {
    if (decision) return fail('blocked', [issue('recovery-not-applicable', '$.helpers', 'No stale-task recovery is needed for this snapshot.')]);
    return { ...direct, snapshot: original };
  }
  if (direct.kind === 'invalid') return fail('invalid-source', direct.issues);
  if (!direct.issues.every(i => i.code === 'source-recovery-required')) return fail('blocked', direct.issues);
  const classification = classifyContention(source);
  if (classification.safe === false) return fail('blocked', [classification.issue, ...direct.issues]);
  const migrated = migrateSchema26Terrain(classification.recovered);
  if (migrated.kind !== 'migrated') return fail('blocked', migrated.issues);
  const notice = issue('stale-player-contention', '$.helpers.owned.0.task',
    `Task ${classification.taskId} is consistent with one player half-hit. Approval retires its ${classification.privateWork} private work seconds without digging or credit; retain the original raw snapshot before any replacement.`);
  if (!decision) return { kind: 'recovery-available', snapshot: original, taskId: classification.taskId,
    privateWork: classification.privateWork, issues: [notice] };
  if (decision.kind !== 'approve-stale-task-removal' || decision.slot !== original.slot
    || decision.raw !== original.raw || decision.taskId !== classification.taskId)
    return fail('blocked', [issue('recovery-approval-mismatch', '$', 'Approval must identify this exact slot, raw snapshot and stale task.')]);
  return { ...migrated, snapshot: original, notices: [...migrated.notices, notice] };
}
export const prepareTerrainMigration = (snapshot: TerrainSourceSnapshot): TerrainPreparation => prepare(snapshot);
export function approveTerrainRecovery(snapshot: TerrainSourceSnapshot, decision: TerrainRecoveryDecision): TerrainPreparation {
  if (!decision) return { kind: 'blocked', snapshot: preserveTerrainSource(snapshot.slot, snapshot.raw),
    issues: [issue('recovery-approval-required', '$', 'Explicit stale-task approval is required.')] };
  return prepare(snapshot, decision);
}
