// Inactive single-writer application boundary. Caller owns the browser lock and
// authoritative loading; this module never obtains storage or a lock itself.
import type { createCommitter, CommitResult } from './commit.ts';
import { validateTerrainGame, sameTerrainSaveValue } from '../persistence/terrain-save.ts';
import type { TerrainGameSave, TerrainSaveIssue } from '../persistence/terrain-save.ts';
import { createTerrainQuerySnapshot } from '../game/terrain-room1-adapter.ts';
import { prepareTerrainTravelCommand } from '../game/terrain-travel.ts';
import { freeze } from '../persistence/contracts/journey-v12.ts';
import { isTerrainPrepared, prepareNativeTerrainCommand, terrainDiagnostic } from './terrain-commands.ts';
import type { TerrainNativeCommand, TerrainNativeResult, TerrainNativePrepared } from './terrain-commands.ts';
import { createTerrainRuntime, createTerrainRuntimeContext, reconcileTerrainRuntime, stepTerrainRuntime } from './terrain-runtime.ts';
import type { TerrainRuntime, TerrainFrameInput } from './terrain-runtime.ts';

// createCommitter satisfies this port directly. 'pending' additionally permits
// delayed test/integration ports; only the callback confirms a durable write.
// A port MUST cancel queued writes on block/dispose and hold the writer lock at
// the storage boundary. A session guard cannot undo an already issued write.
export type TerrainCommitPort = Pick<ReturnType<typeof createCommitter<TerrainGameSave>>, 'enable' | 'block' | 'dispose'> & {
  commit(candidate: TerrainGameSave, publish: (saved: TerrainGameSave) => void, failed?: () => void): CommitResult | 'pending';
  flush(): CommitResult | 'pending';
};
export type TerrainCommandEnvelope = { id: string; session: string; generation: number; sequence: number; operation: TerrainNativeCommand };
export type TerrainPublication = { id: string; session: string; generation: number; sequence: number; revision: number;
  family: TerrainNativeCommand['family']; save: TerrainGameSave; runtime: TerrainRuntime; result: TerrainNativePrepared };
export type TerrainDispatchResult = TerrainNativeResult | { kind: 'published' | 'pending' | 'failed'; id: string }
  | { kind: 'transient' | 'paused' };
type Operation = Pick<TerrainCommandEnvelope, 'id' | 'session' | 'generation' | 'sequence'> & {
  family: TerrainNativeCommand['family']; restoring: boolean;
};
type Pending = { envelope: Operation; result: TerrainNativePrepared; candidate: TerrainGameSave; runtime: TerrainRuntime };

function inspectSource(source: unknown, session: string) {
  const checked = validateTerrainGame(source);
  if (checked.valid) return { kind: 'accepted' as const, save: createTerrainQuerySnapshot(source)!, raw: null as unknown,
    restoration: null as TerrainNativePrepared | null };
  // A recoverable native location may not yet be a publishable save. Keep the
  // exact raw source private and expose no save/runtime until its repair commits.
  const reference = source && typeof source === 'object' && 'gameplayContract' in source ? source.gameplayContract : undefined;
  const restored = prepareTerrainTravelCommand(source, { kind: 'restore', destination: 'saved',
    guard: { session, sequence: 0, expected: source } }, session, reference, 0);
  return restored.kind === 'prepared' ? { kind: 'accepted' as const, save: null as TerrainGameSave | null,
    raw: freeze(structuredClone(source)), restoration: restored } : restored;
}

