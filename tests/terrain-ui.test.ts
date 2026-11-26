import './helpers/babylon-resolution.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createQaTerrainController } from '../src/qa/terrain-controller.ts';
import { ROOM1_PLAY_V1 } from '../src/persistence/contracts/room1-play-v1.ts';
import { ROOM1_VISITOR_LAYOUT_V1 } from '../src/game/terrain-visitor-layout.ts';
import { selectPlayerDigTarget } from '../src/game/terrain-player-digging.ts';
import { resolveTerrainFossils } from '../src/game/terrain-fossils.ts';
import { validateTerrainGame } from '../src/persistence/terrain-save.ts';
import type { TerrainNativeCommand } from '../src/app/terrain-commands.ts';
import type { NativeSceneFrame } from '../src/presentation/terrain-scene.ts';

function rig() {
  let frame: NativeSceneFrame;
  const app = createQaTerrainController({ applyPublished(f) { frame = f; return { kind: 'applied' } as never; },
    applyRuntime() { return { kind: 'applied' } as never; }, consumeConfirmed() { return { kind: 'applied' } as never; }, dispose() {} }, 'museum');
  const send = (command: TerrainNativeCommand) => {
    const before = app.snapshot().revision;
    app.send(command); assert.ok(app.snapshot().revision > before, JSON.stringify(app.inspect().last));
    assert.equal(validateTerrainGame(app.snapshot().save).valid, true);
  };
  const travel = (kind: 'hub' | 'site-camp' | 'site-pit', siteId = 'courtyard-dig') => send({ family: 'travel', command: {
    kind: 'travel', destination: kind === 'hub' ? { kind } : { kind, siteId },
  } });
  return { app, send, travel, frame: () => frame! };
}

test('native UI: fresh museum partial payments publish only after exact retry; reset cancels delayed purchase', () => {
  const r = rig(); try {
    assert.equal(r.frame().view.location.room, 'museum');
    const offer = r.frame().view.purchases.stands[0], p = offer.position!;
    const op = { family: 'museum', command: { kind: 'contribute-stand', id: offer.id, position: { x: p.x, z: p.z } } } as const;
    const before = r.app.snapshot(), effects = r.app.inspect().effects;
    r.app.writer.setMode('fail'); r.app.send(op); const candidate = r.app.writer.inspect().pending;
    assert.equal(r.app.snapshot().save, before.save); assert.equal(r.app.inspect().effects, effects);
    assert.equal(r.frame().view.purchases.wallet, 20); assert.equal(r.frame().view.purchases.stands[0].deposit, 0);
    r.app.retry(); assert.equal(r.app.writer.inspect().pending, candidate);
    r.app.writer.setMode('success'); r.app.retry(); assert.deepEqual(r.app.snapshot().save, candidate);
    assert.equal(r.frame().view.purchases.wallet, 19); assert.equal(r.frame().view.purchases.stands[0].deposit, 1);
    r.app.retry(); assert.equal(r.app.inspect().effects, effects + 1);
    r.app.writer.setMode('delay'); r.app.send({ family: 'museum', command: { kind: 'buy-stand', id: offer.id } });
    assert.equal(r.frame().view.museum.exhibits[0].owned, false);
    r.app.reset('museum'); r.app.complete();
    assert.equal(r.frame().view.purchases.wallet, 20); assert.equal(r.frame().view.museum.exhibits[0].owned, false);
  } finally { r.app.dispose(); }
});

