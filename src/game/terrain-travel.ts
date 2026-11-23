// Inactive native travel/restoration. Only the final composed candidate may be
// committed; helper departure and presentation are never published separately.
import { validateTerrainGame, sameTerrainSaveValue } from '../persistence/terrain-save.ts';
import type { TerrainGameSave, TerrainSaveIssue } from '../persistence/terrain-save.ts';
import { resolveTerrainGameplay } from './terrain-progression.ts';
import { resolveTerrainRoom1 } from './terrain-room1-adapter.ts';
import { room1TerrainContent, room1SoilUnits } from '../persistence/contracts/room1-terrain-v1.ts';
import { coinOutcome } from '../persistence/contracts/economy-v1.ts';
import { freeze } from '../persistence/contracts/journey-v12.ts';
import { prepareTerrainHelperCommand } from './terrain-helpers.ts';
import { captureTerrainVisitorGuard, prepareTerrainVisitorCommand } from './terrain-visitors.ts';
import { ROOM1_COMPLETION_V1 } from './terrain-site-completion.ts';
import type { WorldLocation, SiteOwnership } from './world-map.ts';
import type { Point } from './navigation.ts';

// Existing ARRIVAL and siteFront offset not included in C.1. Camp entrances
// reuse the already captured C.3D snapshot; pit ladders use frozen C.1 sites.
export const ROOM1_TRAVEL_V1 = freeze({ museumArrival: { x: 5.4, z: 1.6 }, frontOffset: 1.15 });
export type TerrainTravelGuard = { session: string; sequence: number; expected: unknown };
export type TerrainTravelAction = { kind: 'buy-site'; siteId: string }
  | { kind: 'travel'; destination: WorldLocation }
  | { kind: 'restore'; destination: 'saved' | 'museum' | 'camp' };
