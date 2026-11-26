// Isolated composition of existing DOM panels with published native views.
// No historical save projection, storage, or private gameplay simulation.
import { createJourneyUi } from '../ui/journey.ts';
import type { Panel } from '../ui/journey.ts';
import { createMapUi } from '../ui/world-map.ts';
import type { MapUiView } from '../ui/world-map.ts';
import { createHelperUi } from '../ui/helpers.ts';
import type { HelperUiView } from '../ui/helpers.ts';
import { createUpgradeUi } from '../ui/upgrades.ts';
import { createPurchaseUi } from '../ui/purchases.ts';
import type { PurchaseUiView } from '../ui/purchases.ts';
import { createStorageUi } from '../ui/storage.ts';
import { createVisitorUi } from '../ui/visitors.ts';
import { createEconomyUi } from '../ui/economy.ts';
import { createRoomCompletionUi } from '../ui/room-completion.ts';
import { drawNativeCleaning } from '../presentation/terrain-scene-excavation.ts';
import type { NativeSceneFrame } from '../presentation/terrain-scene.ts';
import type { createQaTerrainController } from './terrain-controller.ts';
import type { createHud } from '../ui/hud.ts';
import type { TerrainNativeCommand } from '../app/terrain-commands.ts';
import type { WorldLocation } from '../game/world-map.ts';
import type { ExhibitId } from '../content/exhibit.ts';
import { PURCHASE_PAYMENT } from '../content/purchases.ts';
import { mapText } from '../content/world-map.ts';
import { journeyText } from '../content/journey.ts';
import { PORTAL, PORTAL_RADIUS } from '../game/navigation.ts';

type Controller = ReturnType<typeof createQaTerrainController>;
type Point = { x: number; z: number };
export const nativePaymentAt = (frame: NativeSceneFrame, p: Point) => frame.view.location.room === 'museum'
  ? frame.view.purchases.stands.find(o => o.position && Math.hypot(p.x - o.position.x, p.z - o.position.z) <= o.contributionRadius) ?? null : null;

