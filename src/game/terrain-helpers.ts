// Inactive helper commands. Work remains private until one authorized completion.
import { activeTerrainLayer, applyTerrainDamage, exposedTerrainBlock, remainingTerrainDurability, resolveTerrainColumn } from './terrain.ts';
import type { TerrainBlockIdentity, ColumnTerrainState } from './terrain.ts';
import { resolveRoom1TerrainGeometry } from './terrain-room1-adapter.ts';
import { createTerrainMovement } from './terrain-movement.ts';
import { finiteTerrainPoint } from './terrain-geometry.ts';
import type { Point } from './navigation.ts';
import { validateTerrainGame, sameTerrainSaveValue } from '../persistence/terrain-save.ts';
import type { TerrainGameSave, TerrainHelper, TerrainSaveIssue } from '../persistence/terrain-save.ts';
import { ROOM1_PLAY_V1 } from '../persistence/contracts/room1-play-v1.ts';
import { freeze } from '../persistence/contracts/journey-v12.ts';
import { prepareTerrainFossilCommand } from './terrain-fossils.ts';
import { finishTerrainExcavation } from './terrain-transactions.ts';
import type { TerrainTransactionResult } from './terrain-transactions.ts';

export function resolveTerrainHelper(value: unknown) {
  const resolved = resolveRoom1TerrainGeometry(value);
  if (!resolved) return null;
  const source = structuredClone(value as TerrainGameSave), helper = source.helpers.owned[0] ?? null;
  const { view, site, terrain, geometry } = resolved, movement = createTerrainMovement(geometry)!;
  const active = !!helper && source.room === 'excavation' && source.world.location.kind === 'site-pit'
    && source.world.location.siteId === site.id && helper.siteId === site.id && view.siteAccess(site.id).owned
    && !source.closedSites.includes(site.id) && view.completionPhase() === null;
  const carried = Object.keys(source.custody).filter(id => source.custody[id].location === 'delivery');
  const eligible = (id: string) => active && !carried.length && exposedTerrainBlock(terrain, id)?.layer === activeTerrainLayer(terrain);
  const canReach = (id: string, position: Point) => eligible(id) && movement.walkable(position) && geometry.withinReach(id, position);
  return { source, helper, ...resolved, active, carried, eligible, canReach, walkable: movement.walkable,
    storage: { x: site.interaction.x + 1.5 - 0.7, z: site.interaction.z + 0.2 } };
}

type HelperGuard = { session: string; expected: TerrainHelper };
export type TerrainHelperCommand = HelperGuard & (
  | { kind: 'start'; target: TerrainBlockIdentity; expectedColumn: ColumnTerrainState; nextTask: number }
  | { kind: 'work'; position: Point; seconds: number }
  | { kind: 'pause' | 'cancel' | 'depart' }
  | { kind: 'assign'; siteId: string | null }
  | { kind: 'deposit'; position: Point; deliveryIds: string[] }
);
export type TerrainHelperResult = TerrainTransactionResult
  | { kind: 'unchanged' }
  | { kind: 'helper-prepared'; candidate: TerrainGameSave;
      effects: { kind: TerrainHelperCommand['kind']; taskId: number | null; settledDeliveries: string[]; discardedPrivateWork: number } };

