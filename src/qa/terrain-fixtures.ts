// Synthetic native data only. No historical save input, migration or storage.
import { createTerrainGame, validateTerrainGame } from '../persistence/terrain-save.ts';
import type { TerrainGameSave } from '../persistence/terrain-save.ts';
import { ROOM1_TERRAIN_V1, room1SoilUnits } from '../persistence/contracts/room1-terrain-v1.ts';
import { ROOM1_PLAY_V1 } from '../persistence/contracts/room1-play-v1.ts';
import { ROOM1_VISITOR_LAYOUT_V1 } from '../game/terrain-visitor-layout.ts';
import { resolveTerrainRoom1 } from '../game/terrain-room1-adapter.ts';
import { prepareNativeTerrainCommand, isTerrainPrepared } from '../app/terrain-commands.ts';
import type { TerrainNativeCommand } from '../app/terrain-commands.ts';
import { resolveTerrainSiteCompletion } from '../game/terrain-site-completion.ts';

export const QA_FIXTURES = [
  { id: 'museum', title: 'Музеј — нова игра' },
  { id: 'first', title: 'Прво налазиште — почетак' },
  { id: 'exposed', title: 'Прво налазиште — откривени фосили' },
  { id: 'progression', title: 'Музеј — куповина другог налазишта' },
  { id: 'steps', title: 'Друго налазиште — степенице' },
  { id: 'rim', title: 'Провера досега — други слој' },
  { id: 'closed', title: 'Провера побољшања — оба затворена' },
  { id: 'room-complete', title: 'Цео музеј — чизме купљене' },
  { id: 'second-exposed', title: 'Друго налазиште — откривени фосили' },
  { id: 'helper', title: 'Друго налазиште — помоћник' },
] as const;
export type QaFixtureId = typeof QA_FIXTURES[number]['id'];

// Fixture authoring only: account for every synthetically removed reward unit.
// Runtime gameplay never calls this function or mutates its published save.
function excavateFixture(save: TerrainGameSave, index: number, complete: (id: string) => number) {
  const content = ROOM1_TERRAIN_V1[index], manifest = save.economy.sites[content.siteId];
  for (const id of content.terrain.columnIds) {
    const completedLayers = complete(id);
    if (completedLayers) save.terrain[content.siteId] = { ...save.terrain[content.siteId],
      columns: { ...save.terrain[content.siteId].columns, [id]: { completedLayers, damage: 0 } } };
  }
  for (const unit of room1SoilUnits(content)) {
    if (unit.layer < (save.terrain[content.siteId].columns[unit.columnId]?.completedLayers ?? 0)
      && manifest.outcomes[unit.id] === 1 && !manifest.claimed.includes(unit.id)) {
      manifest.claimed.push(unit.id); save.economy.coins++;
    }
  }
}

