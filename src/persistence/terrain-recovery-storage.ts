import { TERRAIN_SAVE_SLOTS, preserveTerrainSource, prepareTerrainMigration, approveTerrainRecovery } from './terrain-recovery.ts';
import type { TerrainSaveSlot, TerrainSourceSnapshot, TerrainRecoveryDecision } from './terrain-recovery.ts';
import type { TerrainSaveIssue } from './terrain-save.ts';

// Read capability only. No global browser access, setItem, removeItem, writer,
// automatic archive overwrite, or persistent execution is provided in C.0.
export type TerrainSourceReader = { getItem(key: string): string | null };
export function captureTerrainSource(reader: TerrainSourceReader, slot: TerrainSaveSlot) {
  const keys = TERRAIN_SAVE_SLOTS[slot];
  try {
    const raw = reader.getItem(keys.sourceKey);
    return raw === null ? { kind: 'missing' as const } : { kind: 'captured' as const, snapshot: preserveTerrainSource(slot, raw) };
  } catch { return { kind: 'unavailable' as const }; }
}
export type TerrainReplacementDecision = TerrainRecoveryDecision | Readonly<{
  kind: 'approve-migration'; slot: TerrainSaveSlot; raw: string;
}>;
export type TerrainReplacementPlan = {
  kind: 'replacement-proposed'; snapshot: TerrainSourceSnapshot;
  archive: { key: string; expected: string | null; value: string };
  replacement: { key: string; expected: string; value: string };
  notices: TerrainSaveIssue[];
} | { kind: 'blocked'; issues: TerrainSaveIssue[] };

export function proposeTerrainReplacement(reader: TerrainSourceReader, snapshot: TerrainSourceSnapshot,
  decision: TerrainReplacementDecision): TerrainReplacementPlan {
  const blocked = (code: string, message: string): TerrainReplacementPlan => ({ kind: 'blocked', issues: [{ code, path: '$', message }] });
  if (!decision || decision.slot !== snapshot.slot || decision.raw !== snapshot.raw
    || !['approve-migration', 'approve-stale-task-removal'].includes(decision.kind))
    return blocked('replacement-approval-required', 'Approve this exact raw snapshot and slot before proposing any replacement.');
  const result = decision.kind === 'approve-stale-task-removal'
    ? approveTerrainRecovery(snapshot, decision) : prepareTerrainMigration(snapshot);
  if (result.kind !== 'migrated') return { kind: 'blocked', issues: result.issues };
  const keys = TERRAIN_SAVE_SLOTS[snapshot.slot];
  // Exact raw binding (not a lossy hash) isolates approval and archive reuse.
  const archiveValue = JSON.stringify({ version: 1, slot: snapshot.slot, raw: snapshot.raw });
  try {
    if (reader.getItem(keys.sourceKey) !== snapshot.raw) return blocked('source-changed', 'Source changed after review; capture and review it again.');
    const existing = reader.getItem(keys.archiveKey);
    if (existing !== null && existing !== archiveValue) return blocked('archive-conflict', 'An earlier original snapshot already exists. Never overwrite it.');
    return { kind: 'replacement-proposed', snapshot: result.snapshot,
      archive: { key: keys.archiveKey, expected: existing, value: archiveValue },
      replacement: { key: keys.sourceKey, expected: snapshot.raw, value: JSON.stringify(result.save) }, notices: result.notices };
  } catch { return blocked('storage-unavailable', 'Cannot verify source/archive storage; no replacement is proposed.'); }
}
// Future executor prerequisite: hold the writer/session lock, recheck BOTH
// expected values, persist and read back the archive BEFORE replacing source,
// and publish only after a successful source write. These are proposals, not
// transactions; approval is not inferred from elapsed time or missing input.
