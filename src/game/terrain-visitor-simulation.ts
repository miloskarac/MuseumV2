// Inactive pure visitor runtime. Publish runtime alone for animation frames, or
// together with a durable candidate ONLY in the committer's success callback.
import { resolveTerrainRoom1 } from './terrain-room1-adapter.ts';
import { resolveTerrainGameplay } from './terrain-progression.ts';
import { sameTerrainSaveValue } from '../persistence/terrain-save.ts';
import type { TerrainGameSave, TerrainSaveIssue } from '../persistence/terrain-save.ts';
import { ROOM1_PLAY_V1 } from '../persistence/contracts/room1-play-v1.ts';
import { freeze } from '../persistence/contracts/journey-v12.ts';
import { captureTerrainVisitorGuard, prepareTerrainVisitorCommand } from './terrain-visitors.ts';
import type { TerrainVisitorAction, TerrainVisitorResult } from './terrain-visitors.ts';
import { ROOM1_VISITOR_LAYOUT_V1, terrainVisitorLayout, terrainQueuePoint, terrainVisitorWalkable,
  terrainVisitorPath, terrainViewingPositions, visitorDistance as distance } from './terrain-visitor-layout.ts';
import type { Point } from './navigation.ts';
import type { VisitorPose } from './visitor-simulation.ts';

export type TerrainVisitorActor = { pose: VisitorPose; path: Point[]; target: Point | null; layout: string;
  stops: (string | null)[]; stop: number; viewing: number; duration: number; paid: boolean };
export type TerrainVisitorRuntime = { session: string; randomState: number; arrival: number; service: number; actors: TerrainVisitorActor[] };
export type TerrainVisitorStep = { kind: 'transient' | 'paused'; runtime: TerrainVisitorRuntime }
  | { kind: 'prepared'; runtime: TerrainVisitorRuntime; transaction: Extract<TerrainVisitorResult, { kind: 'prepared' }> }
  | { kind: 'rejected'; issues: TerrainSaveIssue[] };
export type TerrainVisitorInput = { session: string; enabled: boolean; pending: boolean; player: Point; seconds: number };
const finitePoint = (p: Point) => !!p && Number.isFinite(p.x) && Number.isFinite(p.z);
const validSeed = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff;
const fail = (code: string, message: string): TerrainVisitorStep => ({ kind: 'rejected', issues: [{ code, path: 'visitorRuntime', message }] });
function context(value: unknown, contract: unknown) {
  const view = resolveTerrainRoom1(value);
  return view && resolveTerrainGameplay(contract) && sameTerrainSaveValue(contract, view.content.reference) ? view : null;
}
function sync(runtime: TerrainVisitorRuntime, save: TerrainGameSave, displays: readonly string[], restored = false) {
  runtime.actors = runtime.actors.filter(a => save.visitors.visits.some(v => v.id === a.pose.id));
  let unpaidIndex = 0;
  for (const visit of save.visitors.visits) {
    let actor = runtime.actors.find(a => a.pose.id === visit.id);
    if (!actor) {
      const p = restored && !visit.paid ? terrainQueuePoint(unpaidIndex) : ROOM1_VISITOR_LAYOUT_V1.door;
      actor = { pose: { ...p, id: visit.id, direction: { x: 0, z: -1 }, moving: false, paid: !!visit.paid },
        path: [], target: null, layout: '', stops: [], stop: 0, viewing: 0, duration: 0, paid: false };
      runtime.actors.push(actor);
    }
    if (visit.paid && !actor.paid) {
      const chosen = Array.from({ length: Math.min(2, displays.length) }, (_, i) => displays[(visit.id + i - 1) % displays.length]);
      actor.stops = [...chosen, null]; actor.target = null; actor.paid = true; actor.pose.paid = true;
    }
    if (!visit.paid) unpaidIndex++;
  }
}
// Reconstruct waiting positions and clear clocks on reset/reload. Paid tours
// must be explicitly retired through prepareTerrainVisitorRestoration at startup.
export function createTerrainVisitorRuntime(value: unknown, session: string, contract: unknown, seed = 1): TerrainVisitorRuntime | null {
  const view = context(value, contract);
  if (!view || typeof session !== 'string' || !session.trim() || !validSeed(seed)) return null;
  const runtime: TerrainVisitorRuntime = { session, randomState: seed, arrival: 0, service: 0, actors: [] };
  sync(runtime, value as TerrainGameSave, view.progress.displayedExhibitIds, true);
  return freeze(runtime);
}
function validRuntime(r: TerrainVisitorRuntime): boolean {
  return !!r && typeof r.session === 'string' && validSeed(r.randomState)
    && [r.arrival, r.service].every(n => Number.isFinite(n) && n >= 0) && Array.isArray(r.actors)
    && new Set(r.actors.map(a => a?.pose?.id)).size === r.actors.length
    && r.actors.length <= ROOM1_PLAY_V1.capacity.waiting + ROOM1_PLAY_V1.capacity.admitted
    && r.actors.every(a => a && finitePoint(a.pose) && Number.isSafeInteger(a.pose.id) && a.pose.id > 0 && finitePoint(a.pose.direction)
      && typeof a.pose.paid === 'boolean' && typeof a.pose.moving === 'boolean' && typeof a.paid === 'boolean'
      && Array.isArray(a.path) && a.path.every(finitePoint) && (a.target === null || finitePoint(a.target)) && typeof a.layout === 'string'
      && Array.isArray(a.stops) && a.stops.every(id => id === null || ROOM1_PLAY_V1.exhibits.some(e => e.id === id))
      && Number.isSafeInteger(a.stop) && a.stop >= 0 && a.stop <= a.stops.length
      && [a.viewing, a.duration].every(n => Number.isFinite(n) && n >= 0));
}
export function prepareTerrainVisitorRestoration(value: unknown, session: string, contract: unknown, seed = 1): TerrainVisitorStep {
  const guard = captureTerrainVisitorGuard(value, session);
  if (!guard) return fail('restore-source', 'A valid native save and new session are required.');
  const transaction = prepareTerrainVisitorCommand(value, { kind: 'retire-paid', reason: 'restore', guard }, session, contract);
  if (transaction.kind !== 'prepared' && transaction.kind !== 'unchanged') return { kind: 'rejected', issues: transaction.issues };
  const runtime = createTerrainVisitorRuntime(transaction.kind === 'prepared' ? transaction.candidate : value, session, contract, seed);
  if (!runtime) return fail('restore-runtime', 'Unsupported context or invalid transient random seed.');
  return transaction.kind === 'prepared' ? freeze({ kind: 'prepared' as const, runtime, transaction }) : freeze({ kind: 'transient' as const, runtime });
}

