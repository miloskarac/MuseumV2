// Inactive pure orchestration. Publish proposed runtime with a saved candidate;
// failed writes retain both previous runtime and state, then retry the committer.
import { resolveTerrainHelper, prepareTerrainHelperCommand } from './terrain-helpers.ts';
import type { TerrainHelperResult } from './terrain-helpers.ts';
import type { Point } from './navigation.ts';
import type { HelperPose } from './helper-simulation.ts';
import { finiteTerrainPoint } from './terrain-geometry.ts';
import { activeTerrainLayer, resolveTerrainColumn } from './terrain.ts';
import { ROOM1_PLAY_V1 } from '../persistence/contracts/room1-play-v1.ts';
import { freeze } from '../persistence/contracts/journey-v12.ts';
import { preparePlayerTerrainTransaction } from './terrain-transactions.ts';
import type { PlayerTerrainTransactionCommand } from './terrain-transactions.ts';

type Context = NonNullable<ReturnType<typeof resolveTerrainHelper>>;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
export function terrainHelperPath(c: Context, from: Point, target: Point): Point[] {
  if (!finiteTerrainPoint(from) || !finiteTerrainPoint(target) || !c.walkable(from) || !c.walkable(target)) return [];
  const clear = (a: Point, b: Point) => {
    const steps = Math.max(1, Math.ceil(distance(a, b) / 0.04));
    for (let i = 0; i <= steps; i++) if (!c.walkable({ x: a.x + (b.x - a.x) * i / steps, z: a.z + (b.z - a.z) * i / steps })) return false;
    return true;
  };
  if (clear(from, target)) return [{ x: target.x, z: target.z }];
  const nodes = [from, c.site.interaction, ...c.site.cells, target], end = nodes.length - 1;
  const queue = [0], previous = new Map<number, number>([[0, -1]]);
  for (let n = 0; n < queue.length && !previous.has(end); n++) for (let i = 1; i < nodes.length; i++) {
    const current = queue[n]; if (previous.has(i) || !clear(nodes[current], nodes[i])) continue;
    previous.set(i, current); queue.push(i);
  }
  if (!previous.has(end)) return [];
  const path: Point[] = []; let index = end;
  while (index > 0) { path.unshift({ x: nodes[index].x, z: nodes[index].z }); index = previous.get(index)!; }
  return path;
}
export function terrainHelperWorkRoute(c: Context, from: Point, columnId: string) {
  const cell = c.site.cells.find(x => x.id === columnId); if (!cell || !c.eligible(columnId)) return null;
  const points = [[0, 0.8], [0.8, 0], [0, -0.8], [-0.8, 0]].map(([x, z]) => ({ x: cell.x + x, z: cell.z + z }))
    .filter(p => c.canReach(columnId, p)).sort((a, b) => distance(from, a) - distance(from, b));
  for (const point of points) { const path = terrainHelperPath(c, from, point); if (path.length) return { point, path }; }
  return null;
}
export type TerrainHelperRuntime = { session: string; siteId: string; taskId: number; deliveryKey: string;
  pose: HelperPose; path: Point[]; workPoint: Point | null; pickupTime: number };
export type TerrainHelperStep = { runtime: TerrainHelperRuntime | null; transaction: TerrainHelperResult };