test('native UI: complete fresh Room 1 through coordinator commands, all fossils, purchases, helper, upgrades and ledger', () => {
  const r = rig(); try {
    const { app, send, travel } = r;
    function excavate(siteIndex: number) {
      const site = ROOM1_PLAY_V1.sites[siteIndex];
      for (let layer = 0; layer <= siteIndex; layer++) for (const cell of site.cells) {
        for (let hit = 0; hit < 2; hit++) {
          const s = app.snapshot(), input = { position: { x: cell.x, z: cell.z }, direction: { x: 0, z: 0 }, moving: false, enabled: true };
          const target = selectPlayerDigTarget(s.save!, input, s.session);
          assert.ok(target, `${cell.id}/${layer}/${hit}`);
          send({ family: 'player', command: { input, target } });
        }
      }
      for (const f of resolveTerrainFossils(app.snapshot().save)!.finds.filter(f => f.siteId === site.id)) {
        app.activity('cleaning');
        for (let y = 0; y <= 14 && !resolveTerrainFossils(app.snapshot().save)!.find(f.id)!.canCollect; y++)
          send({ family: 'fossil', command: { kind: 'brush', id: f.id, from: { x: 0, y: y / 14 }, to: { x: 1, y: y / 14 } } });
        send({ family: 'fossil', command: { kind: 'collect', id: f.id } });
      }
      app.activity('none');
      for (let i = 0; i < 1500 && !app.snapshot().save!.closedSites.includes(site.id); i++) app.step({ seconds: .05, direction: { x: 0, z: 0 } });
      assert.ok(app.snapshot().save!.closedSites.includes(site.id));
      assert.equal(app.snapshot().save!.room, 'outdoors');
    }
    function display(exhibitId: string) {
      app.activity('museum');
      if (!app.snapshot().save!.museum.owned.some(o => o.id === `stand-${exhibitId}`)) send({ family: 'museum', command: { kind: 'buy-stand', id: `stand-${exhibitId}` } });
      for (const partId of ROOM1_PLAY_V1.exhibits.find(e => e.id === exhibitId)!.parts)
        send({ family: 'museum', command: { kind: 'place', exhibitId, partId, targetId: partId } });
      app.activity('none');
    }
    function earn(minimum: number) {
      while (app.snapshot().save!.economy.coins < minimum) {
        const id = app.snapshot().save!.visitors.nextId, fare = r.frame().view.visitors.price;
        assert.ok(fare > 0);
        send({ family: 'visitor', command: { kind: 'arrive', nextId: id } });
        const desk = ROOM1_PLAY_V1.cashier, cash = ROOM1_VISITOR_LAYOUT_V1.cash;
        const before = app.snapshot().save!.economy.coins;
        send({ family: 'visitor', command: { kind: 'admit', id, fare, readyAtDesk: true, position: { x: desk.x, z: desk.z } } });
        assert.equal(app.snapshot().save!.economy.coins, before); assert.equal(r.frame().view.visitors.pendingRevenue, fare);
        send({ family: 'visitor', command: { kind: 'depart', id, paid: fare, position: ROOM1_VISITOR_LAYOUT_V1.door } });
        send({ family: 'visitor', command: { kind: 'collect-cash', position: { x: cash.x, z: cash.z }, previous: { x: cash.x, z: cash.z } } });
        assert.equal(app.snapshot().save!.economy.coins, before + fare);
      }
    }
    travel('site-camp'); travel('site-pit'); excavate(0); travel('hub');
    display('dimetrodon'); display('trilobite'); earn(200);
    send({ family: 'museum', command: { kind: 'buy-stand', id: 'stand-eryops' } });
    send({ family: 'travel', command: { kind: 'buy-site', siteId: 'eryops-dig' } });
    send({ family: 'museum', command: { kind: 'buy-helper', id: 'helper-1' } });
    const snapshot = app.snapshot();
    send({ family: 'helper', command: { kind: 'assign', siteId: 'eryops-dig', session: snapshot.session, expected: snapshot.save!.helpers.owned[0] } });
    for (const id of ['boots', 'shovel', 'helper-tools']) send({ family: 'museum', command: { kind: 'buy-upgrade', id } });
    travel('site-camp', 'eryops-dig'); travel('site-pit', 'eryops-dig');
    const manifest = structuredClone(app.snapshot().save!.economy.sites['eryops-dig'].outcomes);
    travel('site-camp', 'eryops-dig'); travel('site-pit', 'eryops-dig');
    assert.deepEqual(app.snapshot().save!.economy.sites['eryops-dig'].outcomes, manifest);
    excavate(1); travel('hub'); display('eryops'); display('walchia');
    assert.equal(r.frame().view.progression.rooms[0].complete, true);
    assert.equal(r.frame().view.progression.displayedExhibitIds.length, 4);
    assert.equal(app.snapshot().save!.closedSites.length, 2);
    assert.equal(app.snapshot().save!.upgrades.owned.length, 3);
    const final = app.snapshot().save!; app.reload(); assert.deepEqual(app.snapshot().save!.placed, final.placed);
    assert.equal(r.frame().view.progression.rooms[0].complete, true);
  } finally { r.app.dispose(); }
});
