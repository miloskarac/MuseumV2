import type { TerrainCommitPort } from '../app/terrain-coordinator.ts';
import type { TerrainGameSave } from '../persistence/terrain-save.ts';

export type QaWriteMode = 'success' | 'fail' | 'delay';
// One private, volatile slot per harness. This does not test browser durability
// or lock ownership. block/dispose cancel pending work before another session.
export function createQaMemoryWriter() {
  let enabled = false, disposed = false, mode: QaWriteMode = 'success';
  let saved: TerrainGameSave | null = null, attempts = 0, writes = 0;
  let pending: { candidate: TerrainGameSave; publish: (s: TerrainGameSave) => void; failed?: () => void } | null = null;
  function flush(): ReturnType<TerrainCommitPort['flush']> {
    if (!enabled || disposed) return 'blocked';
    if (!pending) return 'idle';
    attempts++;
    if (mode === 'fail') { pending.failed?.(); return 'failed'; }
    if (mode === 'delay') return 'pending';
    const completed = pending; pending = null;
    saved = structuredClone(completed.candidate); writes++;
    completed.publish(structuredClone(saved)); return 'saved';
  }
  const port: TerrainCommitPort = {
    enable() { if (!disposed) enabled = true; },
    commit(candidate, publish, failed) {
      if (!enabled || disposed || pending) return 'blocked';
      pending = { candidate, publish, failed }; return flush();
    }, flush,
    block() { enabled = false; pending = null; },
    dispose() { disposed = true; enabled = false; pending = null; saved = null; },
  };
  return { port,
    setMode(value: QaWriteMode) { mode = value; },
    complete() { mode = 'success'; return flush(); },
    read: () => saved ? structuredClone(saved) : null,
    inspect: () => ({ mode, attempts, writes, pending: pending?.candidate ?? null, disposed }),
  };
}
