// Inactive player terrain/economy preparation. No storage, committer, UI or RNG.
import { applyPlayerDigContact } from './terrain-player-digging.ts';
import type { PlayerDigInput, PlayerDigTarget, PlayerDigContact } from './terrain-player-digging.ts';
import { activeTerrainLayer, resolveTerrainColumn } from './terrain.ts';
import type { ColumnTerrainState, TerrainBlockIdentity } from './terrain.ts';
import { validateTerrainGame, resolveSavedTerrain, sameTerrainSaveValue, terrainFindExposed } from '../persistence/terrain-save.ts';
import type { TerrainGameSave, TerrainSaveIssue } from '../persistence/terrain-save.ts';
import { room1TerrainContent, room1SoilUnits } from '../persistence/contracts/room1-terrain-v1.ts';
import { freeze } from '../persistence/contracts/journey-v12.ts';
import { terrainFossilExposureEffects } from './terrain-fossils.ts';
import type { TerrainFossilExposureEffects } from './terrain-fossils.ts';

export type PlayerTerrainTransactionCommand = { input: PlayerDigInput; target: PlayerDigTarget };
export type TerrainTransactionEffects = {
  session: string;
  block: TerrainBlockIdentity;
  before: ColumnTerrainState;
  after: ColumnTerrainState;
  acceptedDamage: number;
  completed: boolean;
  reward: { id: string; manifestRevision: number; levels: number; outcome: number;
    status: 'partial' | 'credited' | 'zero'; credited: number; coinsBefore: number; coinsAfter: number };
  // Derived transition information only; no discovery/custody command is run.
  newlyExposedDiscoveryIds: string[];
  fossils: TerrainFossilExposureEffects;
  actor: 'player' | 'helper' | 'cleanup';
  helperTasks: { helperId: string; taskId: number; privateWork: number; reason: 'completed' | 'player-contention' | 'layer-advanced' }[];
  deliveryClaims: string[];
  pendingDependencies: TerrainSaveIssue[];
};
export type TerrainTransactionResult =
  | { kind: 'prepared'; candidate: TerrainGameSave; effects: TerrainTransactionEffects }
  | { kind: 'invalid-source' | 'rejected' | 'blocked'; issues: TerrainSaveIssue[] };
const exact = (v: unknown, keys: string[]) => !!v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));

// Prepare once from the currently published snapshot. Pass the complete candidate
// to createCommitter.commit and publish these effects ONLY in its success callback.
// On failed writes, flush the pending committer; never re-run this command to retry.
export function preparePlayerTerrainTransaction(value: unknown, command: PlayerTerrainTransactionCommand,
  session: string): TerrainTransactionResult {
  const fail = (kind: 'rejected' | 'blocked', code: string, path: string, message: string): TerrainTransactionResult =>
    ({ kind, issues: [{ code, path, message }] });
  const checked = validateTerrainGame(value);
  if (checked.valid === false) return { kind: 'invalid-source', issues: checked.issues };
  if (!exact(command, ['input', 'target']) || !exact(command?.target, ['session', 'block', 'expected'])
    || !exact(command?.target?.block, ['siteId', 'contractRevision', 'columnId', 'layer'])
    || !exact(command?.target?.expected, ['completedLayers', 'damage'])
    || !exact(command?.input, ['position', 'moving', 'direction', 'enabled'])
    || typeof session !== 'string' || !session.trim() || typeof command.target.session !== 'string')
    return fail('rejected', 'invalid-command', 'command', 'An exact captured player target, input and current session are required.');
  // Validation may pause helpers for loading. A transaction preserves the input's
  // runtime helper phase and all unrelated state instead of publishing that reader normalization.
  const source = structuredClone(value as TerrainGameSave);
  const hit = applyPlayerDigContact(source, command.input, command.target, session);
  if (hit.kind === 'rejected') return fail('rejected', hit.reason, 'command.target', `Player contact rejected: ${hit.reason}.`);
  return finishTerrainExcavation(source, hit, session);
}

