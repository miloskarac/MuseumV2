// Inactive native dispatch. Rules and diagnostics remain owned by their preparers.
import { preparePlayerTerrainTransaction } from '../game/terrain-transactions.ts';
import type { PlayerTerrainTransactionCommand } from '../game/terrain-transactions.ts';
import { prepareTerrainHelperCommand } from '../game/terrain-helpers.ts';
import type { TerrainHelperCommand } from '../game/terrain-helpers.ts';
import { prepareTerrainFossilCommand } from '../game/terrain-fossils.ts';
import type { TerrainFossilCommand } from '../game/terrain-fossils.ts';
import { prepareTerrainMuseumCommand } from '../game/terrain-museum.ts';
import type { TerrainMuseumAction } from '../game/terrain-museum.ts';
import { prepareTerrainVisitorCommand } from '../game/terrain-visitors.ts';
import type { TerrainVisitorAction } from '../game/terrain-visitors.ts';
import { prepareTerrainTravelCommand } from '../game/terrain-travel.ts';
import type { TerrainTravelAction } from '../game/terrain-travel.ts';
import { prepareTerrainSiteCompletion } from '../game/terrain-site-completion.ts';
import type { TerrainCompletionCommand } from '../game/terrain-site-completion.ts';
import type { TerrainGameSave, TerrainSaveIssue } from '../persistence/terrain-save.ts';

export type TerrainNativeCommand =
  | { family: 'player'; command: PlayerTerrainTransactionCommand }
  | { family: 'helper'; command: TerrainHelperCommand }
  | { family: 'fossil'; command: TerrainFossilCommand }
  | { family: 'museum'; command: TerrainMuseumAction }
  | { family: 'visitor'; command: TerrainVisitorAction }
  | { family: 'travel'; command: TerrainTravelAction }
  | { family: 'completion'; command: TerrainCompletionCommand };
export type TerrainNativeResult = ReturnType<typeof preparePlayerTerrainTransaction | typeof prepareTerrainHelperCommand
  | typeof prepareTerrainFossilCommand | typeof prepareTerrainMuseumCommand | typeof prepareTerrainVisitorCommand
  | typeof prepareTerrainTravelCommand | typeof prepareTerrainSiteCompletion>;
export type TerrainNativePrepared = Extract<TerrainNativeResult, { candidate: TerrainGameSave }>;
export const terrainDiagnostic = (code: string, message: string): { kind: 'rejected'; issues: TerrainSaveIssue[] } =>
  ({ kind: 'rejected', issues: [{ code, path: 'coordinator', message }] });
export function isTerrainPrepared(result: TerrainNativeResult): result is TerrainNativePrepared {
  return result.kind === 'prepared' || result.kind === 'helper-prepared' || result.kind === 'lifecycle-prepared';
}
export function prepareNativeTerrainCommand(save: TerrainGameSave, operation: TerrainNativeCommand,
  session: string, sequence: number): TerrainNativeResult {
  if (!operation?.command) return terrainDiagnostic('command', 'A typed native command is required.');
  const guard = { session, expected: save };
  switch (operation.family) {
    case 'player': return preparePlayerTerrainTransaction(save, operation.command, session);
    case 'helper':
      // Departure is an intermediate proposal, never an independent durable event.
      if (operation.command.kind === 'depart') return { kind: 'dependency', issues: [{ code: 'atomic-travel', path: 'command',
        message: 'Use native travel/restoration to compose departure and location in one candidate.' }] };
      return prepareTerrainHelperCommand(save, operation.command, session);
    case 'fossil':
      if (operation.command.kind === 'settle-deliveries') return { kind: 'dependency', issues: [{ code: 'atomic-custody', path: 'command',
        message: 'Use travel/restoration, helper assignment or helper deposit to settle custody with its authorized transition.' }] };
      return prepareTerrainFossilCommand(save, operation.command);
    case 'museum': return prepareTerrainMuseumCommand(save, { ...operation.command, guard }, session, save.gameplayContract);
    case 'visitor': return prepareTerrainVisitorCommand(save, { ...operation.command, guard }, session, save.gameplayContract);
    case 'travel': return prepareTerrainTravelCommand(save, { ...operation.command, guard: { ...guard, sequence } }, session, save.gameplayContract, sequence);
    case 'completion': return prepareTerrainSiteCompletion(save, operation.command, session);
    default: return terrainDiagnostic('command-family', 'Unknown native command family.');
  }
}