export type TerrainTravelCommand = TerrainTravelAction & { guard: TerrainTravelGuard };
export type TerrainTravelEffects = {
  kind: TerrainTravelAction['kind']; charged: number; ownership: SiteOwnership | null;
  materializedSites: string[]; settledDeliveries: string[]; pausedHelperIds: string[]; retiredVisitorIds: number[];
  location: WorldLocation; room: TerrainGameSave['room']; activeSiteId: string;
  spawn: Point | null; direction: Point; completion: 'closed' | 'cleanup' | 'exit' | null;
  repairedLocation: boolean;
};
export type TerrainTravelResult = { kind: 'prepared'; candidate: TerrainGameSave; effects: TerrainTravelEffects }
  | { kind: 'unchanged' }
  | { kind: 'invalid-source' | 'invalid-command' | 'invalid-candidate' | 'rejected' | 'dependency'; issues: TerrainSaveIssue[] };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const exact = (v: unknown, keys: string[]): v is Record<string, unknown> => record(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
function destination(v: unknown): v is WorldLocation {
  return exact(v, ['kind']) && v.kind === 'hub' || exact(v, ['kind', 'siteId'])
    && (v.kind === 'site-camp' || v.kind === 'site-pit') && typeof v.siteId === 'string';
}
function validCommand(v: unknown): v is TerrainTravelCommand {
  if (!record(v) || !exact(v.guard, ['session', 'sequence', 'expected']) || typeof v.guard.session !== 'string'
    || !Number.isSafeInteger(v.guard.sequence) || Number(v.guard.sequence) < 0) return false;
  if (v.kind === 'buy-site') return exact(v, ['kind', 'guard', 'siteId']) && typeof v.siteId === 'string';
  if (v.kind === 'travel') return exact(v, ['kind', 'guard', 'destination']) && destination(v.destination);
  return v.kind === 'restore' && exact(v, ['kind', 'guard', 'destination']) && ['saved', 'museum', 'camp'].includes(v.destination as string);
}

// Native restoration may repair ONLY recoverable location metadata, matching
// the historical reader. Validate every other field unchanged after that repair.
// This is not a migration, helper-task repair or permissive save normalizer.
function restorationSource(value: unknown): TerrainGameSave | null {
  if (!record(value) || value.version !== 27 || !resolveTerrainGameplay(value.gameplayContract)
    || !record(value.world) || !Array.isArray(value.world.owned) || !Array.isArray(value.closedSites)) return null;
  const receipts = value.world.owned;
  const owned = (id: string) => !!room1TerrainContent(id) && (id === 'courtyard-dig' || receipts.some(o => record(o) && o.id === id));
  const raw = value.world.location;
  let location: WorldLocation = destination(raw) && raw.kind !== 'hub' && owned(raw.siteId) ? { ...raw } : { kind: 'hub' };
  if (location.kind === 'site-pit' && value.closedSites.includes(location.siteId)) location = { ...location, kind: 'site-camp' };
  const activeSiteId = location.kind !== 'hub' ? location.siteId
    : typeof value.activeSiteId === 'string' && owned(value.activeSiteId) ? value.activeSiteId : 'courtyard-dig';
  const repaired = { ...structuredClone(value), activeSiteId,
    room: location.kind === 'hub' ? 'museum' : location.kind === 'site-camp' ? 'outdoors' : 'excavation',
    world: { ...structuredClone(value.world), location } };
  return validateTerrainGame(repaired).valid ? repaired as TerrainGameSave : null;
}
export function captureTerrainTravelGuard(value: unknown, session: string, sequence: number): TerrainTravelGuard | null {
  if (typeof session !== 'string' || !session.trim() || !Number.isSafeInteger(sequence) || sequence < 0
    || !validateTerrainGame(value).valid && !restorationSource(value)) return null;
  return freeze({ session, sequence, expected: structuredClone(value) });
}
export function resolveTerrainTravelSpawn(value: unknown): Point | null {
  const view = resolveTerrainRoom1(value); if (!view) return null;
  const save = value as TerrainGameSave, location = save.world.location;
  if (location.kind === 'hub') return { ...ROOM1_TRAVEL_V1.museumArrival };
  if (location.kind === 'site-pit') {
    const p = view.site(location.siteId)!.interaction; return { x: p.x, z: p.z };
  }
  const entrance = ROOM1_COMPLETION_V1.entrances[location.siteId];
  return { x: entrance.x, z: entrance.z - (view.completionPhase() === 'exit' ? 0 : ROOM1_TRAVEL_V1.frontOffset) };
}

// The future coordinator owns a monotonic command sequence, advanced after
// publication. It prevents old travel from replaying after an A -> B -> A trip
// even when the serialized state is identical again. It is not a saved ledger.
export function prepareTerrainTravelCommand(value: unknown, command: unknown, session: string, gameplayContract: unknown,
  sequence: number): TerrainTravelResult {
  const fail = (kind: 'rejected' | 'dependency' | 'invalid-command', code: string, message: string): TerrainTravelResult =>
    ({ kind, issues: [{ code, path: 'command', message }] });
  if (!validCommand(command)) return fail('invalid-command', 'command', 'Unknown or malformed travel command.');
  if (typeof session !== 'string' || !session.trim() || command.guard.session !== session)
    return fail('rejected', 'stale-session', 'Use the current session; invalidate old commands on reset, restore or lock replacement.');
  if (!Number.isSafeInteger(sequence) || sequence < 0 || command.guard.sequence !== sequence)
    return fail('rejected', 'stale-sequence', 'Use the current coordinator command sequence, including after round trips to identical state.');
  if (!sameTerrainSaveValue(value, command.guard.expected)) return fail('rejected', 'stale-command', 'The captured source changed; never replay or redirect travel.');
  if (command.kind === 'restore' && record(value) && value.version === 26)
    return fail('dependency', 'migration-required', 'Preserve the exact raw schema-26 snapshot and use C.0 migration/recovery preparation; this command cannot approve or bypass recovery.');
  const checked = validateTerrainGame(value);
  let source: TerrainGameSave;
  if (checked.valid) source = structuredClone(value as TerrainGameSave);
  else {
    const repaired = command.kind === 'restore' ? restorationSource(value) : null;
    if (!repaired) {
      if (command.kind === 'restore' && checked.issues.some(i => i.code === 'helper-task'))
        return { kind: 'dependency', issues: [...checked.issues, { code: 'helper-recovery-required', path: 'helpers',
          message: 'Keep the original snapshot and seek explicit recovery review. Invalid/stale private work cannot be silently discarded; historical migration must use C.0.' }] };
      return { kind: 'invalid-source', issues: checked.issues };
    }
    source = repaired;
  }
  if (!resolveTerrainGameplay(gameplayContract) || !sameTerrainSaveValue(source.gameplayContract, gameplayContract))
    return fail('rejected', 'gameplay-contract', 'An explicit supported contract matching the source is required.');
  const view = resolveTerrainRoom1(source)!;
  let candidate = structuredClone(source);
  const effects: TerrainTravelEffects = { kind: command.kind, charged: 0, ownership: null, materializedSites: [],
    settledDeliveries: [], pausedHelperIds: [], retiredVisitorIds: [], location: candidate.world.location, room: candidate.room,
    activeSiteId: candidate.activeSiteId, spawn: null, direction: { x: 0, z: -1 }, completion: view.completionPhase(),
    repairedLocation: !sameTerrainSaveValue(value, source) };
  if (command.kind === 'buy-site') {
    const access = view.siteAccess(command.siteId);
    if (access.status === 'owned') return { kind: 'unchanged' };
    if (access.status !== 'ready') return fail('rejected', access.status, 'Site purchase must satisfy the frozen current eligibility and balance.');
    const receipt: SiteOwnership = { id: command.siteId, source: 'purchase', paid: access.price };
    candidate.economy.coins -= access.price; candidate.world.owned.push(receipt);
    effects.charged = access.price; effects.ownership = receipt;
  } else {
    const target: WorldLocation = command.kind === 'travel' ? command.destination : command.destination === 'saved' ? candidate.world.location
      : command.destination === 'museum' ? { kind: 'hub' } : { kind: 'site-camp', siteId: candidate.activeSiteId };
    const moving = !sameTerrainSaveValue(target, candidate.world.location);
    // Resuming a saved cleanup/exit is allowed; redirecting it must not skip C.3D.
    if ((command.kind === 'travel' || moving) && !view.canTravel(target))
      return fail('rejected', 'travel-ineligible', 'Travel requires an owned destination, its own camp for pit entry, and no active cleanup/exit.');
    if (target.kind !== 'hub') {
      const site = view.site(target.siteId);
      if (!site || !view.siteAccess(target.siteId).owned) return fail('rejected', 'site-unavailable', 'Unknown or unowned destination.');
      if (site.requires && !candidate.closedSites.includes(site.requires))
        return fail('rejected', 'site-prerequisite', 'The preceding site must be closed before this site can be visited.');
    }
    if (command.kind === 'travel' && !moving) return { kind: 'unchanged' };
    // Compose departure while still at the validated source location, never
    // commit its intermediate candidate. Private work and assignment survive.
    const helper = candidate.helpers.owned[0];
    if (helper) {
      const result = prepareTerrainHelperCommand(candidate, { kind: 'depart', session, expected: helper }, session);
      if (result.kind === 'helper-prepared') {
        candidate = structuredClone(result.candidate); effects.settledDeliveries = result.effects.settledDeliveries;
        if (helper.phase === 'digging') effects.pausedHelperIds.push(helper.id);
      } else if (result.kind !== 'unchanged') return { kind: 'dependency', issues: [{ code: 'helper-departure', path: 'helpers', message: 'Native helper departure could not be composed; retain the entire source.' }] };
    }
    // The historical travel operation retires paid tours when leaving the
    // museum; restoration retires them regardless of the resumed location.
    if (target.kind !== 'hub' || command.kind === 'restore') {
      const retirement = prepareTerrainVisitorCommand(candidate, { kind: 'retire-paid', reason: 'restore',
        guard: captureTerrainVisitorGuard(candidate, session) }, session, gameplayContract);
      if (retirement.kind === 'prepared') { candidate = structuredClone(retirement.candidate); effects.retiredVisitorIds = retirement.effects.visitorIds; }
      else if (retirement.kind !== 'unchanged') return { kind: 'dependency', issues: [{ code: 'visitor-retirement', path: 'visitors', message: 'Paid-session retirement could not be composed.' }] };
    }
    if (target.kind !== 'hub' && !candidate.terrain[target.siteId]) {
      const content = room1TerrainContent(target.siteId)!;
      // Source validation guarantees neither half exists alone. First camp
      // entry initializes both; returning never generates outcomes again.
      candidate.terrain[target.siteId] = { contractRevision: content.terrain.revision as 1, contentRevision: content.contentRevision as 1, columns: {} };
      candidate.economy.sites[target.siteId] = { layout: content.rewardRevision as 1, levels: content.terrain.layers.length,
        outcomes: Object.fromEntries(room1SoilUnits(content).map(u => [u.id, coinOutcome(candidate.economy.seed, u.id)])), excluded: [], claimed: [] };
      effects.materializedSites.push(target.siteId);
    }
    candidate.world.location = { ...target };
    candidate.room = target.kind === 'hub' ? 'museum' : target.kind === 'site-camp' ? 'outdoors' : 'excavation';
    if (target.kind !== 'hub') candidate.activeSiteId = target.siteId;
  }
  const valid = validateTerrainGame(candidate);
  if (!valid.valid) return { kind: 'invalid-candidate', issues: valid.issues };
  effects.location = candidate.world.location; effects.room = candidate.room; effects.activeSiteId = candidate.activeSiteId;
  effects.completion = resolveTerrainRoom1(candidate)!.completionPhase();
  if (command.kind !== 'buy-site') effects.spawn = resolveTerrainTravelSpawn(candidate);
  return freeze({ kind: 'prepared' as const, candidate, effects });
}