export function stepTerrainHelperSimulation(value: unknown, previous: TerrainHelperRuntime | null,
  seconds: number, enabled: boolean, session: string): TerrainHelperStep {
  const c = resolveTerrainHelper(value);
  const unchanged: TerrainHelperResult = { kind: 'unchanged' };
  if (!c?.helper || typeof session !== 'string' || !session.trim()) return { runtime: null, transaction: { kind: 'rejected',
    issues: [{ code: 'helper-context', path: 'helpers', message: 'A valid native helper snapshot and session are required.' }] } };
  const guard = { session, expected: c.helper };
  const pause = () => c.helper!.phase === (c.helper!.task ? 'paused' : 'idle') ? unchanged
    : prepareTerrainHelperCommand(value, { ...guard, kind: 'pause' }, session);
  let runtime = previous && previous.session === session && previous.siteId === c.site.id ? structuredClone(previous) : null;
  if (!enabled || !c.active || !Number.isFinite(seconds) || seconds <= 0) {
    if (!c.active) runtime = null;
    if (runtime) { runtime.pose.moving = false; runtime.pose.swing = null; }
    return freeze({ runtime, transaction: pause() });
  }
  if (!runtime) runtime = { session, siteId: c.site.id, taskId: 0, deliveryKey: '', path: [], workPoint: null, pickupTime: 0,
    pose: { ...c.site.interaction, direction: { x: 0, z: -1 }, moving: false, swing: null } };
  const finish = (transaction: TerrainHelperResult = unchanged): TerrainHelperStep => freeze({ runtime, transaction });
  runtime.pose.moving = false; runtime.pose.swing = null; runtime.pose.pickup = 0; runtime.pose.carrying = c.carried.length > 0;
  const move = () => {
    const point = runtime!.path[0]; if (!point) return;
    const d = distance(runtime!.pose, point), step = Math.min(d, Math.min(seconds, 0.05) * ROOM1_PLAY_V1.helper.speed);
    if (d > 0.001) {
      const direction = { x: (point.x - runtime!.pose.x) / d, z: (point.z - runtime!.pose.z) / d };
      const next = { x: runtime!.pose.x + direction.x * step, z: runtime!.pose.z + direction.z * step };
      if (!c.walkable(next)) { runtime!.path = []; return; }
      Object.assign(runtime!.pose, next, { direction, moving: true });
    }
    if (d <= step + 0.001) runtime!.path.shift();
  };
  if (c.carried.length) {
    const key = c.carried.join('|');
    if (runtime.taskId !== -1 || runtime.deliveryKey !== key) {
      runtime.path = terrainHelperPath(c, runtime.pose, c.storage); runtime.taskId = -1; runtime.deliveryKey = key; runtime.pickupTime = 0;
    }
    if (runtime.pickupTime < 0.5) {
      runtime.pickupTime = Math.min(0.5, runtime.pickupTime + Math.min(seconds, 0.05));
      runtime.pose.pickup = Math.sin(runtime.pickupTime / 0.5 * Math.PI); return finish();
    }
    move();
    if (distance(runtime.pose, c.storage) > 0.03) return finish();
    return finish(prepareTerrainHelperCommand(value, { ...guard, kind: 'deposit', position: runtime.pose, deliveryIds: c.carried }, session));
  }
  const task = c.helper.task;
  if (!task) {
    runtime.taskId = 0; runtime.path = []; runtime.workPoint = null;
    const cells = c.site.cells.filter(x => c.eligible(x.id)).sort((a, b) => distance(runtime!.pose, a) - distance(runtime!.pose, b));
    for (const cell of cells) if (terrainHelperWorkRoute(c, runtime.pose, cell.id)) return finish(prepareTerrainHelperCommand(value,
      { ...guard, kind: 'start', nextTask: c.source.helpers.nextTask, target: { siteId: c.site.id, contractRevision: c.terrain.contract.revision,
        columnId: cell.id, layer: activeTerrainLayer(c.terrain)! }, expectedColumn: resolveTerrainColumn(c.terrain, cell.id)! }, session));
    return finish();
  }
  if (runtime.taskId !== task.id) {
    const route = terrainHelperWorkRoute(c, runtime.pose, task.target.columnId);
    if (!route) return finish(prepareTerrainHelperCommand(value, { ...guard, kind: 'cancel' }, session));
    runtime.path = route.path; runtime.workPoint = route.point; runtime.taskId = task.id;
  }
  if (distance(runtime.pose, runtime.workPoint!) > 0.02) {
    if (!runtime.path.length) return finish(prepareTerrainHelperCommand(value, { ...guard, kind: 'cancel' }, session));
    move(); return finish(pause());
  }
  const transaction = prepareTerrainHelperCommand(value, { ...guard, kind: 'work', position: runtime.pose, seconds }, session);
  if (transaction.kind === 'helper-prepared' && transaction.candidate.helpers.owned[0].task) {
    const next = transaction.candidate.helpers.owned[0].task!;
    runtime.pose.swing = { cellId: next.target.columnId, elapsed: (next.work % ROOM1_PLAY_V1.helper.swingSeconds) / ROOM1_PLAY_V1.helper.swingSeconds };
  }
  return finish(transaction);
}

// One proposed durable transition at a time: a player strike wins this frame.
// Future application code must not run helper work on an uncommitted player candidate.
export function prepareTerrainExcavationFrame(value: unknown, player: PlayerTerrainTransactionCommand | null,
  runtime: TerrainHelperRuntime | null, seconds: number, enabled: boolean, session: string): TerrainHelperStep {
  return player && enabled ? { runtime, transaction: preparePlayerTerrainTransaction(value, player, session) }
    : stepTerrainHelperSimulation(value, runtime, seconds, enabled, session);
}
