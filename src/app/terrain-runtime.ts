// Inactive simulation boundary. This module has no storage, UI or scene ownership.
import type { TerrainGameSave } from '../persistence/terrain-save.ts';
import { sameTerrainSaveValue } from '../persistence/terrain-save.ts';
import { freeze } from '../persistence/contracts/journey-v12.ts';
import { resolveTerrainRoom1 } from '../game/terrain-room1-adapter.ts';
import { resolvePlayerTerrainMovement, settleTerrainPlayerY } from '../game/terrain-movement.ts';
import type { TerrainPlayerPose } from '../game/terrain-movement.ts';
import { stepPlayerTerrainDigIntent } from '../game/terrain-player-digging.ts';
import type { PlayerTerrainSwing } from '../game/terrain-player-digging.ts';
import { stepTerrainHelperSimulation } from '../game/terrain-helper-simulation.ts';
import type { TerrainHelperRuntime } from '../game/terrain-helper-simulation.ts';
import { createTerrainVisitorRuntime, stepTerrainVisitorSimulation } from '../game/terrain-visitor-simulation.ts';
import type { TerrainVisitorRuntime } from '../game/terrain-visitor-simulation.ts';
import { terrainVisitorLayout, ROOM1_VISITOR_LAYOUT_V1 } from '../game/terrain-visitor-layout.ts';
import { terrainCampObstacles, stepTerrainSiteCompletion } from '../game/terrain-site-completion.ts';
import type { TerrainCleanupPop } from '../game/terrain-site-completion.ts';
import { resolveTerrainTravelSpawn } from '../game/terrain-travel.ts';
import { movePlayer, isWalkable, ROOM_BOUNDS, WALK_SPEED } from '../game/navigation.ts';
import type { Point } from '../game/navigation.ts';
import { isTerrainPrepared, prepareNativeTerrainCommand, terrainDiagnostic } from './terrain-commands.ts';
import type { TerrainNativeCommand, TerrainNativeResult, TerrainNativePrepared } from './terrain-commands.ts';

export type TerrainRuntime = {
  session: string;
  player: { position: TerrainPlayerPose; direction: Point; moving: boolean; supportY: number; swing: PlayerTerrainSwing | null };
  helper: TerrainHelperRuntime | null;
  visitors: TerrainVisitorRuntime;
  cleanup: TerrainCleanupPop | null;
  activity: 'none' | 'cleaning' | 'museum' | 'map' | 'storage';
};
export type TerrainFrameInput = { seconds: number; direction: Point };
export type TerrainRuntimeProposal = { family: TerrainNativeCommand['family']; result: TerrainNativeResult; runtime: TerrainRuntime };

// Owned by one published save/session. Resolving movement/layout here avoids
// whole-save validation and rebuilding support geometry on movement-only frames.
export function createTerrainRuntimeContext(save: TerrainGameSave) {
  const view = resolveTerrainRoom1(save)!;
  const movement = resolvePlayerTerrainMovement(save), museum = terrainVisitorLayout(view);
  const obstacles = save.room === 'museum' ? museum.obstacles : terrainCampObstacles(save.activeSiteId);
  const bounds = save.room === 'museum' ? museum.bounds : ROOM_BOUNDS;
  return { view, movement, obstacles, bounds, phase: view.completionPhase() };
}
type Context = ReturnType<typeof createTerrainRuntimeContext>;
function place(context: Context, position: Point, direction: Point) {
  const supportY = context.movement?.geometry.groundHeight(position) ?? 0;
  return { position: { x: position.x, z: position.z, y: settleTerrainPlayerY(supportY, 0, 0)! },
    supportY, direction: { ...direction }, moving: false, swing: null };
}
export function createTerrainRuntime(save: TerrainGameSave, session: string, seed = 1): TerrainRuntime {
  const context = createTerrainRuntimeContext(save);
  return freeze({ session, player: place(context, resolveTerrainTravelSpawn(save)!, { x: 0, z: -1 }), helper: null,
    visitors: createTerrainVisitorRuntime(save, session, save.gameplayContract, seed)!, cleanup: null, activity: 'none' as const });
}

// Reconcile only a successfully prepared candidate's dependent presentation.
// This result remains private until the coordinator's confirmed write callback.
export function reconcileTerrainRuntime(before: TerrainGameSave, after: TerrainGameSave, previous: TerrainRuntime,
  result: TerrainNativePrepared): TerrainRuntime {
  const runtime = structuredClone(previous), effects = result.effects, context = createTerrainRuntimeContext(after);
  if ('spawn' in effects && effects.spawn) {
    const fresh = createTerrainRuntime(after, previous.session, previous.visitors.randomState);
    return freeze({ ...fresh, player: place(context, effects.spawn, effects.direction) });
  }
  if (result.kind === 'lifecycle-prepared') {
    runtime.player = place(context, result.effects.position, previous.player.direction); runtime.cleanup = null;
  }
  if (!sameTerrainSaveValue(before.terrain, after.terrain) || !sameTerrainSaveValue(before.world, after.world)
    || !sameTerrainSaveValue(before.helpers.owned.map(h => [h.siteId, h.task?.id]), after.helpers.owned.map(h => [h.siteId, h.task?.id]))) {
    // Keep the pose, but force path selection against the next published geometry.
    if (runtime.helper) { runtime.helper.path = []; runtime.helper.taskId = 0; runtime.helper.workPoint = null; }
  }
  if (runtime.helper) {
    runtime.helper.pose.carrying = Object.values(after.custody).some(c => c.location === 'delivery');
    if (!after.helpers.owned[0]?.task) runtime.helper.pose.swing = null;
  }
  // Direct commands as well as simulation commands update paid/removal poses in
  // the same publication. New arrivals get their door pose on the next step.
  runtime.visitors.actors = runtime.visitors.actors.filter(a => after.visitors.visits.some(v => v.id === a.pose.id));
  for (const actor of runtime.visitors.actors) {
    const visit = after.visitors.visits.find(v => v.id === actor.pose.id)!;
    actor.pose.paid = visit.paid > 0;
    // Keep actor.paid false until the existing simulation installs its tour.
  }
  if (context.phase === 'cleanup' || context.phase === 'exit') { runtime.player.swing = null; runtime.activity = 'none'; }
  if ('kind' in effects && effects.kind === 'collect') runtime.activity = 'none';
  return freeze(runtime);
}

