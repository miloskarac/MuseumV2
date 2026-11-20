import { parseSchema26TerrainSource } from './contracts/room1-save-v26.ts';
import type { Room1GameSave } from '../game/room1-economy.ts';
import { ROOM1_TERRAIN_V1, columnFromLegacyProgress, legacyProgressFromColumn, legacyTerrainObservation,
  room1TerrainContent } from './contracts/room1-terrain-v1.ts';
import { sameTerrainSaveValue, validateTerrainGame } from './terrain-save.ts';
import type { TerrainGameSave, TerrainHelperTask, TerrainSaveIssue } from './terrain-save.ts';
import { ROOM1_GAMEPLAY_REFERENCE } from '../game/terrain-progression.ts';

export type TerrainMigrationResult = { kind: 'migrated'; save: TerrainGameSave; notices: TerrainSaveIssue[] }
  | { kind: 'blocked' | 'invalid'; issues: TerrainSaveIssue[] };

function recoveryIssues(before: unknown, after: unknown, path = '$'): TerrainSaveIssue[] {
  if (sameTerrainSaveValue(before, after)) return [];
  if (before && after && typeof before === 'object' && typeof after === 'object') {
    const previous = before as Record<string, unknown>, next = after as Record<string, unknown>;
    const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
    return [...keys].flatMap(key => recoveryIssues(previous[key], next[key], `${path}.${key}`));
  }
  return [{ code: 'source-recovery-required', path, message:
    `The historical reader would change ${JSON.stringify(before)} to ${JSON.stringify(after)}. Retain the source and resolve this recovery explicitly; no task, assignment or location is changed by migration.` }];
}

// Offline conversion only. No StoragePort, clock, rewards command or loader.
// A failed conversion returns diagnostics, never a partly migrated save.
export function migrateSchema26Terrain(source: Room1GameSave): TerrainMigrationResult {
  const issues: TerrainSaveIssue[] = [], notices: TerrainSaveIssue[] = [];
  try {
    if (source?.version !== 26) return { kind: 'invalid', issues: [{ code: 'source-version', path: 'version', message: 'Only schema 26 may be migrated; double migration is rejected.' }] };
    const old = structuredClone(source), parsed = parseSchema26TerrainSource(JSON.stringify(old));
    if (!parsed) return { kind: 'invalid', issues: [{ code: 'source-invalid', path: '$', message: 'Source fails the existing schema-26 reader.' }] };
    // Existing load pauses tasks. Accept only that phase transition, never its
    // permissive deletion of invalid tasks or assignment/location recovery.
    const paused = { ...old, helpers: { ...old.helpers, owned: old.helpers.owned.map(h => ({ ...h, phase: h.task ? 'paused' : 'idle' })) } };
    const recovery = recoveryIssues(paused, parsed);
    if (recovery.length) return { kind: 'blocked', issues: recovery };
    const terrain: TerrainGameSave['terrain'] = {};
    for (const site of ROOM1_TERRAIN_V1) {
      if (!Object.hasOwn(old.economy.sites, site.siteId)) continue;
      const layers = site.terrain.layers.length, columns: Record<string, ReturnType<typeof columnFromLegacyProgress>> = {};
      for (const id of site.terrain.columnIds) {
        if (!Object.hasOwn(old.dig, id)) continue;
        const progress = old.dig[id], column = columnFromLegacyProgress(progress, layers), legacy = legacyTerrainObservation(progress, layers);
        columns[id] = column;
        if (legacyProgressFromColumn(column, layers) !== progress) issues.push({ code: 'fraction-not-reversible', path: `dig.${id}`,
          message: `Progress ${progress} cannot be represented exactly with historical depth ${layers}; no rounding is permitted.` });
        if (legacy.completedLayers !== column.completedLayers || legacy.rewardLayers.some((cleared, layer) => cleared !== (column.completedLayers > layer)))
          issues.push({ code: 'legacy-boundary-conflict', path: `dig.${id}`, message:
            `Progress ${progress}, depth ${layers}: strict completed=${column.completedLayers}, tileDepth completed=${legacy.completedLayers}, reward cleared=${legacy.rewardLayers.join(',')}. Legacy epsilon and strict coverage disagree; retain schema 26 pending an explicit compatibility policy.` });
        else if (column.damage !== legacy.hits) notices.push({ code: 'off-grid-progress-preserved', path: `dig.${id}`, message:
          `Preserved exact damage ${column.damage}; legacy tileDepth displays ${legacy.hits} whole hits. Future continuous contacts differ from legacy snapping and are not activated here.` });
      }
      terrain[site.siteId] = { contractRevision: 1, contentRevision: 1, columns };
    }
    if (issues.length) return { kind: 'blocked', issues };
    const { version: _version, dig: _dig, helpers, ...base } = old;
    const candidate: TerrainGameSave = { ...base, version: 27, gameplayContract: ROOM1_GAMEPLAY_REFERENCE, terrain,
      helpers: { ...helpers, version: 2, owned: helpers.owned.map(h => {
        const t = h.task;
        const task: TerrainHelperTask | null = t ? { id: t.id,
          target: { siteId: t.siteId, contractRevision: 1, columnId: t.cellId, layer: t.layer },
          start: columnFromLegacyProgress(t.start, room1TerrainContent(t.siteId)!.terrain.layers.length),
          work: t.work, required: t.required } : null;
        return { ...h, phase: task ? 'paused' : 'idle', task };
      }) } };
    const checked = validateTerrainGame(candidate);
    if (checked.valid === false) return { kind: 'blocked', issues: checked.issues };
    return { kind: 'migrated', save: checked.save, notices };
  } catch { return { kind: 'invalid', issues: [{ code: 'source-malformed', path: '$', message: 'Malformed source; no conversion or recovery was applied.' }] }; }
}
