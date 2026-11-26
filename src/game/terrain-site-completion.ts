// Inactive lifecycle transactions. Durable phase is derived from recovery,
// terrain, room/location and closedSites; pop clocks/positions are never saved.
import { activeTerrainLayer, applyTerrainDamage, remainingTerrainDurability, resolveTerrainColumn, validSiteTerrainState } from './terrain.ts';
import type { SiteTerrainState, TerrainBlockIdentity, ColumnTerrainState } from './terrain.ts';
import { validateTerrainGame, sameTerrainSaveValue } from '../persistence/terrain-save.ts';
import type { TerrainGameSave, TerrainSaveIssue } from '../persistence/terrain-save.ts';
import { resolveRoom1TerrainGeometry } from './terrain-room1-adapter.ts';
import { finishTerrainExcavation } from './terrain-transactions.ts';
import type { TerrainTransactionResult } from './terrain-transactions.ts';
import { finiteTerrainPoint } from './terrain-geometry.ts';
import { createTerrainMovement } from './terrain-movement.ts';
import { footprint, isWalkable, movePlayer, ROOM_BOUNDS } from './navigation.ts';
import type { Point } from './navigation.ts';
import { freeze } from '../persistence/contracts/journey-v12.ts';

// Captured schema-26 lifecycle presentation constants. Do not read live site
// selectors or alter historical save/content contracts for this new adapter.
export const ROOM1_COMPLETION_V1 = freeze({ cleanupSeconds: 0.32, walkSpeed: 3.4,
  entrances: { 'courtyard-dig': { x: -4.5, z: -0.45 }, 'eryops-dig': { x: 0, z: -1.45 } } as Record<string, Point>,
  campObstacles: [{ x: -4.5, z: 1.6 }, { x: 0, z: 0.6 }, { x: 4.5, z: -2.5 }].map(p => footprint({ ...p, width: 2.8, depth: 2.4 })) });

// Each native camp renders only its own plot. The archived all-plots layout
// above also includes a future plot, invisible in either current camp.
export function terrainCampObstacles(siteId: string) {
  const index = Object.keys(ROOM1_COMPLETION_V1.entrances).indexOf(siteId);
  return index < 0 ? [] : [ROOM1_COMPLETION_V1.campObstacles[index]];
}

export type TerrainCleanupBlock = { block: TerrainBlockIdentity; expected: ColumnTerrainState };
// Contract-order selection is deterministic even for sparse/historical uneven
// columns. These terrain-only primitives also support explicit deeper contracts.
export function selectTerrainCleanupBlock(terrain: SiteTerrainState): TerrainCleanupBlock | null {
  if (!validSiteTerrainState(terrain)) return null;
  const layer = activeTerrainLayer(terrain); if (layer === null) return null;
  const columnId = terrain.contract.columnIds.find(id => resolveTerrainColumn(terrain, id)!.completedLayers === layer)!;
  return freeze({ block: { siteId: terrain.contract.siteId, contractRevision: terrain.contract.revision, columnId, layer },
    expected: { ...resolveTerrainColumn(terrain, columnId)! } });
}
export function applyTerrainCleanupBlock(terrain: SiteTerrainState, target: TerrainCleanupBlock) {
  const selected = selectTerrainCleanupBlock(terrain);
  if (!selected || !sameTerrainSaveValue(selected, target)) return null;
  const hit = applyTerrainDamage(terrain, { target: selected.block, expected: selected.expected,
    damage: remainingTerrainDurability(terrain, selected.block.columnId)! });
  return hit.removedBlock ? hit : null;
}

export function resolveTerrainSiteCompletion(value: unknown) {
  const c = resolveRoom1TerrainGeometry(value); if (!c) return null;
  const save = value as TerrainGameSave, location = save.world.location, entrance = ROOM1_COMPLETION_V1.entrances[c.site.id];
  if (!entrance) return null;
  const accessible = c.view.siteAccess(c.site.id).owned && location.kind !== 'hub' && location.siteId === c.site.id
    && (save.room === 'excavation' && location.kind === 'site-pit' || save.room === 'outdoors' && location.kind === 'site-camp');
  const phase = accessible ? c.view.completionPhase() : null;
  const movement = createTerrainMovement(c.geometry)!;
  return { ...c, phase, entrance, front: { x: entrance.x, z: entrance.z - 1.15 }, movement,
    target: phase === 'cleanup' ? selectTerrainCleanupBlock(c.terrain) : null };
}

