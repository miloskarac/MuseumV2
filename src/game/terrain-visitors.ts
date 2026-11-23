// Inactive native financial/lifecycle commands. Effects are proposals only;
// publish after the existing committer succeeds, retry its identical candidate.
import { validateTerrainGame, sameTerrainSaveValue } from '../persistence/terrain-save.ts';
import type { TerrainGameSave, TerrainSaveIssue } from '../persistence/terrain-save.ts';
import { resolveTerrainGameplay } from './terrain-progression.ts';
import { resolveTerrainRoom1 } from './terrain-room1-adapter.ts';
import { ledgerTotals, recordTicketSale } from './ticket-ledger.ts';
import { freeze } from '../persistence/contracts/journey-v12.ts';
import { ROOM1_VISITOR_LAYOUT_V1, visitorDistance } from './terrain-visitor-layout.ts';
import type { Point } from './navigation.ts';

export type TerrainVisitorGuard = { session: string; expected: TerrainGameSave };
export type TerrainVisitorAction = { kind: 'arrive'; nextId: number }
  | { kind: 'admit'; id: number; fare: number; position: Point; readyAtDesk: boolean }
  | { kind: 'depart'; id: number; paid: number; position: Point }
  | { kind: 'retire-paid'; reason: 'restore' }
  | { kind: 'collect-cash'; position: Point; previous: Point };
export type TerrainVisitorCommand = TerrainVisitorAction & { guard: TerrainVisitorGuard };
export type TerrainVisitorEffects = { kind: TerrainVisitorAction['kind']; visitorIds: number[]; fare: number; collected: number;
  before: { coins: number; pending: number; income: number; sold: number };
  after: { coins: number; pending: number; income: number; sold: number } };
