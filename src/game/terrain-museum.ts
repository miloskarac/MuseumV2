// Inactive native museum commands. No historical save retagging, mutation calls,
// storage or publication. Submit a prepared candidate to the existing committer
// and publish its proposed effects ONLY in the durable-success callback.
import { validateTerrainGame, sameTerrainSaveValue } from '../persistence/terrain-save.ts';
import type { TerrainGameSave, TerrainSaveIssue } from '../persistence/terrain-save.ts';
import { resolveTerrainGameplay, terrainRoom1Progress } from './terrain-progression.ts';
import { resolveTerrainRoom1 } from './terrain-room1-adapter.ts';
import { freeze } from '../persistence/contracts/journey-v12.ts';
import type { Point } from './navigation.ts';
import type { Ownership } from './purchases.ts';
import type { UpgradeReceipt } from './upgrade-stats.ts';

// C.1 froze stand locations but did not capture the payment interaction radius.
// Snapshot of schema-26 PURCHASE_PAYMENT.radius; timing stays with the caller.
export const ROOM1_MUSEUM_INTERACTION_V1 = Object.freeze({ contributionRadius: 0.72 });
export type TerrainMuseumAction =
  | { kind: 'buy-stand'; id: string }
  | { kind: 'contribute-stand'; id: string; position: Point }
  | { kind: 'place'; exhibitId: string; partId: string; targetId: string }
  | { kind: 'buy-helper'; id: string }
  | { kind: 'buy-upgrade'; id: string };
export type TerrainMuseumGuard = { session: string; expected: TerrainGameSave };
export type TerrainMuseumCommand = TerrainMuseumAction & { guard: TerrainMuseumGuard };
type Progress = NonNullable<ReturnType<typeof terrainRoom1Progress>>;
type Rates = { walk: number; shovel: number; helper: number };
export type TerrainMuseumEffects = {
  kind: TerrainMuseumAction['kind']; id: string;
  wallet: { before: number; after: number; charged: number };
  purchase?: { price: number; depositBefore: number; depositAfter: number; completed: boolean; receipt: Ownership | null };
  helper?: TerrainGameSave['helpers']['owned'][number];
  upgrade?: UpgradeReceipt;
  placement?: { exhibitId: string; partId: string; discoveryId: string; completed: boolean };
  progress: { before: Progress; after: Progress; newlyDisplayed: string[] };
  rates: { before: Rates; after: Rates };
};
export type TerrainMuseumResult =
  | { kind: 'prepared'; candidate: TerrainGameSave; effects: TerrainMuseumEffects }
  | { kind: 'unchanged' }
  | { kind: 'invalid-source' | 'invalid-command' | 'invalid-candidate' | 'rejected'; issues: TerrainSaveIssue[] };