export function createTerrainCoordinator(source: unknown, initialSession: string, writer: TerrainCommitPort,
  notify: (event: TerrainPublication) => void = () => {}) {
  if (typeof initialSession !== 'string' || !initialSession.trim()) return terrainDiagnostic('session', 'A fresh nonempty writer session is required.');
  const inspected = inspectSource(source, initialSession); if (inspected.kind !== 'accepted') return inspected;
  let save = inspected.save, rawRestore = inspected.raw, initialRestoration = inspected.restoration;
  let session = initialSession, generation = 1, sequence = 0, revision = 0;
  let runtime = save ? createTerrainRuntime(save, session) : null, context = save ? createTerrainRuntimeContext(save) : null;
  let pending: Pending | null = null, active = true, disposed = false, paused = false, publishing = false, preparing = false;
  let restorationRequired = true, failed = false;
  let diagnostic: TerrainSaveIssue[] = [];
  const seen = new Set<string>(), sessions = new Set([session]);
  const gate = () => disposed || !active || pending !== null || publishing || preparing;
  const blocked = () => terrainDiagnostic('coordinator-blocked', 'Wait for persistence/publication or load a fresh authoritative writer session.');
  function capture(id: string, operation: TerrainNativeCommand): TerrainCommandEnvelope {
    return freeze({ id, session, generation, sequence, operation: structuredClone(operation) });
  }
  function status() {
    return Object.freeze({ session, generation, sequence, revision, save, runtime, paused, restorationRequired,
      state: disposed ? 'disposed' as const : !active ? 'blocked' as const : pending ? failed ? 'failed' as const : 'pending' as const
        : restorationRequired ? 'restoring' as const : 'ready' as const,
      pendingId: pending?.envelope.id ?? null, diagnostic: freeze(structuredClone(diagnostic)) });
  }
  function consume(envelope: TerrainCommandEnvelope): TerrainNativeResult | null {
    if (gate() || paused) return blocked();
    if (!envelope || typeof envelope.id !== 'string' || !envelope.id.trim()) return terrainDiagnostic('command-id', 'A nonempty command identity is required.');
    if (envelope.id.startsWith('frame:')) return terrainDiagnostic('reserved-command-id', 'The frame: prefix belongs to coordinator simulation commands.');
    if (envelope.session !== session || envelope.generation !== generation) return terrainDiagnostic('stale-session', 'The command belongs to an invalidated session/generation.');
    if (seen.has(envelope.id)) return terrainDiagnostic('duplicate-command', 'This command identity has already been consumed.');
    if (!Number.isSafeInteger(envelope.sequence) || envelope.sequence !== sequence || !Number.isSafeInteger(sequence + 1))
      return terrainDiagnostic('stale-sequence', 'Capture the current command sequence; never replay an old action.');
    if (restorationRequired && !(envelope.operation?.family === 'travel' && envelope.operation.command?.kind === 'restore'))
      return terrainDiagnostic('restoration-required', 'Persist native restoration before accepting gameplay or advancing simulation.');
    seen.add(envelope.id); sequence++;
    return null;
  }
  function commit(envelope: Operation, result: TerrainNativePrepared, proposal: TerrainRuntime | null): TerrainDispatchResult {
    const valid = validateTerrainGame(result.candidate);
    if (!valid.valid) return { kind: 'invalid-candidate', issues: valid.issues };
    // Preserve the original helper phases. Reader-normalized checked.save is not
    // the proposal. Keep one isolated immutable candidate for all retry attempts.
    const candidate = createTerrainQuerySnapshot(result.candidate)!;
    const retained = freeze({ ...structuredClone(result), candidate }) as TerrainNativePrepared;
    const nextRuntime = save && proposal ? reconcileTerrainRuntime(save, candidate, proposal, retained) : createTerrainRuntime(candidate, session);
    const operation: Pending = { envelope, result: retained, candidate, runtime: nextRuntime };
    pending = operation; failed = false;
    let completed = false;
    const publish = (saved: TerrainGameSave) => {
      if (disposed || !active || pending !== operation || generation !== envelope.generation || session !== envelope.session || publishing) return;
      if (!validateTerrainGame(saved).valid || !sameTerrainSaveValue(saved, operation.candidate)) {
        diagnostic = [{ code: 'writer-candidate', path: 'writer', message: 'Writer confirmed a different or invalid candidate; reload authoritative storage before continuing.' }];
        invalidate('writer-mismatch'); return;
      }
      publishing = true;
      try {
        save = operation.candidate; runtime = operation.runtime; context = createTerrainRuntimeContext(save); revision++;
        if (envelope.restoring) { restorationRequired = false; rawRestore = null; initialRestoration = null; }
        failed = false; completed = true;
        // Retain the pending guard during notification, including reentrant code.
        try { notify(freeze({ id: envelope.id, session, generation, sequence: envelope.sequence, revision,
          family: envelope.family, save, runtime, result: operation.result })); }
        catch { diagnostic = [{ code: 'publication-listener', path: 'notify', message: 'Persistence succeeded, but a presentation listener threw. Do not retry the durable operation.' }]; }
      } finally {
        if (pending === operation) pending = null;
        publishing = false;
      }
    };
    try {
      const outcome = writer.commit(candidate, publish, () => {
        if (!disposed && active && pending === operation && generation === envelope.generation && session === envelope.session) failed = true;
      });
      if (pending === operation && (outcome === 'failed' || outcome === 'blocked')) failed = true;
    } catch { if (pending === operation) failed = true; }
    return { kind: completed ? 'published' : pending === operation ? failed ? 'failed' : 'pending' : 'paused', id: envelope.id };
  }
  function dispatch(envelope: TerrainCommandEnvelope): TerrainDispatchResult {
    const denied = consume(envelope); if (denied) return denied;
    preparing = true;
    try {
      // Copy mutable envelopes before retaining callbacks or diagnostics.
      const owned = freeze(structuredClone(envelope));
      const result = rawRestore && owned.operation.family === 'travel' && owned.operation.command.kind === 'restore'
        ? owned.operation.command.destination === 'saved' && initialRestoration ? initialRestoration
          : prepareTerrainTravelCommand(rawRestore, { ...owned.operation.command,
            guard: { session, sequence: owned.sequence, expected: rawRestore } }, session,
            initialRestoration!.candidate.gameplayContract, owned.sequence)
        : prepareNativeTerrainCommand(save!, owned.operation, session, owned.sequence);
      return isTerrainPrepared(result) ? commit({ ...owned, family: owned.operation.family,
        restoring: owned.operation.family === 'travel' && owned.operation.command.kind === 'restore' }, result, runtime) : result;
    } catch {
      return terrainDiagnostic('command-preparation', 'Malformed command or runtime proposal; no candidate was submitted.');
    } finally { preparing = false; }
  }
  function step(input: TerrainFrameInput): TerrainDispatchResult {
    if (gate() || paused || restorationRequired) return { kind: 'paused' };
    preparing = true;
    try {
      const proposal = stepTerrainRuntime(save!, runtime!, input, context!);
      if (!isTerrainPrepared(proposal.result)) {
        // Rejected contact can cancel wind-up; it does not publish a save/effect.
        runtime = freeze(proposal.runtime);
        return proposal.result.kind === 'unchanged' ? { kind: 'transient' } : proposal.result;
      }
      if (!Number.isSafeInteger(sequence + 1)) return terrainDiagnostic('sequence-exhausted', 'Start a new authoritative session.');
      const envelope: Operation = { id: `frame:${sequence}`, session, generation, sequence, family: proposal.family, restoring: false };
      // Frames share the same sequence and pending slot as explicit commands.
      if (seen.has(envelope.id)) return terrainDiagnostic('duplicate-command', 'Reserved frame command identity was already consumed.');
      seen.add(envelope.id); sequence++;
      return commit(envelope, proposal.result, proposal.runtime);
    } finally { preparing = false; }
  }
  function retry(): TerrainDispatchResult {
    if (!pending || disposed || !active || publishing || preparing) return blocked();
    const retained = pending;
    preparing = true;
    try {
      const result = writer.flush();
      if (pending === retained) failed = result === 'failed' || result === 'blocked';
    } catch { if (pending === retained) failed = true; }
    finally { preparing = false; }
    return { kind: pending === retained ? failed ? 'failed' : 'pending' : active ? 'published' : 'paused', id: retained.envelope.id };
  }
  function invalidate(_reason: 'reset' | 'reload' | 'lock-loss' | 'writer-mismatch') {
    generation++; active = false; pending = null; failed = false; restorationRequired = true;
    // Invalidate callbacks BEFORE invoking external writer cancellation.
    writer.block();
  }
  function load(value: unknown, newSession: string): TerrainNativeResult | { kind: 'loaded' } {
    if (disposed || active || publishing || preparing) return blocked();
    if (typeof newSession !== 'string' || !newSession.trim() || sessions.has(newSession))
      return terrainDiagnostic('session-reuse', 'Lock reacquisition/reset/reload requires a fresh session and an authoritative save read under that lock.');
    const inspected = inspectSource(value, newSession); if (inspected.kind !== 'accepted') return inspected;
    save = inspected.save; rawRestore = inspected.raw; initialRestoration = inspected.restoration;
    session = newSession; sessions.add(session); generation++; sequence = 0; revision++;
    runtime = save ? createTerrainRuntime(save, session) : null; context = save ? createTerrainRuntimeContext(save) : null;
    seen.clear(); diagnostic = []; restorationRequired = true; failed = false; paused = false; active = true;
    writer.enable(); return { kind: 'loaded' };
  }
  writer.enable();
  return { kind: 'ready' as const, coordinator: {
    snapshot: status, capture, dispatch, step, retry, invalidate, load,
    restore: (id: string, destination: 'saved' | 'museum' | 'camp' = 'saved') => dispatch(capture(id, { family: 'travel', command: { kind: 'restore', destination } })),
    pause(value: boolean) { paused = value; },
    activity(value: TerrainRuntime['activity']) {
      if (gate() || restorationRequired || !['none', 'cleaning', 'museum', 'map', 'storage'].includes(value)) return false;
      runtime = freeze({ ...runtime!, activity: value, player: { ...runtime!.player, swing: null, moving: false } }); return true;
    },
    dispose() { if (disposed) return; disposed = true; generation++; active = false; pending = null; writer.dispose(); },
  } };
}
export type TerrainCoordinator = Extract<ReturnType<typeof createTerrainCoordinator>, { kind: 'ready' }>['coordinator'];