export type TerrainVisitorResult = { kind: 'prepared'; candidate: TerrainGameSave; effects: TerrainVisitorEffects }
  | { kind: 'unchanged' }
  | { kind: 'invalid-source' | 'invalid-command' | 'invalid-candidate' | 'rejected'; issues: TerrainSaveIssue[] };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const exact = (v: unknown, keys: string[]): v is Record<string, unknown> => record(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const positive = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const point = (v: unknown) => exact(v, ['x', 'z']) && [v.x, v.z].every(n => typeof n === 'number' && Number.isFinite(n));
function validCommand(v: unknown): v is TerrainVisitorCommand {
  if (!record(v) || !exact(v.guard, ['session', 'expected']) || typeof v.guard.session !== 'string') return false;
  switch (v.kind) {
    case 'arrive': return exact(v, ['kind', 'guard', 'nextId']) && positive(v.nextId);
    case 'admit': return exact(v, ['kind', 'guard', 'id', 'fare', 'position', 'readyAtDesk'])
      && positive(v.id) && positive(v.fare) && point(v.position) && typeof v.readyAtDesk === 'boolean';
    case 'depart': return exact(v, ['kind', 'guard', 'id', 'paid', 'position']) && positive(v.id) && positive(v.paid) && point(v.position);
    case 'retire-paid': return exact(v, ['kind', 'guard', 'reason']) && v.reason === 'restore';
    case 'collect-cash': return exact(v, ['kind', 'guard', 'position', 'previous']) && point(v.position) && point(v.previous);
    default: return false;
  }
}
export function captureTerrainVisitorGuard(value: unknown, session: string): TerrainVisitorGuard | null {
  return typeof session === 'string' && session.trim() && validateTerrainGame(value).valid
    ? freeze({ session, expected: structuredClone(value as TerrainGameSave) }) : null;
}
export function prepareTerrainVisitorCommand(value: unknown, command: unknown, session: string, gameplayContract: unknown): TerrainVisitorResult {
  const fail = (code: string, message: string): TerrainVisitorResult => ({ kind: 'rejected', issues: [{ code, path: 'command', message }] });
  const checked = validateTerrainGame(value);
  if (!checked.valid) return { kind: 'invalid-source', issues: checked.issues };
  if (!resolveTerrainGameplay(gameplayContract) || !sameTerrainSaveValue(gameplayContract, checked.save.gameplayContract))
    return fail('gameplay-contract', 'An explicit supported gameplay contract matching the save is required.');
  if (!validCommand(command)) return { kind: 'invalid-command', issues: [{ code: 'command', path: 'command', message: 'Unknown or malformed visitor command.' }] };
  if (typeof session !== 'string' || !session.trim() || command.guard.session !== session) return fail('stale-session', 'Discard events from a previous session, reset or restore.');
  if (!sameTerrainSaveValue(value, command.guard.expected)) return fail('stale-command', 'The captured state changed; do not replay or recompute this event.');
  const view = resolveTerrainRoom1(value)!, visitors = view.visitors();
  // Preserve runtime helper phases; reader normalization is not a mutation.
  const candidate = structuredClone(value as TerrainGameSave);
  const accounting = (s: TerrainGameSave) => ({ coins: s.economy.coins, pending: s.pendingTicketRevenue, ...ledgerTotals(s.visitors.sales)! });
  const before = accounting(candidate), ids: number[] = []; let fare = 0, collected = 0;
  if (command.kind === 'retire-paid') {
    ids.push(...candidate.visitors.visits.filter(v => v.paid > 0).map(v => v.id));
    if (!ids.length) return { kind: 'unchanged' };
    candidate.visitors.visits = candidate.visitors.visits.filter(v => v.paid === 0);
  } else {
    if (candidate.room !== 'museum') return fail('not-here', 'Visitor interaction requires the museum.');
    if (command.kind === 'arrive') {
      if (command.nextId !== candidate.visitors.nextId) return fail('stale-visitor', 'The arrival identity changed.');
      if (!visitors.canArrive) return fail('arrival-ineligible', 'A display, a waiting place and a safe next identity are required.');
      ids.push(command.nextId); candidate.visitors.nextId++;
      candidate.visitors.visits.push({ id: command.nextId, paid: 0 });
    } else if (command.kind === 'admit') {
      if (command.fare !== visitors.price) return fail('stale-fare', 'The captured admission price changed.');
      if (!view.canAdmit(command.id, command.position, command.readyAtDesk))
        return fail('admission-ineligible', 'Only the first unpaid visitor at the attended desk can enter an available admission place.');
      const sales = recordTicketSale(candidate.visitors.sales, visitors.price);
      if (!sales) return fail('ticket-overflow', 'The exact historical ledger cannot account for this ticket.');
      fare = visitors.price; ids.push(command.id); candidate.visitors.sales = sales;
      candidate.pendingTicketRevenue += fare;
      candidate.visitors.visits = candidate.visitors.visits.map(v => v.id === command.id ? { ...v, paid: fare } : v);
    } else if (command.kind === 'depart') {
      const visit = candidate.visitors.visits.find(v => v.id === command.id);
      if (!visit || visit.paid === 0 || visit.paid !== command.paid) return fail('stale-visitor', 'Only the exact paid visitor may finish its tour.');
      if (visitorDistance(command.position, ROOM1_VISITOR_LAYOUT_V1.door) >= 0.02) return fail('not-at-exit', 'The completed tour must reach the visitor door.');
      ids.push(visit.id); candidate.visitors.visits = candidate.visitors.visits.filter(v => v.id !== visit.id);
    } else {
      if (candidate.pendingTicketRevenue <= 0) return fail('empty-cash', 'There is no uncollected counter revenue.');
      const pile = ROOM1_VISITOR_LAYOUT_V1.cash, a = command.previous, b = command.position;
      const dx = b.x - a.x, dz = b.z - a.z, lengthSquared = dx * dx + dz * dz;
      const t = lengthSquared ? Math.max(0, Math.min(1, ((pile.x - a.x) * dx + (pile.z - a.z) * dz) / lengthSquared)) : 0;
      const distance = Math.hypot(a.x + t * dx - pile.x, a.z + t * dz - pile.z);
      if (!Number.isFinite(distance) || distance > pile.pickupRadius) return fail('out-of-reach', 'The travelled segment does not reach the cash pile.');
      if (!Number.isSafeInteger(candidate.economy.coins + candidate.pendingTicketRevenue)) return fail('cash-overflow', 'Wallet cannot represent the exact pickup.');
      collected = candidate.pendingTicketRevenue; candidate.economy.coins += collected; candidate.pendingTicketRevenue = 0;
    }
  }
  const valid = validateTerrainGame(candidate);
  if (!valid.valid) return { kind: 'invalid-candidate', issues: valid.issues };
  return freeze({ kind: 'prepared' as const, candidate, effects: { kind: command.kind, visitorIds: ids, fare, collected, before, after: accounting(candidate) } });
}