type Guard = { session: string; siteId: string };
export type TerrainCompletionCommand = Guard & (
  | { kind: 'begin' }
  | { kind: 'advance'; target: TerrainCleanupBlock }
  | { kind: 'exit-pit' | 'close'; position: Point }
);
export type TerrainCompletionResult = TerrainTransactionResult
  | { kind: 'ready'; phase: 'cleanup' | 'exit'; target: TerrainCleanupBlock | null }
  | { kind: 'unchanged' }
  | { kind: 'lifecycle-prepared'; candidate: TerrainGameSave;
      effects: { kind: 'exit-pit' | 'close'; session: string; siteId: string; position: Point }; pendingDependencies: TerrainSaveIssue[] };

export function prepareTerrainSiteCompletion(value: unknown, command: TerrainCompletionCommand, session: string): TerrainCompletionResult {
  const fail = (code: string, path: string, message: string): TerrainCompletionResult => ({ kind: 'rejected', issues: [{ code, path, message }] });
  const checked = validateTerrainGame(value);
  if (checked.valid === false) return { kind: 'invalid-source', issues: checked.issues };
  if (typeof session !== 'string' || !session.trim() || command?.session !== session)
    return fail('completion-session', 'command.session', 'Use the current session; discard old lifecycle proposals after reset or restore.');
  const c = resolveTerrainSiteCompletion(value), source = structuredClone(value as TerrainGameSave);
  if (!c || command.siteId !== c.site.id || !['cleanup', 'exit'].includes(c.phase ?? ''))
    return fail('completion-ineligible', 'command.siteId', 'The active owned open site must have all required fossils recovered; closed or inaccessible sites cannot resume completion.');
  if (command.kind === 'begin') return freeze({ kind: 'ready' as const, phase: c.phase as 'cleanup' | 'exit', target: c.target });
  if (command.kind === 'advance') {
    if (c.phase !== 'cleanup' || !sameTerrainSaveValue(c.target, command.target))
      return fail('stale-cleanup-target', 'command.target', 'Re-select the exact first remaining block of the global active layer; never redirect a stale pop.');
    const hit = applyTerrainCleanupBlock(c.terrain, command.target);
    if (!hit) return fail('cleanup-authority', 'command.target', 'The original cleanup block is no longer eligible.');
    return finishTerrainExcavation(source, { kind: 'applied', target: { session, ...command.target },
      before: command.target.expected, ...hit }, session, undefined, 'cleanup');
  }
  if (command.kind !== 'exit-pit' && command.kind !== 'close') return fail('completion-command', 'command.kind', 'Unknown lifecycle command.');
  if (c.phase !== 'exit' || !finiteTerrainPoint(command.position))
    return fail('exit-ineligible', 'command.position', 'Terrain must be exhausted and the exit position must be finite.');
  const exiting = command.kind === 'exit-pit', destination = exiting ? c.site.interaction : c.front;
  if (source.room !== (exiting ? 'excavation' : 'outdoors')
    || (exiting ? !c.movement.walkable(command.position) : !isWalkable(command.position, 'outdoors', terrainCampObstacles(c.site.id), ROOM_BOUNDS))
    || Math.hypot(command.position.x - destination.x, command.position.z - destination.z) > 0.001)
    return fail('exit-position', 'command.position', 'Reach the pit ladder exit first, then the camp front; closure cannot skip either durable room phase.');
  if (exiting) {
    source.room = 'outdoors'; source.world.location = { kind: 'site-camp', siteId: c.site.id };
  } else source.closedSites.push(c.site.id);
  const valid = validateTerrainGame(source);
  if (valid.valid === false) return { kind: 'blocked', issues: valid.issues };
  return freeze({ kind: 'lifecycle-prepared' as const, candidate: source,
    effects: { kind: command.kind, session, siteId: c.site.id, position: exiting ? c.entrance : c.front }, pendingDependencies: [{
      code: 'completion-application-transition', path: 'world.location',
      message: 'Persist room/location/closure together, then publish spawn and scene effects. Application routing remains inactive.' }] });
}

