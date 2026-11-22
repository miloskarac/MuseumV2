// Inactive fossil queries and candidate preparation. No scene, storage or live selectors.
import { findBurial } from './burial.ts';
import { createTerrainGeometry } from './terrain-geometry.ts';
import { createSiteTerrain, resolveTerrainColumn } from './terrain.ts';
import type { SiteTerrainState } from './terrain.ts';
import type { DigSite } from '../content/journey.ts';
import type { BrushPoint } from './journey.ts';
import { ROOM1_PLAY_V1 } from '../persistence/contracts/room1-play-v1.ts';
import { room1TerrainContent } from '../persistence/contracts/room1-terrain-v1.ts';
import { CLEANING_AREAS, freeze } from '../persistence/contracts/journey-v12.ts';
import { validateTerrainGame, resolveSavedTerrain, terrainFindExposed } from '../persistence/terrain-save.ts';
import type { TerrainGameSave, TerrainSaveIssue } from '../persistence/terrain-save.ts';

// Low-level query for an explicitly resolved terrain/burial pair, including
// synthetic multi-depth contracts. Runtime Room 1 resolution below uses only frozen content.
export function queryTerrainFossilExposure(terrain: SiteTerrainState, site: DigSite, id: string) {
  const geometry = createTerrainGeometry(terrain, site, 'flat');
  if (!geometry || site.grid.levels !== geometry.depth.layerCount || site.grid.floorY !== geometry.depth.floorY
    || !site.requiredDiscoveryIds.includes(id) || !site.cells.some(c => c.discoveryId === id)) return null;
  const snapshot = structuredClone(site), placement = snapshot.burial?.[id];
  if (placement && !['x', 'z'].includes(placement.axis)) return null;
  try {
    const burial = findBurial(snapshot, id);
    const coverage = burial.coverage.map(({ cell, firstLayer, lastLayer }) => {
      const completedLayers = resolveTerrainColumn(geometry.terrain, cell.id)!.completedLayers;
      return { columnId: cell.id, firstLayer, lastLayer, completedLayers,
        visible: completedLayers > firstLayer, uncovered: completedLayers > lastLayer };
    });
    if (coverage.some(c => c.firstLayer < 0 || c.lastLayer >= geometry.depth.layerCount || c.firstLayer > c.lastLayer)) return null;
    const visible = coverage.some(c => c.visible), exposed = coverage.every(c => c.uncovered);
    return Object.freeze({ coverage: freeze(coverage), visible, exposed, partiallyVisible: visible && !exposed, heightAt: burial.heightAt });
  } catch { return null; }
}

export function resolveTerrainFossils(value: unknown) {
  const checked = validateTerrainGame(value);
  if (checked.valid === false) return null;
  const save = freeze(structuredClone(value as TerrainGameSave)), content = ROOM1_PLAY_V1;
  const findings = content.discoveries.map(definition => {
    const site = content.sites.find(s => s.requiredDiscoveryIds.includes(definition.id))!;
    const terrain = resolveSavedTerrain(save, site.id) ?? createSiteTerrain(room1TerrainContent(site.id)!.terrain)!;
    const exposure = queryTerrainFossilExposure(terrain, site, definition.id);
    // Fail closed if the footprint and historical save-coverage contracts disagree.
    if (!exposure || exposure.exposed !== terrainFindExposed(save, definition.id)) return null;
    const parts = content.parts.filter(p => p.discoveryId === definition.id), partIds = parts.map(p => p.id);
    const exhibit = content.exhibits.find(e => e.parts.some(p => partIds.includes(p)))!;
    const collected = save.collected.includes(definition.id), custody = save.custody[definition.id] ?? null;
    const mask = save.cleaning[definition.id] ?? Object.freeze([] as number[]), clean = exposure.exposed && (collected || mask.length === CLEANING_AREAS.length);
    const available = exposure.exposed && !collected && !custody;
    const activeSite = save.activeSiteId === site.id;
    const manual = available && activeSite && save.room === 'excavation';
    const stored = !collected && exposure.exposed && activeSite && custody?.location === 'storage'
      && custody.siteId === site.id && (save.room === 'excavation' || save.room === 'outdoors');
    return Object.freeze({ id: definition.id, partIds: freeze(partIds), exhibitId: exhibit.id,
      siteId: site.id, contentRevision: room1TerrainContent(site.id)!.contentRevision, exposure,
      visibleInPit: exposure.visible && !collected && !custody, available, collected, custody,
      placedPartIds: freeze(partIds.filter(p => save.placed.includes(p))),
      cleaning: Object.freeze({ mask, progress: collected ? 1 : mask.length / CLEANING_AREAS.length, clean,
        readyToCollect: clean && !collected }),
      canBrush: (manual || stored) && !clean, canCollect: (manual || stored) && clean,
      access: manual ? 'pit' as const : stored ? 'storage' as const : null });
  });
  if (findings.some(f => f === null)) return null;
  const finds = Object.freeze(findings.filter(f => f !== null));
  return Object.freeze({ finds, find: (id: string) => finds.find(f => f.id === id) ?? null,
    manualDiscovery: () => finds.find(f => f.available && f.siteId === save.activeSiteId) ?? null,
    stored: (siteId = save.activeSiteId) => finds.filter(f => f.custody?.siteId === siteId && f.custody.location === 'storage'),
    carried: (helperId = 'helper-1') => finds.filter(f => f.custody?.location === 'delivery' && f.custody.helperId === helperId) });
}