export function stepTerrainVisitorSimulation(value: unknown, previous: TerrainVisitorRuntime,
  input: TerrainVisitorInput, contract: unknown): TerrainVisitorStep {
  const view = context(value, contract);
  if (!view) return fail('visitor-context', 'A validated native state and matching explicit frozen contract are required.');
  if (!validRuntime(previous) || !input || !finitePoint(input.player) || typeof input.enabled !== 'boolean' || typeof input.pending !== 'boolean')
    return fail('visitor-runtime', 'Malformed visitor runtime or simulation input.');
  if (typeof input.session !== 'string' || !input.session.trim() || previous.session !== input.session)
    return fail('stale-session', 'Reset the visitor runtime after session replacement or lock invalidation.');
  const save = value as TerrainGameSave;
  // A pending coordinator candidate freezes both clocks and routes. No random
  // draws, payment consumption, new candidate or catch-up can occur here.
  if (input.pending || !input.enabled || save.room !== 'museum' || !Number.isFinite(input.seconds) || input.seconds <= 0)
    return { kind: 'paused', runtime: previous };
  const runtime = structuredClone(previous), dt = Math.min(input.seconds, 0.05), rules = view.content.visitors;
  const layout = terrainVisitorLayout(view);
  sync(runtime, save, view.progress.displayedExhibitIds);
  // Random state is explicit and proposed, so failed writes cannot consume it.
  const random = () => { runtime.randomState = (Math.imul(runtime.randomState, 1664525) + 1013904223) >>> 0; return runtime.randomState / 4294967296; };
  const finish = (): TerrainVisitorStep => freeze({ kind: 'transient' as const, runtime });
  const propose = (action: TerrainVisitorAction): TerrainVisitorStep => {
    const guard = captureTerrainVisitorGuard(value, input.session)!;
    const transaction = prepareTerrainVisitorCommand(value, { ...action, guard }, input.session, contract);
    if (transaction.kind !== 'prepared') return transaction.kind === 'unchanged' ? finish() : { kind: 'rejected', issues: transaction.issues };
    return freeze({ kind: 'prepared' as const, runtime, transaction });
  };
  const unpaid = save.visitors.visits.filter(v => !v.paid); let finished: number | undefined;
  for (const visit of save.visitors.visits) {
    const actor = runtime.actors.find(a => a.pose.id === visit.id)!;
    const exhibit = visit.paid ? actor.stops[actor.stop] : undefined;
    actor.pose.moving = false;
    if (visit.paid && exhibit === undefined) { finished = visit.id; continue; }
    const queueTarget = terrainQueuePoint(unpaid.findIndex(v => v.id === visit.id));
    if (!actor.target || !visit.paid && distance(actor.target, queueTarget) > 0.001 || actor.layout !== layout.key) {
      if (!terrainVisitorWalkable(actor.pose, layout)) {
        const safe: Point[] = [];
        for (let x = Math.ceil(layout.bounds.minX * 2) / 2; x < layout.bounds.maxX; x += 0.5)
          for (let z = -5; z <= 5; z += 0.5) if (terrainVisitorWalkable({ x, z }, layout)) safe.push({ x, z });
        const nearest = safe.sort((a, b) => distance(a, actor.pose) - distance(b, actor.pose))[0];
        if (nearest) { actor.pose.x = nearest.x; actor.pose.z = nearest.z; }
      }
      if (exhibit) {
        const others = runtime.actors.filter(a => a !== actor);
        const crowding = (p: Point) => others.reduce((score, a) => score + (distance(p, a.pose) < 0.85 ? 1 : 0)
          + (a.target && distance(p, a.target) < 0.85 ? 1 : 0), 0);
        const candidates = terrainViewingPositions(exhibit, layout, random).map(p => ({ p, crowd: crowding(p), tie: random() }))
          .sort((a, b) => a.crowd - b.crowd || a.tie - b.tie);
        actor.target = null; actor.path = [];
        for (const { p } of candidates) {
          const path = terrainVisitorPath(actor.pose, p, layout);
          if (path.length) { actor.target = p; actor.path = path; break; }
        }
        actor.duration = rules.viewingSeconds * (0.7 + random() * 0.6); actor.viewing = 0;
        if (!actor.target) { actor.stop++; continue; }
      } else {
        actor.target = { ...(visit.paid ? ROOM1_VISITOR_LAYOUT_V1.door : queueTarget) };
        actor.path = terrainVisitorPath(actor.pose, actor.target, layout);
      }
      actor.layout = layout.key;
    }
    const target = actor.target!, point = actor.path[0];
    if (point) {
      const d = distance(actor.pose, point), step = Math.min(d, dt * rules.speed);
      if (d > 0.001) {
        actor.pose.direction = { x: (point.x - actor.pose.x) / d, z: (point.z - actor.pose.z) / d };
        actor.pose.x += actor.pose.direction.x * step; actor.pose.z += actor.pose.direction.z * step; actor.pose.moving = true;
      }
      if (d <= step + 0.001) actor.path.shift();
    }
    if (visit.paid && distance(actor.pose, target) < 0.02) {
      if (exhibit) {
        const center = view.content.stands.find(s => s.id === exhibit)!, d = distance(actor.pose, center);
        actor.pose.direction = { x: (center.x - actor.pose.x) / d, z: (center.z - actor.pose.z) / d };
      }
      actor.viewing += dt;
      if (actor.stop === actor.stops.length - 1) finished = visit.id;
      else if (actor.viewing >= actor.duration) { actor.stop++; actor.viewing = 0; actor.target = null; }
    }
    if (!visit.paid && distance(actor.pose, target) < 0.02) {
      actor.pose.moving = false;
      const cashier = ROOM1_VISITOR_LAYOUT_V1.cashier, d = distance(actor.pose, cashier);
      actor.pose.direction = { x: (cashier.x - actor.pose.x) / d, z: (cashier.z - actor.pose.z) / d };
    }
  }
  if (finished !== undefined) {
    const pose = runtime.actors.find(a => a.pose.id === finished)!.pose;
    return propose({ kind: 'depart', id: finished, paid: save.visitors.visits.find(v => v.id === finished)!.paid, position: { x: pose.x, z: pose.z } });
  }
  const first = unpaid[0], ready = first && distance(runtime.actors.find(a => a.pose.id === first.id)!.pose, terrainQueuePoint(0)) < 0.02;
  const visitors = view.visitors();
  runtime.service = ready && distance(input.player, view.content.cashier) <= view.content.cashier.radius
    && visitors.admitted < visitors.capacity.admitted ? runtime.service + dt : 0;
  if (runtime.service + 1e-9 >= rules.serviceSeconds) {
    runtime.service = 0; return propose({ kind: 'admit', id: first.id, fare: visitors.price, position: input.player, readyAtDesk: true });
  }
  if (!visitors.canArrive) { runtime.arrival = 0; return finish(); }
  runtime.arrival += dt;
  if (runtime.arrival + 1e-9 >= visitors.arrivalSeconds) { runtime.arrival = 0; return propose({ kind: 'arrive', nextId: save.visitors.nextId }); }
  return finish();
}