export type TerrainCleanupPop = { session: string; target: TerrainCleanupBlock; elapsed: number };
// Pure pacing/exit proposal. Publish position/pop only with a successful changed
// candidate; a failed write must retry that candidate, not execute another step.
export function stepTerrainSiteCompletion(value: unknown, position: Point, seconds: number, pop: TerrainCleanupPop | null,
  enabled: boolean, session: string) {
  const still = { position: { ...position }, pop, direction: { x: 0, z: 0 }, transaction: { kind: 'unchanged' } as TerrainCompletionResult };
  if (!enabled || !Number.isFinite(seconds) || seconds <= 0) return still;
  const c = resolveTerrainSiteCompletion(value);
  if (!c) return { ...still, pop: null, transaction: { kind: 'rejected', issues: [{ code: 'completion-context', path: '$', message: 'A valid native completion context is required.' }] } as TerrainCompletionResult };
  if (typeof session !== 'string' || !session.trim() || !['cleanup', 'exit'].includes(c.phase ?? '')) return { ...still, pop: null,
    transaction: prepareTerrainSiteCompletion(value, { kind: 'begin', siteId: c.site.id, session }, session) };
  const dt = Math.min(seconds, 0.05);
  if (c.phase === 'cleanup') {
    const retained = pop?.session === session && sameTerrainSaveValue(pop.target, c.target)
      && Number.isFinite(pop.elapsed) && pop.elapsed >= 0 && pop.elapsed < ROOM1_COMPLETION_V1.cleanupSeconds ? pop.elapsed : 0;
    const elapsed = Math.min(ROOM1_COMPLETION_V1.cleanupSeconds, retained + dt);
    if (elapsed < ROOM1_COMPLETION_V1.cleanupSeconds - 1e-9) return freeze({ ...still, pop: { session, target: c.target!, elapsed } });
    return freeze({ ...still, pop: null, transaction: prepareTerrainSiteCompletion(value,
      { kind: 'advance', session, siteId: c.site.id, target: c.target! }, session) });
  }
  if (!finiteTerrainPoint(position)) return { ...still, pop: null };
  const source = value as TerrainGameSave, inPit = source.room === 'excavation';
  const ladder = { x: c.site.interaction.x, z: c.geometry.pitBounds.maxZ - 0.6 };
  const aligned = Math.abs(position.x - ladder.x) < 0.1 && position.z >= ladder.z - 0.05;
  const target = inPit ? aligned || position.z >= c.site.interaction.z - 0.1 ? c.site.interaction : ladder : c.front;
  const distance = Math.hypot(target.x - position.x, target.z - position.z);
  const direction = distance ? { x: (target.x - position.x) / distance, z: (target.z - position.z) / distance } : { x: 0, z: 0 };
  const duration = Math.min(dt, distance / ROOM1_COMPLETION_V1.walkSpeed);
  const moved = inPit ? c.movement.step({ ...position, y: 0 }, direction, duration)?.position
    : isWalkable(position, 'outdoors', terrainCampObstacles(c.site.id), ROOM_BOUNDS)
      ? movePlayer(position, direction, duration, 'outdoors', terrainCampObstacles(c.site.id), ROOM_BOUNDS, ROOM1_COMPLETION_V1.walkSpeed) : null;
  if (!moved) return { ...still, pop: null };
  const nextPosition = { x: moved.x, z: moved.z }, next = { ...still, position: nextPosition, direction, pop: null };
  if (Math.hypot(nextPosition.x - target.x, nextPosition.z - target.z) > 0.001 || inPit && target === ladder) return freeze(next);
  const transaction = prepareTerrainSiteCompletion(value, { kind: inPit ? 'exit-pit' : 'close', session, siteId: c.site.id, position: nextPosition }, session);
  return freeze({ ...next, transaction, position: transaction.kind === 'lifecycle-prepared' ? transaction.effects.position : nextPosition });
}