export type TerrainFossilExposureEffects = {
  newlyVisible: { id: string; siteId: string }[];
  newlyExposed: { id: string; siteId: string }[];
  newlyAvailable: { id: string; siteId: string }[];
};
// Events require a before/after transition. Resolving/loading an exposed snapshot
// alone never emits a discovery, nor does comparing that snapshot with itself.
export function terrainFossilExposureEffects(before: unknown, after: unknown): TerrainFossilExposureEffects | null {
  const previous = resolveTerrainFossils(before), next = resolveTerrainFossils(after);
  if (!previous || !next) return null;
  const identity = (f: typeof next.finds[number]) => ({ id: f.id, siteId: f.siteId });
  return freeze({ newlyVisible: next.finds.filter(f => f.visibleInPit && !previous.find(f.id)!.visibleInPit).map(identity),
    newlyExposed: next.finds.filter(f => f.exposure.exposed && !previous.find(f.id)!.exposure.exposed).map(identity),
    newlyAvailable: next.finds.filter(f => f.available && !previous.find(f.id)!.available).map(identity) });
}

export type TerrainFossilCommand = { kind: 'brush'; id: string; from: BrushPoint; to: BrushPoint }
  | { kind: 'collect'; id: string }
  // Explicit historical recovery/travel settlement only, not a helper movement command.
  | { kind: 'settle-deliveries'; reason: 'restore' | 'travel' | 'assignment-change'; helperId?: string };
export type TerrainFossilCommandResult =
  | { kind: 'prepared'; candidate: TerrainGameSave; effects: { kind: TerrainFossilCommand['kind']; ids: string[];
      retiredHelperTasks: { helperId: string; taskId: number; privateWork: number; reason: 'site-recovered' }[] };
      pendingDependencies: TerrainSaveIssue[] }
  | { kind: 'unchanged' }
  | { kind: 'invalid-source' | 'rejected' | 'blocked'; issues: TerrainSaveIssue[] };

