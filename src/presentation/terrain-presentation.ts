// Inactive adapter for coordinator.snapshot() and its confirmed notify callback.
// It never accepts pending candidates from command preparers as scene state.
import { createTerrainPresentationCache } from './terrain-views.ts';
import { freeze } from '../persistence/contracts/journey-v12.ts';
import { sameTerrainSaveValue } from '../persistence/terrain-save.ts';
import type { TerrainRuntime } from '../app/terrain-runtime.ts';
import type { TerrainPublication } from '../app/terrain-coordinator.ts';
import type { ImmutableView } from './terrain-views.ts';

export interface TerrainPublishedPresentationInput {
  readonly save: unknown;
  readonly runtime: TerrainRuntime | null;
  readonly session: string;
  readonly generation: number;
  readonly revision: number;
  readonly state: 'ready' | 'restoring' | 'pending' | 'failed' | 'blocked' | 'disposed';
  readonly paused: boolean;
  readonly restorationRequired: boolean;
}

export function createTerrainPresentationReader() {
  const cache = createTerrainPresentationCache();
  return { read(published: TerrainPublishedPresentationInput) {
    if (!published.save) return { kind: 'unavailable' as const, state: published.state };
    const durable = cache.read(published.save, published.session);
    if (durable.kind !== 'ready') return durable;
    const view = durable.view, runtime = published.runtime;
    if (runtime && (runtime.session !== published.session || runtime.visitors.session !== published.session
      || runtime.helper && runtime.helper.session !== published.session
      || runtime.player.swing && runtime.player.swing.target.session !== published.session
      || runtime.cleanup && runtime.cleanup.session !== published.session))
      return { kind: 'invalid-runtime' as const, issues: [{ code: 'runtime-session', path: 'runtime', message: 'Discard runtime from another session.' }] };
    // This input is the coordinator's published runtime, not a simulation
    // proposal. Durable payment/custody still wins over cosmetic pose flags.
    const transient = runtime ? {
      player: structuredClone(runtime.player),
      support: view.playerAt(runtime.player.position),
      swingTarget: runtime.player.swing ? structuredClone(runtime.player.swing.target) : null,
      helpers: view.helpers.flatMap(h => runtime.helper && runtime.helper.siteId === h.siteId
        ? [{ id: h.id, pose: { ...structuredClone(runtime.helper.pose), carrying: h.carriedFindIds.length > 0 },
          taskId: h.task?.id ?? null }] : []),
      visitors: runtime.visitors.actors.flatMap(actor => {
        const visit = view.visitors.visits.find(v => v.id === actor.pose.id);
        return visit ? [{ ...structuredClone(actor.pose), paid: visit.paid > 0 }] : [];
      }),
      cleanup: runtime.cleanup ? structuredClone(runtime.cleanup) : null,
      activity: runtime.activity,
    } : null;
    return Object.freeze({ kind: 'ready' as const, view,
      transient: freeze(transient) as ImmutableView<typeof transient>,
      publication: Object.freeze({ session: published.session, generation: published.generation, revision: published.revision }),
      interactionEnabled: published.state === 'ready' && !published.paused && !published.restorationRequired,
      state: published.state });
  }, clear: cache.clear };
}

// Construct once per active session/generation at the current published revision.
// Feed ONLY the coordinator's confirmed notify events. Rebuild/read never emits
// effects; retaining this cursor across view rebuilds prevents repeat ceremonies.
// This is an integration protocol, not proof that an arbitrary caller did I/O.
export function createTerrainCommittedEffectCursor(session: string, generation: number, publishedRevision: number) {
  if (!session.trim() || !Number.isSafeInteger(generation) || generation < 1
    || !Number.isSafeInteger(publishedRevision) || publishedRevision < 0) throw Error('Invalid publication cursor');
  let revision = publishedRevision;
  return { consume(publication: TerrainPublication) {
    if (publication.session !== session || publication.generation !== generation
      || !Number.isSafeInteger(publication.revision) || publication.revision <= revision
      || publication.runtime.session !== session
      || !sameTerrainSaveValue(publication.save, publication.result.candidate)) return null;
    revision = publication.revision;
    return freeze({ id: publication.id, session, generation, revision, family: publication.family,
      effects: structuredClone(publication.result.effects) }) as ImmutableView<{
        id: string; session: string; generation: number; revision: number;
        family: TerrainPublication['family']; effects: TerrainPublication['result']['effects'];
      }>;
  } };
}
