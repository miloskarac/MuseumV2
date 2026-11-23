import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTerrainCoordinator } from '../../src/app/terrain-coordinator.ts';
import type { TerrainCommitPort, TerrainPublication } from '../../src/app/terrain-coordinator.ts';
import type { TerrainNativeCommand } from '../../src/app/terrain-commands.ts';
import { createTerrainGame, validateTerrainGame } from '../../src/persistence/terrain-save.ts';
import type { TerrainGameSave } from '../../src/persistence/terrain-save.ts';
import { createRoom1Game, migrateRoom1Game } from '../../src/game/room1-economy.ts';
import type { Room1GameSave } from '../../src/game/room1-economy.ts';
import { parseRoom1Game } from '../../src/persistence/room1-game-save.ts';
import { travelTo } from '../../src/game/world-map.ts';
import { settleDeliveries } from '../../src/game/storage.ts';
import { startHelperTask, workHelper } from '../../src/game/helpers.ts';
import { advanceMuseum, museumJourney } from '../../src/game/purchases.ts';
import { selectPlayerDigTarget } from '../../src/game/terrain-player-digging.ts';
import { ROOM1_PLAY_V1 } from '../../src/persistence/contracts/room1-play-v1.ts';
import { room1BeforeSite2 } from './walchia-fixture.ts';
import { native } from './terrain-visitor-fixture.ts';

export const session = 'coordinator-one', sites = ROOM1_PLAY_V1.sites;
export const fixtures = JSON.parse(readFileSync(new URL('../fixtures/save-compatibility.json', import.meta.url), 'utf8'));
export const owned = () => migrateRoom1Game(room1BeforeSite2());
export function pit(second = false) {
  const id = sites[second ? 1 : 0].id;
  return travelTo(travelTo(second ? owned() : createRoom1Game(42), { kind: 'site-camp', siteId: id }), { kind: 'site-pit', siteId: id });
}
export function recovered(full = false) {
  const old = pit(), site = sites[0];
  return native(advanceMuseum(old, { ...museumJourney(old),
    dig: Object.fromEntries(site.cells.filter(c => full || c.discoveryId).map(c => [c.id, 1])),
    collected: [...site.requiredDiscoveryIds] }) as Room1GameSave);
}
export function delivery() { return native(parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!); }
export function helper(nearly = false) {
  const old = settleDeliveries(parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!);
  const s = native(workHelper(startHelperTask(old, sites[1].cells[0].id), sites[1].cells[0], 0.05));
  if (nearly) s.helpers.owned[0].task!.work = s.helpers.owned[0].task!.required - 0.01;
  assert.equal(validateTerrainGame(s).valid, true); return s;
}
export function player(s: TerrainGameSave, column = sites.find(x => x.id === s.activeSiteId)!.cells[0], currentSession = session): TerrainNativeCommand {
  const input = { position: { x: column.x, z: column.z }, direction: { x: 0, z: 0 }, moving: false, enabled: true };
  return { family: 'player', command: { input, target: selectPlayerDigTarget(s, input, currentSession)! } };
}

// Async-capable fake. block cancels future writes; late() deliberately violates
// callback cancellation only, to test guards without pretending to undo a write.
export function controlledWriter() {
  let enabled = false, pending: { candidate: TerrainGameSave; publish: (s: TerrainGameSave) => void; failed?: () => void } | null = null;
  const control = { automatic: true, fail: false, raw: '', attempts: [] as TerrainGameSave[], callbacks: [] as (() => void)[],
    failures: [] as (() => void)[], enables: 0, blocks: 0, disposes: 0 };
  function flush(): 'blocked' | 'idle' | 'failed' | 'pending' | 'saved' {
    if (!enabled) return 'blocked'; if (!pending) return 'idle';
    control.attempts.push(pending.candidate);
    if (control.fail) { pending.failed?.(); return 'failed'; }
    if (!control.automatic) return 'pending';
    const p = pending; pending = null; control.raw = JSON.stringify(p.candidate); p.publish(structuredClone(p.candidate)); return 'saved';
  }
  const port: TerrainCommitPort = {
    enable() { enabled = true; control.enables++; },
    commit(candidate, publish, failed) {
      if (!enabled || pending) return 'blocked'; pending = { candidate, publish, failed };
      if (failed) control.failures.push(failed);
      control.callbacks.push(() => publish(structuredClone(candidate))); return flush();
    }, flush,
    block() { enabled = false; pending = null; control.blocks++; },
    dispose() { enabled = false; pending = null; control.disposes++; },
  };
  return { port, control, complete() { control.automatic = true; return flush(); },
    acknowledge(value: TerrainGameSave) { pending?.publish(value); },
    late(index = control.callbacks.length - 1) { control.callbacks[index](); },
    clear() { control.attempts.length = 0; control.callbacks.length = 0; } };
}
export function harness(source = createTerrainGame(42), delayed = false, listener?: (e: TerrainPublication) => void) {
  const writer = controlledWriter(), events: TerrainPublication[] = [];
  const created = createTerrainCoordinator(source, session, writer.port, e => { events.push(e); listener?.(e); });
  assert.equal(created.kind, 'ready'); if (created.kind !== 'ready') throw Error(); const c = created.coordinator;
  assert.equal(c.restore('boot').kind, 'published'); writer.clear(); events.length = 0; writer.control.automatic = !delayed;
  let id = 0;
  return { c, writer, events, send: (operation: TerrainNativeCommand) => c.dispatch(c.capture(`command-${++id}`, operation)) };
}