// Internal settlement boundary shared by validated player/helper commands. The
// supplied hit must be the authority's result against this isolated source copy;
// callers must not construct hits from UI data or publish this function directly.
export function finishTerrainExcavation(source: TerrainGameSave, hit: Extract<PlayerDigContact, { kind: 'applied' }>,
  session: string, helperActor?: { helperId: string; taskId: number }, actor: TerrainTransactionEffects['actor'] = helperActor ? 'helper' : 'player'): TerrainTransactionResult {
  const fail = (kind: 'rejected' | 'blocked', code: string, path: string, message: string): TerrainTransactionResult =>
    ({ kind, issues: [{ code, path, message }] });
  const { siteId, columnId, layer } = hit.target.block;
  const content = room1TerrainContent(siteId)!;
  const unit = room1SoilUnits(content).find(u => u.columnId === columnId && u.layer === layer);
  const manifest = source.economy.sites[siteId];
  if (!unit || manifest.layout !== content.rewardRevision || manifest.levels !== content.terrain.layers.length)
    return fail('blocked', 'reward-contract', `economy.sites.${siteId}`, 'Terrain and historical reward identities must resolve to the same site contract.');
  const completed = hit.removedBlock !== null;
  const outcome = manifest.outcomes[unit.id];
  // Existing manifests already encode probability/value. Consume the saved outcome,
  // never generate a manifest or call the live normalized-dig economy transition.
  // In a valid source, excluded/claimed identities are already-cleared blocks and
  // cannot be targeted. Keep that boundary explicit instead of silently repairing it.
  if (manifest.excluded.includes(unit.id) || manifest.claimed.includes(unit.id))
    return fail('blocked', 'reward-already-settled', `economy.sites.${siteId}`, 'This reward identity is already excluded or claimed.');
  const credited = completed ? outcome : 0;
  if (!Number.isSafeInteger(credited) || credited < 0 || !Number.isSafeInteger(source.economy.coins + credited))
    return fail('blocked', 'wallet-overflow', 'economy.coins', 'The reward cannot be added safely to the wallet.');
  const candidate: TerrainGameSave = { ...source,
    terrain: { ...source.terrain, [siteId]: { ...source.terrain[siteId], columns: hit.state.columns } },
    economy: credited === 0 ? source.economy : { ...source.economy, coins: source.economy.coins + credited,
      sites: { ...source.economy.sites, [siteId]: { ...manifest, claimed: [...manifest.claimed, unit.id] } } } };
  const helperTasks: TerrainTransactionEffects['helperTasks'] = [], deliveryClaims: string[] = [];
  const previousLayer = activeTerrainLayer(resolveSavedTerrain(source, siteId)!), nextLayer = activeTerrainLayer(hit.state);
  candidate.helpers = { ...source.helpers, owned: source.helpers.owned.map(h => {
    const task = h.task;
    if (!task || task.target.siteId !== siteId) return h;
    const ownCompletion = helperActor?.helperId === h.id && helperActor.taskId === task.id;
    const staleColumn = !sameTerrainSaveValue(resolveTerrainColumn(hit.state, task.target.columnId), task.start);
    const staleLayer = task.target.layer !== nextLayer;
    if (!ownCompletion && !staleColumn && !staleLayer) return h;
    helperTasks.push({ helperId: h.id, taskId: task.id, privateWork: task.work,
      reason: ownCompletion ? 'completed' : previousLayer !== nextLayer && staleLayer ? 'layer-advanced' : 'player-contention' });
    return { ...h, task: null, phase: 'idle' as const };
  }) };
  if (helperActor) {
    candidate.custody = { ...source.custody };
    for (const find of content.finds) {
      const id = find.discoveryId;
      if (!terrainFindExposed(source, id) && terrainFindExposed(candidate, id) && !source.cleaning[id]
        && !candidate.collected.includes(id) && !candidate.custody[id]) {
        candidate.custody[id] = { siteId, location: 'delivery', helperId: 'helper-1' }; deliveryClaims.push(id);
      }
    }
  }
  const valid = validateTerrainGame(candidate);
  if (valid.valid === false) return { kind: 'blocked', issues: valid.issues.map(i => ({ ...i,
    code: `candidate-${i.code}`, message: `${i.message} Dependent state must be integrated before this transition can be prepared.` })) };
  const fossils = terrainFossilExposureEffects(source, candidate);
  if (!fossils) return fail('blocked', 'fossil-contract', 'gameplayContract', 'Candidate fossil exposure could not be resolved consistently.');
  const newlyExposedDiscoveryIds = fossils.newlyExposed.map(f => f.id);
  const effects: TerrainTransactionEffects = {
    session, actor, helperTasks, deliveryClaims,
    block: { ...hit.target.block }, before: { ...hit.before }, after: { ...hit.state.columns[columnId] },
    acceptedDamage: hit.acceptedDamage, completed,
    reward: { id: unit.id, manifestRevision: manifest.layout, levels: manifest.levels, outcome,
      status: !completed ? 'partial' : credited > 0 ? 'credited' : 'zero', credited,
      coinsBefore: source.economy.coins, coinsAfter: candidate.economy.coins }, newlyExposedDiscoveryIds, fossils,
    pendingDependencies: [...new Set([...fossils.newlyVisible, ...fossils.newlyExposed].map(f => f.id))].map(id => ({ code: 'fossil-transition-pending', path: `discoveries.${id}`,
      message: 'Application presentation must consume terrain, helper and fossil effects together only after persistence.' })),
  };
  return freeze({ kind: 'prepared' as const, candidate, effects });
}