export function createQaTerrainFixture(id: QaFixtureId): TerrainGameSave {
  if (!QA_FIXTURES.some(f => f.id === id)) throw Error('Unknown QA fixture');
  let save = structuredClone(createTerrainGame(42)), sequence = 0;
  function command(operation: TerrainNativeCommand) {
    const result = prepareNativeTerrainCommand(save, operation, 'qa-fixture-authoring', sequence++);
    if (!isTerrainPrepared(result)) throw Error(JSON.stringify(result));
    save = structuredClone(result.candidate);
  }
  const travel = (siteId: string) => {
    command({ family: 'travel', command: { kind: 'travel', destination: { kind: 'site-camp', siteId } } });
    command({ family: 'travel', command: { kind: 'travel', destination: { kind: 'site-pit', siteId } } });
  };
  if (id === 'museum') { /* Fresh native Room 1 game, no progression shortcuts. */ }
  else if (id === 'first' || id === 'exposed') {
    travel(ROOM1_TERRAIN_V1[0].siteId);
    if (id === 'exposed') excavateFixture(save, 0, () => 1);
  } else {
    excavateFixture(save, 0, () => 1);
    save.collected = [...new Set(ROOM1_TERRAIN_V1[0].finds.map(f => f.discoveryId))];
    save.closedSites = [ROOM1_TERRAIN_V1[0].siteId];
    for (const exhibitId of ['dimetrodon', 'trilobite']) {
      command({ family: 'museum', command: { kind: 'buy-stand', id: `stand-${exhibitId}` } });
      for (const partId of ROOM1_PLAY_V1.exhibits.find(e => e.id === exhibitId)!.parts)
        command({ family: 'museum', command: { kind: 'place', exhibitId, partId, targetId: partId } });
    }
    // Native visitor receipts finance the synthetic checkpoint. No free money.
    while (save.economy.coins < 120) {
      const visitor = save.visitors.nextId, fare = resolveTerrainRoom1(save)!.progress.ticketPrice;
      command({ family: 'visitor', command: { kind: 'arrive', nextId: visitor } });
      const desk = ROOM1_PLAY_V1.cashier;
      command({ family: 'visitor', command: { kind: 'admit', id: visitor, fare, readyAtDesk: true, position: { x: desk.x, z: desk.z } } });
      const door = ROOM1_VISITOR_LAYOUT_V1.door, pile = ROOM1_VISITOR_LAYOUT_V1.cash;
      command({ family: 'visitor', command: { kind: 'depart', id: visitor, paid: fare, position: door } });
      command({ family: 'visitor', command: { kind: 'collect-cash', position: { x: pile.x, z: pile.z }, previous: { x: pile.x, z: pile.z } } });
    }
    const siteId = ROOM1_TERRAIN_V1[1].siteId;
    command({ family: 'museum', command: { kind: 'buy-stand', id: 'stand-eryops' } });
    if (id !== 'progression') command({ family: 'travel', command: { kind: 'buy-site', siteId } });
    if (id === 'helper' || id === 'closed' || id === 'room-complete') {
      command({ family: 'museum', command: { kind: 'buy-helper', id: 'helper-1' } });
      command({ family: 'helper', command: { kind: 'assign', siteId, session: 'qa-fixture-authoring', expected: save.helpers.owned[0] } });
    }
    if (id !== 'progression') travel(siteId);
    if (id === 'steps') {
      const site = ROOM1_PLAY_V1.sites[1];
      excavateFixture(save, 1, column => site.cells.find(c => c.id === column)!.row >= 6 ? 1 : 0);
    }
    if (id === 'second-exposed') excavateFixture(save, 1, () => 2);
    if (id === 'rim') excavateFixture(save, 1, () => 1);
    if (id === 'closed' || id === 'room-complete') {
      excavateFixture(save, 1, () => 2);
      save.collected.push(...ROOM1_TERRAIN_V1[1].finds.map(f => f.discoveryId).filter(d => !save.collected.includes(d)));
      command({ family: 'completion', command: { kind: 'exit-pit', siteId, session: 'qa-fixture-authoring', position: ROOM1_PLAY_V1.sites[1].interaction } });
      command({ family: 'completion', command: { kind: 'close', siteId, session: 'qa-fixture-authoring', position: resolveTerrainSiteCompletion(save)!.front } });
      command({ family: 'travel', command: { kind: 'travel', destination: { kind: 'hub' } } });
      if (id === 'room-complete') {
        for (const exhibitId of ['eryops', 'walchia']) {
          if (exhibitId === 'walchia') command({ family: 'museum', command: { kind: 'buy-stand', id: 'stand-walchia' } });
          for (const partId of ROOM1_PLAY_V1.exhibits.find(e => e.id === exhibitId)!.parts)
            command({ family: 'museum', command: { kind: 'place', exhibitId, partId, targetId: partId } });
        }
        command({ family: 'museum', command: { kind: 'buy-upgrade', id: 'boots' } });
        // A normal full queue; the real runtime still admits visitors and the
        // player must collect their paid tickets. No wallet credit is injected.
        for (let i = 0; i < 6; i++) command({ family: 'visitor', command: { kind: 'arrive', nextId: save.visitors.nextId } });
      }
    }
  }
  const checked = validateTerrainGame(save);
  if (!checked.valid) throw Error(JSON.stringify(checked));
  return save;
}
