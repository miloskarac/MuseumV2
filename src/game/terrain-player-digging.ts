// Inactive player contact adapter. Returns terrain proposals, never a complete
// save: the future transaction must settle rewards/custody before publication.
import { resolveTerrainRoom1 } from './terrain-room1-adapter.ts';
import { resolveSavedTerrain } from '../persistence/terrain-save.ts';
import type { TerrainGameSave } from '../persistence/terrain-save.ts';
import { activeTerrainLayer, exposedTerrainBlock, resolveTerrainColumn, applyTerrainDamage } from './terrain.ts';
import type { TerrainBlockIdentity, ColumnTerrainState, TerrainDamageResult } from './terrain.ts';
import type { Point } from './navigation.ts';

// Frozen current PC contract: cadence upgrade never increases contact power.
export const PLAYER_DIG_V1 = Object.freeze({ seconds: 1, contact: 0.72, maxStep: 0.05,
  damage: 1, horizontalReach: 0.65, verticalScale: 1.1, verticalEpsilon: 1e-6, radius: 0.3 });
export type PlayerDigInput = { position: Point; moving: boolean; direction: Point; enabled: boolean };
export type PlayerDigTarget = Readonly<{ session: string; block: TerrainBlockIdentity; expected: ColumnTerrainState }>;
export type PlayerTerrainSwing = Readonly<{ target: PlayerDigTarget; elapsed: number; contacted: boolean }>;
export type PlayerDigContact = { kind: 'applied'; target: PlayerDigTarget; before: ColumnTerrainState } & TerrainDamageResult
  | { kind: 'rejected'; reason: 'invalid-state' | 'inactive' | 'not-stationary' | 'invalid-target' | 'stale-session' | 'out-of-reach' | 'stale-or-locked' };
const point = (p: Point) => !!p && Number.isFinite(p.x) && Number.isFinite(p.z);
const stationary = (input: PlayerDigInput) => !!input && input.enabled === true && input.moving === false
  && point(input.position) && point(input.direction) && input.direction.x === 0 && input.direction.z === 0;

function context(value: unknown) {
  const view = resolveTerrainRoom1(value);
  if (!view) return null;
  const save = value as TerrainGameSave, site = view.site(save.activeSiteId)!;
  const terrain = resolveSavedTerrain(save, site.id)!;
  // A visual/footing compatibility dent, not removed terrain. Clamp to one
  // half-hit so epsilon can never promote partial damage to a completed layer.
  const surface = (id: string) => {
    const column = resolveTerrainColumn(terrain, id);
    if (!column) return null;
    if (column.completedLayers === terrain.contract.layers.length) return site.grid.floorY;
    const dent = Math.min(1, Math.floor(column.damage + 1e-9)) * 0.1;
    return site.grid.floorY * (column.completedLayers + dent) / site.grid.levels;
  };
  const ground = (position: Point): number | null => {
    if (!point(position)) return null;
    const { x, z, columns, rows, tileSize, floorY } = site.grid, back = z + rows * tileSize / 2;
    if (Math.abs(position.x - x) >= columns * tileSize / 2 || position.z >= back || position.z <= z - rows * tileSize / 2) return 0;
    const half = tileSize / 2 + PLAYER_DIG_V1.radius;
    const soil = Math.max(floorY, ...site.cells.filter(c => Math.abs(c.x - position.x) < half
      && Math.abs(c.z - position.z) < half).map(c => surface(c.id)!));
    const ladder = Math.abs(position.x - site.interaction.x) < 0.6
      ? floorY * Math.min(1, (back - position.z) / 0.75) : floorY;
    return Math.max(soil, ladder);
  };
  const horizontal = (id: string, position: Point) => {
    const cell = site.cells.find(c => c.id === id);
    return !cell || !point(position) ? Infinity : Math.hypot(Math.max(0, Math.abs(position.x - cell.x) - site.grid.tileSize / 2),
      Math.max(0, Math.abs(position.z - cell.z) - site.grid.tileSize / 2));
  };
  const reach = (id: string, position: Point, feetY = ground(position)) => {
    const y = surface(id);
    return y !== null && feetY !== null && Number.isFinite(feetY)
      && horizontal(id, position) <= PLAYER_DIG_V1.horizontalReach
      && Math.abs(y - feetY) <= -site.grid.floorY / site.grid.levels * PLAYER_DIG_V1.verticalScale + PLAYER_DIG_V1.verticalEpsilon;
  };
  const active = save.room === 'excavation' && save.world.location.kind === 'site-pit' && save.world.location.siteId === site.id
    && view.siteAccess(site.id).owned && (!site.requires || save.closedSites.includes(site.requires))
    && !save.closedSites.includes(site.id) && !view.allRecovered(site.id);
  return { view, site, terrain, surface, ground, horizontal, reach, active };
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
  const cells = c.site.cells.filter(cell => exposedTerrainBlock(c.terrain, cell.id)?.layer === layer && c.reach(cell.id, input.position))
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
  if (!c.reach(target.block.columnId, input.position)) return { kind: 'rejected', reason: 'out-of-reach' };
  // The existing authority alone decides block existence, exact layer, global
  // layer lock, expected progress, accepted damage and one-block/no-spill change.
  const result = applyTerrainDamage(c.terrain, { target: target.block, expected: target.expected, damage: PLAYER_DIG_V1.damage });
  return result.acceptedDamage > 0 ? { kind: 'applied', target, before: target.expected, ...result }
    : { kind: 'rejected', reason: 'stale-or-locked' };
}
export function applyPlayerDigContact(value: unknown, input: PlayerDigInput, target: PlayerDigTarget, session: string): PlayerDigContact {
  const c = context(value); return c ? contact(c, input, target, session) : { kind: 'rejected', reason: 'invalid-state' };
}
export function stepPlayerTerrainDigging(value: unknown, input: PlayerDigInput, seconds: number,
  swing: PlayerTerrainSwing | null, session: string): { swing: PlayerTerrainSwing | null; contact: PlayerDigContact | null } {
  const c = context(value), idle = { swing: null, contact: null };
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
  const result = hit ? contact(c, input, target, session) : null;
  // Stale contact cancels this swing. Only a later tick may select another block.
  if (result?.kind === 'rejected') return { swing: null, contact: result };
  return { swing: Object.freeze({ target, elapsed, contacted: elapsed >= PLAYER_DIG_V1.contact }), contact: result };
}