export function prepareTerrainHelperCommand(value: unknown, command: TerrainHelperCommand, session: string): TerrainHelperResult {
  const fail = (code: string, path: string, message: string): TerrainHelperResult => ({ kind: 'rejected', issues: [{ code, path, message }] });
  const checked = validateTerrainGame(value);
  if (checked.valid === false) return { kind: 'invalid-source', issues: checked.issues };
  const c = resolveTerrainHelper(value);
  if (!c?.helper) return fail('helper-unowned', 'helpers', 'No helper is owned.');
  if (typeof session !== 'string' || !session.trim() || command?.session !== session)
    return fail('helper-session', 'command.session', 'The current helper session is required.');
  const helper = c.helper, task = helper.task;
  if (!sameTerrainSaveValue(command.expected, helper)) return fail('stale-helper-command', 'command.expected', 'Helper/task state changed; do not apply or replay stale work.');
  let candidate = c.source, settledDeliveries: string[] = [], discardedPrivateWork = 0;
  let updated = helper;
  switch (command.kind) {
    case 'start': {
      const target = command.target;
      if (!target || task || !c.active || !c.eligible(target.columnId) || target.siteId !== c.site.id
        || target.contractRevision !== c.terrain.contract.revision || target.layer !== activeTerrainLayer(c.terrain)
        || !sameTerrainSaveValue(resolveTerrainColumn(c.terrain, target.columnId), command.expectedColumn)
        || command.nextTask !== candidate.helpers.nextTask || !Number.isSafeInteger(command.nextTask + 1))
        return fail('helper-start', 'command.target', 'The exact open active-layer target, idle helper and next task identity are required.');
      const required = remainingTerrainDurability(c.terrain, target.columnId)! / ROOM1_PLAY_V1.helper.workPerSwing * ROOM1_PLAY_V1.helper.swingSeconds;
      updated = { ...helper, phase: 'paused', task: { id: command.nextTask, target: { ...target }, start: { ...command.expectedColumn }, work: 0, required } };
      candidate.helpers.nextTask++;
      break;
    }
    case 'work': {
      if (!task || !c.active || !Number.isFinite(command.seconds) || command.seconds <= 0 || !finiteTerrainPoint(command.position))
        return fail('helper-work', 'command', 'An active exact task, finite position and positive frame time are required.');
      if (!c.canReach(task.target.columnId, command.position)) { updated = { ...helper, phase: 'paused' }; break; }
      const work = Math.min(task.required, task.work + Math.min(command.seconds, 0.05) * c.view.effects.helper);
      if (work + 1e-9 < task.required) { updated = { ...helper, phase: 'digging', task: { ...task, work } }; break; }
      // Remaining durability is authority input, never a helper-only column/end formula.
      const result = applyTerrainDamage(c.terrain, { target: task.target, expected: task.start,
        damage: remainingTerrainDurability(c.terrain, task.target.columnId)! });
      if (!result.removedBlock) return fail('stale-helper-target', 'helpers.owned.0.task', 'The original block is no longer eligible; no stale damage is applied.');
      return finishTerrainExcavation(candidate, { kind: 'applied', target: { session, block: task.target, expected: task.start },
        before: task.start, ...result }, session, { helperId: helper.id, taskId: task.id });
    }
    case 'pause': updated = { ...helper, phase: task ? 'paused' : 'idle' }; break;
    case 'cancel': updated = { ...helper, phase: 'idle', task: null }; discardedPrivateWork = task?.work ?? 0; break;
    case 'assign':
      if (helper.siteId === command.siteId) return { kind: 'unchanged' };
      if (!c.view.canAssignHelper(command.siteId)) return fail('helper-assignment', 'command.siteId', 'The site must be owned and travel/progression must permit assignment.');
      updated = { ...helper, siteId: command.siteId, task: null, phase: 'idle' }; discardedPrivateWork = task?.work ?? 0;
      break;
    case 'depart': updated = { ...helper, phase: task ? 'paused' : 'idle' }; break;
    case 'deposit':
      if (!c.active || task || !finiteTerrainPoint(command.position) || !c.walkable(command.position)
        || Math.hypot(command.position.x - c.storage.x, command.position.z - c.storage.z) > 0.03
        || !sameTerrainSaveValue(command.deliveryIds, c.carried)
        || c.carried.some(id => candidate.custody[id].siteId !== c.site.id))
        return fail('helper-deposit', 'command', 'The exact delivery must reach its source-site box by the helper route.');
      break;
    default: return fail('helper-command', 'command.kind', 'Unknown helper command.');
  }
  if (['assign', 'depart', 'deposit'].includes(command.kind) && c.carried.length) {
    const settlement = prepareTerrainFossilCommand(candidate, { kind: 'settle-deliveries', helperId: helper.id,
      reason: command.kind === 'assign' ? 'assignment-change' : 'travel' });
    if (settlement.kind !== 'prepared') return { kind: 'blocked', issues: [{ code: 'helper-delivery', path: 'custody', message: 'Delivery settlement could not be prepared.' }] };
    candidate = structuredClone(settlement.candidate); settledDeliveries = settlement.effects.ids;
  }
  candidate.helpers = { ...candidate.helpers, owned: candidate.helpers.owned.map(h => h.id === helper.id ? updated : h) };
  if (sameTerrainSaveValue(value, candidate)) return { kind: 'unchanged' };
  const valid = validateTerrainGame(candidate);
  if (valid.valid === false) return { kind: 'blocked', issues: valid.issues as TerrainSaveIssue[] };
  return freeze({ kind: 'helper-prepared' as const, candidate,
    effects: { kind: command.kind, taskId: updated.task?.id ?? task?.id ?? null, settledDeliveries, discardedPrivateWork } });
}