export function createTerrainUi(root: HTMLElement, hud: ReturnType<typeof createHud>, controller: Controller,
  project: (p: Point & { y?: number }) => { x: number; y: number } | null,
  focusScene: () => void, reset: () => void, retry: () => void) {
  let panel: Panel = null, selectedFind: string | null = null, selectedPurchase: string | null = null;
  let selectedExhibit: ExhibitId = 'dimetrodon', paymentTarget: string | null = null, paymentTime = 0;
  let session = '', revision = -1, previousWallet = 0, previousComplete = false, location = '';
  let previousPending = 0, previousStands: readonly string[] = [];
  let portalLatched = false;
  const read = () => controller.refresh() as NativeSceneFrame;
  const open = (next: Panel) => {
    if (!controller.activity(!next ? 'none' : next === 'cleaning' ? 'cleaning' : next === 'map' ? 'map' : next === 'storage' ? 'storage' : 'museum')) return;
    panel = next; paymentTarget = null; paymentTime = 0;
    ui.show(next); completion.setBlocked(!!next); if (!next) focusScene();
    update(read());
  };
  const send = (operation: TerrainNativeCommand) => {
    if (!read().interactionEnabled) return;
    controller.send(operation); update(read());
  };
  const travel = (destination: WorldLocation) => send({ family: 'travel', command: { kind: 'travel', destination } });
  const clean = (id: string | null) => {
    const find = read().view.fossils.finds.find(f => f.id === id);
    if (!find || !(find.canBrush || find.canCollect)) return;
    selectedFind = find.id; open('cleaning');
  };
  const ui = createJourneyUi(root, {
    assemble(id) {
      const v = read().view, exhibit = v.museum.exhibits.find(e => e.id === id);
      if (v.location.room !== 'museum' || !exhibit?.owned) return;
      selectedExhibit = id; ui.selectExhibit(id); open(exhibit.displayed ? 'story' : 'assembly');
    },
    place(partId, targetId) {
      send({ family: 'museum', command: { kind: 'place', exhibitId: selectedExhibit, partId, targetId } });
      return !!controller.snapshot().save?.placed.includes(partId);
    },
    clean: () => clean(read().view.fossils.manualDiscoveryId),
    collect() { if (selectedFind) send({ family: 'fossil', command: { kind: 'collect', id: selectedFind } }); },
    brush(from, to) { if (selectedFind) send({ family: 'fossil', command: { kind: 'brush', id: selectedFind, from, to } }); },
    bag: () => open('bag'), close: () => open(null), reset: () => open('reset'), confirmReset: reset, retry,
  });
  const map = createMapUi(root, { open: () => open('map'),
    buy: siteId => send({ family: 'travel', command: { kind: 'buy-site', siteId } }),
    travel: id => travel(id === null ? { kind: 'hub' } : { kind: 'site-camp', siteId: id }),
  });
  const helper = createHelperUi(root, { open: () => open('helper'),
    buy: () => send({ family: 'museum', command: { kind: 'buy-helper', id: 'helper-1' } }),
    assign(siteId) {
      const snapshot = controller.snapshot(), expected = snapshot.save!.helpers.owned[0];
      if (expected) send({ family: 'helper', command: { kind: 'assign', siteId, session: snapshot.session, expected } });
    },
  });
  const upgrades = createUpgradeUi(root, { open: () => open('upgrades'),
    buy: id => send({ family: 'museum', command: { kind: 'buy-upgrade', id } }),
  });
  const purchases = createPurchaseUi(root, id => { selectedPurchase = id; open('purchase'); },
    () => { if (selectedPurchase) send({ family: 'museum', command: { kind: 'buy-stand', id: selectedPurchase } }); });
  root.querySelector('.purchase-qa')!.textContent = 'Проба · само у меморији';
  const storage = createStorageUi(root, { open: () => open('storage'), select: clean });
  const visitors = createVisitorUi(root), economy = createEconomyUi(root, retry), completion = createRoomCompletionUi(root);
  economy.session(null);
  const pit = document.createElement('button'); pit.id = 'enter-native-pit'; pit.className = 'clean-fossil-button';
  pit.textContent = journeyText.enter; root.querySelector('.stage')!.append(pit);
  pit.onclick = () => travel({ kind: 'site-pit', siteId: read().view.location.activeSiteId });
  function clearPanels() { panel = null; selectedFind = null; selectedPurchase = null; ui.show(null); completion.setBlocked(false); paymentTime = 0; paymentTarget = null; }
  function update(frame: NativeSceneFrame) {
    const v = frame.view, blocked = !frame.interactionEnabled, p = frame.transient!.player.position;
    const replacement = session !== frame.publication.session;
    const nextLocation = JSON.stringify(v.location.world);
    if (replacement || location !== nextLocation) {
      clearPanels(); session = frame.publication.session; location = nextLocation; portalLatched = false;
      visitors.resetPrice(v.visitors.price); storage.resetView(v.storage.siteId, v.storage.findIds.length);
      if (replacement) { completion.hide(); economy.clearGain(); previousWallet = v.purchases.wallet; previousComplete = v.progression.rooms[0].complete;
        previousPending = v.visitors.pendingRevenue; previousStands = v.museum.receipts.map(r => r.id); }
      hud.setRoom(v.location.room); focusScene();
    }
    if (revision !== frame.publication.revision || replacement) {
      const earned = v.purchases.wallet - previousWallet;
      if (earned < 0) economy.clearGain();
      economy.balance(v.purchases.wallet, Math.max(0, earned), previousPending > v.visitors.pendingRevenue);
      previousWallet = v.purchases.wallet; previousPending = v.visitors.pendingRevenue;
      if (v.museum.receipts.some(r => !previousStands.includes(r.id))) purchases.completed();
      previousStands = v.museum.receipts.map(r => r.id);
      if (!previousComplete && v.progression.rooms[0].complete) completion.show();
      previousComplete = v.progression.rooms[0].complete; revision = frame.publication.revision;
    }
    if (panel === 'cleaning' && v.fossils.finds.find(f => f.id === selectedFind)?.collected) {
      clearPanels(); controller.activity('none'); focusScene();
    }
    const site = v.sites.find(s => s.id === v.location.activeSiteId)!, layout = v.museum.layouts[0];
    const cleaning = v.fossils.finds.find(f => f.id === selectedFind);
    ui.updateView({ room: v.location.room, complete: previousComplete, inventory: v.fossils.inventory,
      placed: v.museum.exhibits.flatMap(e => e.parts.filter(p => p.placed).map(p => p.id)),
      goal: previousComplete ? journeyText.allDone : v.location.room === 'museum'
        ? v.fossils.inventory.length ? 'Приђи постољу да поставиш фосил.' : 'Отвори мапу и истражи налазиште. Стани код благајне да дочекаш посетиоце.'
        : v.location.room === 'outdoors' ? site.closed ? mapText.closed : mapText.camp : journeyText.approach,
      manual: !!v.fossils.manualDiscoveryId, siteTitle: site.map.title, campHint: site.closed ? mapText.closed : mapText.camp,
      cleaning: !cleaning ? null : { name: cleaning.definition.name, progress: cleaning.cleaning.progress,
        collected: cleaning.collected, canCollect: cleaning.canCollect,
        draw: (ctx, w, h) => drawNativeCleaning(ctx, w, h, cleaning, v.fossils.cleaning) },
    }, blocked);
    ui.saveStatus(frame.state === 'failed' ? 'failed' : frame.state === 'pending' ? 'pending' : 'idle');
    const busy = v.completion.phase === 'cleanup' || v.completion.phase === 'exit';
    map.updateView({ busy, wallet: v.purchases.wallet, sites: v.sites.map(s => ({ id: s.id, closed: s.closed,
      owned: s.access.owned, price: s.access.price, status: s.access.status as MapUiView['sites'][number]['status'],
      canTravel: s.travel[0].available })) }, panel === 'map', blocked, !!panel);
    if (v.location.room === 'outdoors') root.querySelector('#room-name')!.textContent = site.map.title;
    const h = v.helpers[0];
    helper.updateView({ room: v.location.room, busy, status: v.purchases.helper.status as HelperUiView['status'],
      helper: h ?? null, assignments: h?.assignments ?? [], working: !busy && v.location.room === 'excavation' && h?.siteId === site.id && !site.closed,
      carrying: !!h?.carriedFindIds.length, stored: !!v.storage.findIds.length }, panel === 'helper', blocked, !!panel,
      !!frame.transient?.helpers[0]?.pose.moving);
    upgrades.updateView(v.location.room, v.purchases.upgrades.map(u => u.status as Parameters<typeof upgrades.updateView>[1][number]), panel === 'upgrades', blocked, !!panel);
    const paying = nativePaymentAt(frame, p);
    purchases.updateView({ room: v.location.room, coins: v.purchases.wallet, paying: paying?.id ?? null,
      offers: v.purchases.stands.map(o => ({ id: o.id, remaining: o.remaining, status: o.status as PurchaseUiView['offers'][number]['status'] })) },
      selectedPurchase, panel === 'purchase', blocked, !!panel);
    purchases.place(v.location.room !== 'museum' ? [] : layout.purchases.flatMap(o => { const point = project(o); return point ? [{ id: o.id, point }] : []; }), blocked || !!panel);
    // Keep the existing storage button above the ladder occupants' heads.
    // The lower box anchor covered the newly spawned helper at narrow sizes.
    const storagePoint = project({ ...v.storage.box, y: 2.1 });
    storage.updateView({ room: v.location.room, siteId: site.id, near: Math.hypot(p.x - v.storage.approach.x, p.z - v.storage.approach.z) <= 1.2,
      finds: v.storage.findIds.map(id => { const f = v.fossils.finds.find(f => f.id === id)!;
        return { id, name: f.definition.name, groupId: f.definition.groupId, progress: f.cleaning.progress }; }) },
      panel === 'storage', blocked, !!panel, storagePoint);
    const anchor = (p: Point) => { const q = project({ ...p, y: 1.2 }); return q && { x: q.x, z: q.y }; };
    visitors.updateView({ room: v.location.room, ...v.visitors, pending: v.visitors.pendingRevenue,
      serving: Math.hypot(p.x - v.visitors.station.x, p.z - v.visitors.station.z) <= v.visitors.station.radius },
      blocked || !!panel, anchor(v.visitors.cashier), anchor(v.visitors.entrance), anchor(v.visitors.cash));
    const portal = project({ ...PORTAL, y: 1.4 });
    hud.placeLabels({ portal: portal ?? { x: 0, y: -100 }, exhibits: v.location.room !== 'museum' ? [] : layout.interactions.flatMap(s => {
      const q = project(s); if (!q) return [];
      const edge = project({ x: s.x + s.radius, z: s.z }); const width = Math.max(32, Math.abs((edge?.x ?? q.x + 20) - q.x) * 2);
      return [{ id: s.exhibitId, x: q.x - width / 2, y: q.y - width / 4, width, height: width / 2 }];
    }) });
    pit.hidden = v.location.room !== 'outdoors'; pit.disabled = blocked || !site.travel[1].available;
    ui.placeSites([]);
  }
  // Called by the single application frame loop. Only the fractional payment
  // cadence lives here; each coin still submits one authoritative command.
  function advance(seconds: number, frame: NativeSceneFrame) {
    const v = frame.view, p = frame.transient!.player.position;
    if (!frame.interactionEnabled || panel) { paymentTime = 0; paymentTarget = null; return; }
    const nearPortal = Math.hypot(p.x - PORTAL.x, p.z - PORTAL.z) <= PORTAL_RADIUS;
    if (!nearPortal) portalLatched = false;
    if (nearPortal && !portalLatched) {
      portalLatched = true;
      if (v.location.room === 'museum' || v.location.room === 'outdoors') open('map');
      else travel({ kind: 'site-camp', siteId: v.location.activeSiteId });
      return;
    }
    if (v.location.room === 'outdoors') {
      const site = v.sites.find(s => s.id === v.location.activeSiteId)!;
      if (site.travel[1].available && Math.hypot(p.x - site.map.entrance.x, p.z - site.map.entrance.z) < .85) {
        travel({ kind: 'site-pit', siteId: site.id }); return;
      }
    }
    const offer = nativePaymentAt(frame, p);
    if (!offer?.canContribute) { paymentTime = 0; paymentTarget = null; return; }
    if (paymentTarget !== offer.id) { paymentTime = 0; paymentTarget = offer.id; }
    paymentTime += Math.min(seconds, .05);
    if (paymentTime + 1e-9 >= PURCHASE_PAYMENT.secondsPerCoin) {
      paymentTime = 0;
      send({ family: 'museum', command: { kind: 'contribute-stand', id: offer.id, position: { x: p.x, z: p.z } } });
    }
  }
  return { update, advance, clean, brush(point: { x: number; y: number }) {
    if (selectedFind && panel === 'cleaning') send({ family: 'fossil', command: { kind: 'brush', id: selectedFind, from: point, to: point } });
  }, reset() { clearPanels(); session = ''; revision = -1; },
    active: () => panel,
    dispose() { ui.dispose(); map.dispose(); helper.dispose(); upgrades.dispose(); purchases.dispose(); storage.dispose(); visitors.dispose(); economy.dispose(); completion.dispose(); pit.remove(); },
  };
}
