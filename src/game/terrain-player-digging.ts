// Inactive player contact adapter. Returns terrain proposals, never a complete
// save: the future transaction must settle rewards/custody before publication.
import { resolveRoom1TerrainGeometry } from './terrain-room1-adapter.ts';
import { TERRAIN_SUPPORT_V1, finiteTerrainPoint } from './terrain-geometry.ts';
import type { TerrainGameSave } from '../persistence/terrain-save.ts';
import { activeTerrainLayer, exposedTerrainBlock, resolveTerrainColumn, applyTerrainDamage } from './terrain.ts';
import type { TerrainBlockIdentity, ColumnTerrainState, TerrainDamageResult } from './terrain.ts';
import type { Point } from './navigation.ts';
import { TERRAIN_SETTLING_V1 } from './terrain-movement.ts';

// Frozen current PC contract: cadence upgrade never increases contact power.
export const PLAYER_DIG_V1 = Object.freeze({ seconds: 1, contact: 0.72, maxStep: 0.05,
  damage: 1, horizontalReach: TERRAIN_SUPPORT_V1.horizontalReach, verticalScale: TERRAIN_SUPPORT_V1.verticalScale,
  verticalEpsilon: TERRAIN_SUPPORT_V1.verticalEpsilon, radius: TERRAIN_SUPPORT_V1.radius });
export type PlayerDigInput = { position: Point & { y?: number }; moving: boolean; direction: Point; enabled: boolean };
export type PlayerDigTarget = Readonly<{ session: string; block: TerrainBlockIdentity; expected: ColumnTerrainState }>;
export type PlayerTerrainSwing = Readonly<{ target: PlayerDigTarget; elapsed: number; contacted: boolean }>;
export type PlayerDigContact = { kind: 'applied'; target: PlayerDigTarget; before: ColumnTerrainState } & TerrainDamageResult
  | { kind: 'rejected'; reason: 'invalid-state' | 'inactive' | 'not-stationary' | 'invalid-target' | 'stale-session' | 'out-of-reach' | 'stale-or-locked' };
const stationary = (input: PlayerDigInput) => !!input && input.enabled === true && input.moving === false
  && finiteTerrainPoint(input.position) && finiteTerrainPoint(input.direction) && input.direction.x === 0 && input.direction.z === 0;

function context(value: unknown) {
  const resolved = resolveRoom1TerrainGeometry(value);
  if (!resolved) return null;
  const { view, site, terrain, geometry } = resolved, save = value as TerrainGameSave;
  const active = save.room === 'excavation' && save.world.location.kind === 'site-pit' && save.world.location.siteId === site.id
    && view.siteAccess(site.id).owned && (!site.requires || save.closedSites.includes(site.requires))
    && !save.closedSites.includes(site.id) && !view.allRecovered(site.id);
  return { view, site, terrain, surface: geometry.surfaceHeight, ground: geometry.groundHeight,
    horizontal: geometry.horizontalDistance, reach: geometry.withinPlayerReach,
    contactReach: (id: string, p: PlayerDigInput['position']) => geometry.withinPlayerReach(id, p)
      && (p.y === undefined || geometry.withinPlayerReach(id, p, p.y - TERRAIN_SETTLING_V1.footOffset)), active };
}

