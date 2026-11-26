import { createTerrainCoordinator } from '../app/terrain-coordinator.ts';
import type { TerrainPublication } from '../app/terrain-coordinator.ts';
import type { TerrainNativeCommand } from '../app/terrain-commands.ts';
import type { TerrainFrameInput, TerrainRuntime } from '../app/terrain-runtime.ts';
import { createTerrainPresentationReader } from '../presentation/terrain-presentation.ts';
import type { createNativeTerrainScene } from '../presentation/terrain-scene.ts';
import { createQaTerrainFixture } from './terrain-fixtures.ts';
import type { QaFixtureId } from './terrain-fixtures.ts';
import { createQaMemoryWriter } from './terrain-memory.ts';
import { inspectTerrainSpatial } from './terrain-spatial-diagnostics.ts';

type ScenePort = Pick<ReturnType<typeof createNativeTerrainScene>, 'applyPublished' | 'applyRuntime' | 'consumeConfirmed' | 'dispose'>;
export function createQaTerrainController(scene: ScenePort, fixture: QaFixtureId = 'first') {
  const writer = createQaMemoryWriter(), reader = createTerrainPresentationReader();
  let sessions = 1, commands = 0, disposed = false, notifications: TerrainPublication[] = [];
  const created = createTerrainCoordinator(createQaTerrainFixture(fixture), `qa-memory-${sessions}`, writer.port, e => notifications.push(e));
  if (created.kind !== 'ready') throw Error(JSON.stringify(created));
  const coordinator = created.coordinator;
  let last: unknown = null, effects = 0;
  let lastAction: unknown = null, lastPlayerContact: unknown = null;
  function refresh(seconds = 0) {
    const frame = reader.read(coordinator.snapshot());
    if (frame.kind === 'ready' && !disposed) {
      const applied = scene.applyPublished(frame);
      if (applied.kind === 'rejected') throw Error(applied.reason);
      if (frame.transient) scene.applyRuntime(frame.transient, frame.publication, seconds);
      // notify runs within the coordinator's publication guard. Drain only after
      // dispatch/step returns and the reader exposes the final published state.
      const events = notifications; notifications = [];
      for (const event of events) if (scene.consumeConfirmed(event).kind === 'applied') effects++;
    }
    return frame;
  }
  refresh(); // Seed the scene cursor before the initial restoration publication.
  last = coordinator.restore(`qa-${++commands}`); refresh();
  function reset(id: QaFixtureId, reload = false) {
    if (disposed) return;
    const source = reload ? writer.read() : createQaTerrainFixture(id);
    if (!source) return;
    coordinator.invalidate(reload ? 'reload' : 'reset'); notifications = []; reader.clear();
    lastAction = null; lastPlayerContact = null;
    writer.setMode('success');
    last = coordinator.load(source, `qa-memory-${++sessions}`);
    refresh(); last = coordinator.restore(`qa-${++commands}`); refresh();
  }
  return { writer, snapshot: coordinator.snapshot, refresh,
    inspect: () => ({ last, effects, disposed, lastAction, lastPlayerContact }),
    step(input: TerrainFrameInput) { if (disposed) return;
      const before = coordinator.snapshot(), result = coordinator.step(input), after = coordinator.snapshot();
      if (result.kind !== 'transient' && result.kind !== 'paused') last = result;
      const swing = before.runtime?.player.swing;
      if (swing && !swing.contacted && result.kind !== 'transient' && result.kind !== 'paused' && after.runtime) {
        lastPlayerContact = structuredClone({ result, contactElapsed: after.runtime.player.swing?.elapsed ?? null,
          revisionBefore: before.revision, revisionAfter: after.revision,
          spatial: inspectTerrainSpatial(before.save!, { ...after.runtime, player: { ...after.runtime.player, swing } }) });
      }
      return refresh(input.seconds); },
    send(operation: TerrainNativeCommand) { if (disposed) return;
      const before = coordinator.snapshot();
      last = coordinator.dispatch(coordinator.capture(`qa-${++commands}`, operation));
      const after = coordinator.snapshot();
      lastAction = structuredClone({ operation, result: last, walletBefore: before.save?.economy.coins,
        walletAfter: after.save?.economy.coins, receiptsAfter: after.save?.upgrades.owned,
        revisionBefore: before.revision, revisionAfter: after.revision });
      return refresh(); },
    retry() { if (disposed) return; last = coordinator.retry(); return refresh(); },
    complete() { if (disposed) return; last = writer.complete(); return refresh(); },
    pause(value: boolean) { coordinator.pause(value); return refresh(); },
    activity(value: TerrainRuntime['activity']) { const accepted = coordinator.activity(value); refresh(); return accepted; },
    reset: (id: QaFixtureId) => reset(id), reload: () => reset(fixture, true),
    dispose() { if (disposed) return; disposed = true; notifications = []; coordinator.dispose(); reader.clear(); scene.dispose(); },
  };
}
