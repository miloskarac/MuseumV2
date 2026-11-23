import assert from 'node:assert/strict';
import { migrateSchema26Terrain } from '../../src/persistence/terrain-migration.ts';
import { migrateRoom1Game } from '../../src/game/room1-economy.ts';
import type { Room1GameSave } from '../../src/game/room1-economy.ts';
import { buyPurchase, advanceMuseum, museumJourney, placeOwnedGroup } from '../../src/game/purchases.ts';
import { arriveVisitor, payVisitor, finishVisit } from '../../src/game/visitors.ts';
import { collectTicketRevenue } from '../../src/game/cash.ts';
import { ROOM1_PLAY_V1 } from '../../src/persistence/contracts/room1-play-v1.ts';
import { mvpRecoveredFirst } from './mvp-fixture.ts';
import { threeRoom1Displays, recoverWalchia } from './walchia-fixture.ts';
import type { ExhibitId } from '../../src/content/exhibit.ts';
export const contract = ROOM1_PLAY_V1.reference, session = 'native-visitor-session';
export function native(old: Room1GameSave) {
  const r = migrateSchema26Terrain(old); assert.equal(r.kind, 'migrated', JSON.stringify(r));
  if (r.kind !== 'migrated') throw Error(); return r.save;
}
function display(old: Room1GameSave, id: ExhibitId) {
  for (const part of ROOM1_PLAY_V1.exhibits.find(e => e.id === id)!.parts)
    old = advanceMuseum(old, placeOwnedGroup(old, id, part, part)) as Room1GameSave;
  return old;
}
export function visitorCheckpoint(displays = 1): Room1GameSave {
  if (displays >= 3) {
    let old = displays === 3 ? threeRoom1Displays() : recoverWalchia(threeRoom1Displays());
    if (displays === 4) {
      for (let i = 0; i < 3; i++) {
        old = arriveVisitor(old);
        old = collectTicketRevenue(finishVisit(payVisitor(old, old.visitors.nextId - 1, ROOM1_PLAY_V1.cashier, true), old.visitors.nextId - 1));
      }
      old = display(buyPurchase(old, 'stand-walchia'), 'walchia');
    }
    return old;
  }
  let old = migrateRoom1Game(mvpRecoveredFirst());
  if (displays) old = display(buyPurchase(old, 'stand-dimetrodon'), 'dimetrodon');
  if (displays === 2) old = display(buyPurchase(old, 'stand-trilobite'), 'trilobite');
  return old;
}
export function populate(paid: number, waiting: number, displays = 1) {
  let old = visitorCheckpoint(displays);
  for (let i = 0; i < paid; i++) { old = arriveVisitor(old); old = payVisitor(old, old.visitors.nextId - 1, ROOM1_PLAY_V1.cashier, true); }
  for (let i = 0; i < waiting; i++) old = arriveVisitor(old);
  return old;
}
export function seededRandom(seed = 1) {
  return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
}