// Movement/support queries deliberately have no active-layer or digging gate.
// They neither decide walkability nor change the live movement implementation.
export function playerTerrainGeometry(value: unknown) {
  const c = context(value);
  return c ? { surfaceHeight: c.surface, groundHeight: c.ground, withinReach: c.reach } : null;
}
function select(c: NonNullable<ReturnType<typeof context>>, input: PlayerDigInput, session: string): PlayerDigTarget | null {
  if (!stationary(input) || !c.active || !session) return null;
  const layer = activeTerrainLayer(c.terrain);
  const cells = c.site.cells.filter(cell => exposedTerrainBlock(c.terrain, cell.id)?.layer === layer && c.contactReach(cell.id, input.position))
    .sort((a, b) => c.horizontal(a.id, input.position) - c.horizontal(b.id, input.position)
      || Math.hypot(input.position.x - a.x, input.position.z - a.z) - Math.hypot(input.position.x - b.x, input.position.z - b.z));
  const cell = cells[0];
  return cell ? Object.freeze({ session, block: Object.freeze({ siteId: c.site.id, contractRevision: c.terrain.contract.revision,
    columnId: cell.id, layer: layer! }), expected: Object.freeze({ ...resolveTerrainColumn(c.terrain, cell.id)! }) }) : null;
}
export function selectPlayerDigTarget(value: unknown, input: PlayerDigInput, session: string): PlayerDigTarget | null {
  const c = context(value); return c ? select(c, input, session) : null;
}
function contact(c: NonNullable<ReturnType<typeof context>>, input: PlayerDigInput, target: PlayerDigTarget, session: string): PlayerDigContact {
  if (!stationary(input)) return { kind: 'rejected', reason: 'not-stationary' };
  if (!c.active) return { kind: 'rejected', reason: 'inactive' };
  if (!target?.block || !target.expected || target.block.siteId !== c.site.id || target.block.contractRevision !== c.terrain.contract.revision
    || !c.site.cells.some(cell => cell.id === target.block.columnId)) return { kind: 'rejected', reason: 'invalid-target' };
  if (!session || target.session !== session) return { kind: 'rejected', reason: 'stale-session' };
  if (!c.contactReach(target.block.columnId, input.position)) return { kind: 'rejected', reason: 'out-of-reach' };
  // The existing authority alone decides block existence, exact layer, global
  // layer lock, expected progress, accepted damage and one-block/no-spill change.
  const result = applyTerrainDamage(c.terrain, { target: target.block, expected: target.expected, damage: PLAYER_DIG_V1.damage });
  return result.acceptedDamage > 0 ? { kind: 'applied', target, before: target.expected, ...result }
    : { kind: 'rejected', reason: 'stale-or-locked' };
}
export function applyPlayerDigContact(value: unknown, input: PlayerDigInput, target: PlayerDigTarget, session: string): PlayerDigContact {
  const c = context(value); return c ? contact(c, input, target, session) : { kind: 'rejected', reason: 'invalid-state' };
}
// Wind-up/contact intent only. The coordinator submits the original target to
// preparePlayerTerrainTransaction once, retaining this clock until persistence.
export function stepPlayerTerrainDigIntent(value: unknown, input: PlayerDigInput, seconds: number,
  swing: PlayerTerrainSwing | null, session: string): { swing: PlayerTerrainSwing | null; target: PlayerDigTarget | null } {
  const c = context(value), idle = { swing: null, target: null };
  if (!c || !c.active || !stationary(input) || !session || !Number.isFinite(seconds) || seconds <= 0) return idle;
  if (swing && (!Number.isFinite(swing.elapsed) || swing.elapsed < 0 || swing.elapsed > PLAYER_DIG_V1.seconds
    || typeof swing.contacted !== 'boolean' || swing.contacted !== (swing.elapsed >= PLAYER_DIG_V1.contact)
    || swing.target?.session !== session || swing.target.block?.siteId !== c.site.id)) return idle;
  const continuing = swing && swing.elapsed < PLAYER_DIG_V1.seconds;
  const target = continuing ? swing.target : select(c, input, session);
  if (!target) return idle;
  const previous = continuing ? swing.elapsed : 0;
  const elapsed = Math.min(PLAYER_DIG_V1.seconds, previous + Math.min(seconds, PLAYER_DIG_V1.maxStep) * c.view.effects.shovel);
  const hit = previous < PLAYER_DIG_V1.contact && elapsed >= PLAYER_DIG_V1.contact;
  return { swing: Object.freeze({ target, elapsed, contacted: elapsed >= PLAYER_DIG_V1.contact }), target: hit ? target : null };
}
export function stepPlayerTerrainDigging(value: unknown, input: PlayerDigInput, seconds: number,
  swing: PlayerTerrainSwing | null, session: string): { swing: PlayerTerrainSwing | null; contact: PlayerDigContact | null } {
  const intent = stepPlayerTerrainDigIntent(value, input, seconds, swing, session);
  const result = intent.target ? applyPlayerDigContact(value, input, intent.target, session) : null;
  // Preserve the original API's rejection and cancellation semantics.
  return { swing: result?.kind === 'rejected' ? null : intent.swing, contact: result };
}