// Transient optimistic-concurrency guard, never a new saved receipt or ledger.
// Capture at dispatch; replace the session after reset/restore/slot replacement.
// Full value comparison deliberately rejects even unrelated intervening changes.
export function captureTerrainMuseumGuard(value: unknown, session: string): TerrainMuseumGuard | null {
  if (typeof session !== 'string' || !session.trim() || !validateTerrainGame(value).valid) return null;
  return freeze({ session, expected: structuredClone(value as TerrainGameSave) });
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const exact = (v: unknown, keys: string[]): v is Record<string, unknown> => record(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
function validCommand(v: unknown): v is TerrainMuseumCommand {
  if (!record(v) || !exact(v.guard, ['session', 'expected']) || typeof v.guard.session !== 'string') return false;
  if (v.kind === 'place') return exact(v, ['kind', 'guard', 'exhibitId', 'partId', 'targetId'])
    && [v.exhibitId, v.partId, v.targetId].every(x => typeof x === 'string');
  if (v.kind === 'contribute-stand') return exact(v, ['kind', 'guard', 'id', 'position']) && typeof v.id === 'string'
    && exact(v.position, ['x', 'z']) && [v.position.x, v.position.z].every(x => typeof x === 'number' && Number.isFinite(x));
  return ['buy-stand', 'buy-helper', 'buy-upgrade'].includes(v.kind as string)
    && exact(v, ['kind', 'guard', 'id']) && typeof v.id === 'string';
}

// The explicit contract reference must resolve through C.1 and match the save.
// Retrying a failed write must flush the retained candidate, not call this again.
export function prepareTerrainMuseumCommand(value: unknown, command: unknown, session: string,
  gameplayContract: unknown): TerrainMuseumResult {
  const fail = (kind: 'invalid-command' | 'rejected', code: string, path: string, message: string): TerrainMuseumResult =>
    ({ kind, issues: [{ code, path, message }] });
  const checked = validateTerrainGame(value);
  if (!checked.valid) return { kind: 'invalid-source', issues: checked.issues };
  if (!resolveTerrainGameplay(gameplayContract) || !sameTerrainSaveValue(gameplayContract, checked.save.gameplayContract))
    return fail('rejected', 'gameplay-contract', 'gameplayContract', 'An explicit supported contract matching the native save is required.');
  if (!validCommand(command)) return fail('invalid-command', 'command', 'command', 'Unknown or malformed museum command.');
  if (typeof session !== 'string' || !session.trim() || command.guard.session !== session)
    return fail('rejected', 'stale-session', 'command.guard.session', 'Discard commands from a previous session or restore.');
  if (!sameTerrainSaveValue(value, command.guard.expected))
    return fail('rejected', 'stale-command', 'command.guard.expected', 'The captured state changed; do not replay or redirect this command.');
  const view = resolveTerrainRoom1(value)!;
  // Preserve the original runtime helper phases; validator normalization is for loading.
  const candidate = structuredClone(value as TerrainGameSave);
  const effects: TerrainMuseumEffects = { kind: command.kind, id: command.kind === 'place' ? command.partId : command.id,
    wallet: { before: candidate.economy.coins, after: candidate.economy.coins, charged: 0 },
    progress: { before: view.progress, after: view.progress, newlyDisplayed: [] },
    rates: { before: view.effects, after: view.effects } };
  const ineligible = (status: string) => fail('rejected', status, 'command', `Museum action is unavailable: ${status}.`);
  const charge = (amount: number) => { candidate.economy.coins -= amount; effects.wallet.charged = amount; effects.wallet.after = candidate.economy.coins; };
  if (command.kind === 'buy-stand' || command.kind === 'contribute-stand') {
    const offer = view.content.offers.find(o => o.id === command.id && o.kind === 'stand');
    if (!offer) return ineligible('unknown-purchase');
    const purchase = view.purchase(offer.id);
    if (purchase.status === 'owned') return { kind: 'unchanged' };
    if (purchase.status !== 'ready' && !(command.kind === 'contribute-stand' && purchase.status === 'insufficient'))
      return ineligible(purchase.status);
    if (command.kind === 'contribute-stand') {
      const spot = view.layout().purchases.find(p => p.id === offer.id);
      if (!spot || Math.hypot(command.position.x - spot.x, command.position.z - spot.z) > ROOM1_MUSEUM_INTERACTION_V1.contributionRadius)
        return ineligible('out-of-reach');
      if (candidate.economy.coins < 1) return ineligible('insufficient');
    }
    const id = offer.id as Ownership['id']; // Resolved frozen stand identity.
    const depositBefore = candidate.payments.partial[id] ?? 0;
    const amount = command.kind === 'contribute-stand' ? Math.min(1, purchase.remaining) : purchase.remaining;
    const completed = amount === purchase.remaining;
    const receipt: Ownership | null = completed ? { id, source: 'purchase', paid: purchase.price } : null;
    charge(amount);
    if (receipt) { delete candidate.payments.partial[id]; candidate.museum.owned.push(receipt); }
    else candidate.payments.partial[id] = depositBefore + amount;
    effects.purchase = { price: purchase.price, depositBefore, depositAfter: completed ? 0 : depositBefore + amount, completed, receipt };
  } else if (command.kind === 'buy-helper') {
    if (command.id !== 'helper-1') return ineligible('unknown-helper');
    const status = view.helperPurchaseStatus();
    if (status === 'owned') return { kind: 'unchanged' };
    if (status !== 'ready') return ineligible(status);
    const helper: TerrainGameSave['helpers']['owned'][number] = {
      id: 'helper-1', paid: view.content.helper.cost, siteId: null, phase: 'idle', task: null };
    charge(helper.paid); candidate.helpers.owned.push(helper); effects.helper = helper;
  } else if (command.kind === 'buy-upgrade') {
    const { status, offer } = view.upgrade(command.id);
    if (status === 'owned') return { kind: 'unchanged' };
    if (status !== 'ready' || !offer) return ineligible(status);
    if (offer.id !== 'helper-tools' && offer.id !== 'boots' && offer.id !== 'shovel') return ineligible('unknown-upgrade');
    const receipt: UpgradeReceipt = offer.id === 'helper-tools' ? { id: offer.id, paid: offer.cost, helperId: 'helper-1' }
      : { id: offer.id, paid: offer.cost };
    charge(offer.cost); candidate.upgrades.owned.push(receipt); effects.upgrade = receipt;
  } else {
    const exhibit = view.content.exhibits.find(e => e.id === command.exhibitId);
    const part = view.content.parts.find(p => p.id === command.partId);
    if (!exhibit || !part || !exhibit.parts.includes(part.id)) return ineligible('unknown-placement');
    if (candidate.room !== 'museum') return ineligible('notHere');
    if (command.partId !== command.targetId) return ineligible('wrong-target');
    if (!view.standAvailable(exhibit.id)) return ineligible('stand-required');
    if (candidate.placed.includes(part.id)) return { kind: 'unchanged' };
    if (!view.canPlace(exhibit.id, part.id, command.targetId) || candidate.cleaning[part.discoveryId] || candidate.custody[part.discoveryId])
      return ineligible('not-collected');
    candidate.placed.push(part.id);
    effects.placement = { exhibitId: exhibit.id, partId: part.id, discoveryId: part.discoveryId,
      completed: exhibit.parts.every(id => candidate.placed.includes(id)) };
  }
  const valid = validateTerrainGame(candidate);
  if (!valid.valid) return { kind: 'invalid-candidate', issues: valid.issues };
  const after = resolveTerrainRoom1(candidate)!;
  effects.progress.after = after.progress;
  effects.progress.newlyDisplayed = after.progress.displayedExhibitIds.filter(id => !view.progress.displayedExhibitIds.includes(id));
  effects.rates.after = after.effects;
  return freeze({ kind: 'prepared' as const, candidate, effects });
}