export function stepTerrainRuntime(save: TerrainGameSave, previous: TerrainRuntime, input: TerrainFrameInput,
  context = createTerrainRuntimeContext(save)): TerrainRuntimeProposal {
  const unchanged = (runtime = previous): TerrainRuntimeProposal => ({ family: 'player', result: { kind: 'unchanged' }, runtime });
  if (!input || !Number.isFinite(input.seconds) || input.seconds <= 0 || !input.direction
    || ![input.direction.x, input.direction.z].every(Number.isFinite) || Math.hypot(input.direction.x, input.direction.z) > 1 + 1e-9)
    return { family: 'player', result: terrainDiagnostic('frame-input', 'Use a finite positive delta and normalized direction.'), runtime: previous };
  if (previous.activity !== 'none') return unchanged();
  const seconds = Math.min(input.seconds, 0.05), runtime = structuredClone(previous), session = runtime.session;
  if (context.phase === 'cleanup' || context.phase === 'exit') {
    const step = stepTerrainSiteCompletion(save, runtime.player.position, seconds, runtime.cleanup, true, session);
    runtime.cleanup = step.pop; runtime.player.swing = null; runtime.player.direction = step.direction;
    runtime.player.moving = Math.hypot(step.position.x - runtime.player.position.x, step.position.z - runtime.player.position.z) > 0.0001;
    runtime.player.position = { ...runtime.player.position, ...step.position };
    runtime.player.supportY = context.movement?.geometry.groundHeight(step.position) ?? 0;
    runtime.player.position.y = settleTerrainPlayerY(runtime.player.supportY, runtime.player.position.y, seconds)!;
    return { family: 'completion', result: step.transaction, runtime: freeze(runtime) };
  }
  const oldPosition = runtime.player.position;
  if (context.movement) {
    const moved = context.movement.step(oldPosition, input.direction, seconds);
    if (!moved) return { family: 'player', result: terrainDiagnostic('player-position', 'Player pose must remain walkable.'), runtime: previous };
    runtime.player.position = moved.position; runtime.player.supportY = moved.supportY; runtime.player.moving = moved.moving;
  } else {
    if (!isWalkable(oldPosition, save.room, context.obstacles, context.bounds))
      runtime.player = place(context, resolveTerrainTravelSpawn(save)!, runtime.player.direction);
    const position = movePlayer(runtime.player.position, input.direction, seconds, save.room, context.obstacles, context.bounds,
      WALK_SPEED * context.view.effects.walk);
    runtime.player.position = { ...position, y: 0.04 }; runtime.player.supportY = 0;
    runtime.player.moving = Math.hypot(position.x - oldPosition.x, position.z - oldPosition.z) > 0.0001;
  }
  if (input.direction.x || input.direction.z) runtime.player.direction = { ...input.direction };
  const digInput = { position: { ...runtime.player.position }, direction: input.direction,
    moving: runtime.player.moving, enabled: true };
  const intent = stepPlayerTerrainDigIntent(save, digInput, seconds, runtime.player.swing, session);
  runtime.player.swing = intent.swing;
  if (intent.target) {
    const result = prepareNativeTerrainCommand(save, { family: 'player', command: { input: digInput, target: intent.target } }, session, 0);
    if (!isTerrainPrepared(result)) runtime.player.swing = null;
    // Even a rejected player contact owns this frame; no helper completion runs.
    return { family: 'player', result, runtime: freeze(runtime) };
  }
  if (save.helpers.owned.length && save.room === 'excavation') {
    const step = stepTerrainHelperSimulation(save, runtime.helper, seconds, true, session);
    runtime.helper = step.runtime;
    if (step.transaction.kind !== 'unchanged') return { family: 'helper', result: step.transaction, runtime: freeze(runtime) };
  }
  if (save.room === 'museum') {
    const horizontalPosition = { x: runtime.player.position.x, z: runtime.player.position.z };
    // Conservative broad phase only; the command owns exact segment/radius rules.
    const cash = ROOM1_VISITOR_LAYOUT_V1.cash;
    const reach = cash.pickupRadius + Math.hypot(runtime.player.position.x - oldPosition.x, runtime.player.position.z - oldPosition.z);
    if (save.pendingTicketRevenue > 0 && Math.hypot(oldPosition.x - cash.x, oldPosition.z - cash.z) <= reach) {
      const result = prepareNativeTerrainCommand(save, { family: 'visitor', command: { kind: 'collect-cash',
        position: horizontalPosition, previous: { x: oldPosition.x, z: oldPosition.z } } }, session, 0);
      if (isTerrainPrepared(result)) return { family: 'visitor', result, runtime: freeze(runtime) };
    }
    const step = stepTerrainVisitorSimulation(save, runtime.visitors,
      { session, enabled: true, pending: false, player: horizontalPosition, seconds }, save.gameplayContract);
    if (step.kind === 'rejected') return { family: 'visitor', result: step, runtime: previous };
    runtime.visitors = step.runtime;
    if (step.kind === 'prepared') return { family: 'visitor', result: step.transaction, runtime: freeze(runtime) };
  }
  return unchanged(freeze(runtime));
}