export function prepareTerrainFossilCommand(value: unknown, command: TerrainFossilCommand): TerrainFossilCommandResult {
  const fail = (code: string, path: string, message: string): TerrainFossilCommandResult => ({ kind: 'rejected', issues: [{ code, path, message }] });
  const checked = validateTerrainGame(value);
  if (checked.valid === false) return { kind: 'invalid-source', issues: checked.issues };
  const view = resolveTerrainFossils(value);
  if (!view) return fail('fossil-contract', 'gameplayContract', 'Burial and saved coverage contracts disagree.');
  if (!command || !['brush', 'collect', 'settle-deliveries'].includes(command.kind)) return fail('command', 'command', 'Unknown fossil command.');
  // Preserve runtime helper phases instead of applying load-time normalization.
  const candidate = structuredClone(value as TerrainGameSave);
  const retiredHelperTasks: { helperId: string; taskId: number; privateWork: number; reason: 'site-recovered' }[] = [];
  let ids: string[];
  if (command.kind === 'settle-deliveries') {
    if (!['restore', 'travel', 'assignment-change'].includes(command.reason)
      || command.helperId !== undefined && !candidate.helpers.owned.some(h => h.id === command.helperId))
      return fail('delivery-context', 'command', 'An explicit historical settlement reason and known helper are required.');
    ids = Object.keys(candidate.custody).filter(id => { const c = candidate.custody[id];
      return c.location === 'delivery' && (command.helperId === undefined || c.helperId === command.helperId); });
    if (!ids.length) return { kind: 'unchanged' };
    for (const id of ids) candidate.custody[id] = { siteId: candidate.custody[id].siteId, location: 'storage' };
  } else {
    const find = view.find(command.id);
    if (!find) return fail('unknown-find', 'command.id', 'Unknown fossil identity under this content contract.');
    if (find.collected) return { kind: 'unchanged' };
    if (command.kind === 'collect') {
      if (!find.canCollect) return fail('not-collectible', `cleaning.${command.id}`, 'The active pit/storage fossil must be fully exposed and cleaned.');
      delete candidate.cleaning[command.id]; delete candidate.custody[command.id]; candidate.collected.push(command.id);
      // Last collection starts the derived completion lifecycle. Retire its task
      // BEFORE validating/persisting, never publish a recovered site with stale work.
      const site = room1TerrainContent(find.siteId)!;
      if (site.finds.every(f => candidate.collected.includes(f.discoveryId) && !candidate.cleaning[f.discoveryId]
        && terrainFindExposed(candidate, f.discoveryId))) {
        candidate.helpers.owned = candidate.helpers.owned.map(h => {
          if (h.task?.target.siteId !== find.siteId) return h;
          retiredHelperTasks.push({ helperId: h.id, taskId: h.task.id, privateWork: h.task.work, reason: 'site-recovered' });
          return { ...h, task: null, phase: 'idle' as const };
        });
      }
    } else {
      if (!find.access) return fail('not-cleanable', `cleaning.${command.id}`, 'This fossil is buried, in delivery, or outside the active pit/storage.');
      if (find.cleaning.clean) return { kind: 'unchanged' };
      if (!command.from || !command.to || ![command.from.x, command.from.y, command.to.x, command.to.y]
        .every(n => Number.isFinite(n) && n >= 0 && n <= 1)) return fail('brush-coordinates', 'command', 'Brush coordinates must be finite normalized points.');
      // Same segment-to-mask operation as journey.brush, using the frozen cleaning
      // contract. No live schema selector or normalized-dig proxy is involved.
      const { columns, rows, brushRadius, completion } = ROOM1_PLAY_V1.cleaning;
      const ax = command.from.x * columns, ay = command.from.y * rows;
      const dx = command.to.x * columns - ax, dy = command.to.y * rows - ay, lengthSquared = dx * dx + dy * dy;
      const cleaned = new Set(find.cleaning.mask);
      for (const index of CLEANING_AREAS) {
        const x = index % columns + 0.5, y = Math.floor(index / columns) + 0.5;
        const t = lengthSquared ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lengthSquared)) : 0;
        if (Math.hypot(x - ax - t * dx, y - ay - t * dy) <= brushRadius) cleaned.add(index);
      }
      if (cleaned.size === find.cleaning.mask.length) return { kind: 'unchanged' };
      candidate.cleaning[command.id] = cleaned.size / CLEANING_AREAS.length >= completion ? [...CLEANING_AREAS] : [...cleaned].sort((a, b) => a - b);
    }
    ids = [command.id];
  }
  const valid = validateTerrainGame(candidate);
  if (valid.valid === false) return { kind: 'blocked', issues: valid.issues };
  return freeze({ kind: 'prepared' as const, candidate, effects: { kind: command.kind, ids, retiredHelperTasks }, pendingDependencies: [{
    code: 'fossil-application-command-pending', path: '$',
    message: 'Application orchestration must persist this candidate before publishing effects. Travel/assignment changes must be composed atomically with delivery settlement.' }] });
}
