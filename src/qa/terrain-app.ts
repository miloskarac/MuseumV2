import '../style.css';
import './terrain-app.css';
import { createHud } from '../ui/hud.ts';
import { createTerrainUi } from './terrain-ui.ts';
import { createNativeTerrainCanvas } from '../presentation/terrain-scene.ts';
import type { NativeSceneFrame } from '../presentation/terrain-scene.ts';
import { createKeyboard } from '../input/keyboard.ts';
import { createQaTerrainController } from './terrain-controller.ts';
import { QA_FIXTURES } from './terrain-fixtures.ts';
import type { QaFixtureId } from './terrain-fixtures.ts';
import type { QaWriteMode } from './terrain-memory.ts';
import { inspectQaHelperMesh } from './terrain-helper-visibility.ts';
import { inspectTerrainSpatial } from './terrain-spatial-diagnostics.ts';
import { resolveTerrainRoom1 } from '../game/terrain-room1-adapter.ts';

export const TERRAIN_QA_REVISION = 'QA-FIX-1B';

// Read-only browser diagnostics; no commands, candidates or writable save aliases.
let inspect: (() => unknown) | null = null;
export const inspectTerrainQa = () => inspect?.() ?? null;

export function startTerrainQa(root: HTMLElement) {
  const hud = createHud(root); hud.canvas.id = 'qa-scene';
  root.querySelector('.stage')!.insertAdjacentHTML('beforeend', '<span id="qa-anchor" hidden></span><span id="qa-helper-anchor" hidden>Помоћник ↘</span>');
  root.querySelector('footer')!.insertAdjacentHTML('beforeend', `<small class="qa-notice"><strong id="qa-revision">${TERRAIN_QA_REVISION}</strong> · Проба схеме 27 · само у меморији. Освежавање странице брише пробу. Права игра није повезана.</small>
    <details class="qa-tools"><summary>Контроле пробе и провера помоћника</summary><section class="qa-controls">
    <label for="qa-fixture">Пробни почетак</label><select id="qa-fixture"></select><div class="qa-row"><button id="qa-start">Нова проба</button><button id="qa-reload">Учитај из меморије</button></div><small id="qa-active-fixture"></small>
    <button id="qa-pause">Пауза</button><output id="qa-status" aria-live="off"></output><output id="qa-helper"></output><small id="qa-helper-render"></small>
    <div class="qa-row"><button id="qa-camp">У камп</button><button id="qa-pit">У јаму</button></div>
    <fieldset><legend>Проба уписа</legend><label for="qa-mode">Следећи упис</label><select id="qa-mode"><option value="success">Успешан</option><option value="fail">Неуспешан</option><option value="delay">Одложен — ручна потврда</option></select>
    <div class="qa-row"><button id="qa-retry">Понови исти упис</button><button id="qa-complete">Потврди одложени</button></div><output id="qa-write" role="status"></output></fieldset>
    <fieldset><legend>Фосили — дијагностика</legend><div id="qa-finds"></div></fieldset>
    <details><summary>Структурисани резултат</summary><pre id="qa-error"></pre></details></section></details>`);
  const get = <T extends HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;
  const canvas = get<HTMLCanvasElement>('qa-scene'), native = createNativeTerrainCanvas(canvas);
  const build = { revision: TERRAIN_QA_REVISION, origin: window.location.origin, entry: import.meta.url, schema: 27 };
  get('qa-revision').textContent += ` · ${window.location.host}`;
  const controller = createQaTerrainController(native.adapter, 'museum'), keyboard = createKeyboard();
  const select = get<HTMLSelectElement>('qa-fixture'), mode = get<HTMLSelectElement>('qa-mode');
  for (const fixture of QA_FIXTURES) select.add(new Option(fixture.title, fixture.id));
  const abort = new AbortController(), options = { signal: abort.signal };
  let disposed = false, paused = false, resizePending = true, raf = 0, previousTime = 0, uiTime = 0;
  let lastFindKey = '';
  let loadedFixture: QaFixtureId = 'museum';
  let frame = controller.refresh() as NativeSceneFrame;
  function upgradeDiagnostics() {
    const state = controller.snapshot();
    return { source: 'native-schema-27', wallet: state.save?.economy.coins, room: state.save?.room,
      closedSites: state.save?.closedSites, receipts: state.save?.upgrades.owned,
      offers: frame.view.purchases.upgrades.map(u => ({ id: u.offer?.id, cost: u.offer?.cost,
        status: u.status, canBuy: u.canBuy, level: u.receipt ? 1 : 0, maximumLevel: 1,
        nativeStatus: resolveTerrainRoom1(state.save!)!.upgrade(u.offer!.id).status,
        buttonDisabled: root.querySelector<HTMLButtonElement>(`[data-upgrade="${u.offer?.id}"]`)?.disabled,
        displayedStatus: root.querySelector(`[data-upgrade-card="${u.offer?.id}"] .upgrade-status`)?.textContent })) };
  }
  const ui = createTerrainUi(root, hud, controller, p => {
    const q = native.adapter.project({ ...p, y: p.y ?? .15 });
    return !q?.visible ? null : { x: q.x * canvas.clientWidth / native.engine.getRenderWidth(), y: q.y * canvas.clientHeight / native.engine.getRenderHeight() };
  }, focusScene, () => fresh(false), retry);
  const cleaning = get<HTMLCanvasElement>('cleaning-canvas'); cleaning.tabIndex = 0;
  // Keep pending-write controls reachable while the shared modal is open.
  root.querySelector('dialog .dialog-actions')!.insertAdjacentHTML('beforeend', '<button id="qa-clean-complete" hidden>Потврди одложени</button>');
  const stateNames = { ready: 'Готово', pending: 'Упис чека — игра мирује', failed: 'Упис није успео — игра мирује', restoring: 'Обнова', blocked: 'Блокирано', disposed: 'Затворено' };
  function update() {
    const next = controller.refresh(); if (next.kind !== 'ready') return;
    frame = next;
    const state = controller.snapshot(), view = frame.view, site = view.sites.find(s => s.id === view.location.activeSiteId)!;
    const p = state.runtime!.player.position, writer = controller.writer.inspect();
    get('qa-status').textContent = `${site.map.title}\nСлој: ${site.terrain!.activeLayer === null ? 'готово' : site.terrain!.activeLayer + 1} / ${site.terrain!.depth.layerCount} · Дубина: ${Math.max(0, -p.y + .04).toFixed(2)} м\nНовчићи: ${view.purchases.wallet} · Прикупљено: ${state.save!.collected.length}\nПреостали блокови: ${view.completion.remainingBlocks}`;
    const h = view.helpers[0];
    get('qa-active-fixture').textContent = `Покренута проба: ${QA_FIXTURES.find(f => f.id === loadedFixture)!.title} · Провера приказа 1`;
    get('qa-helper').textContent = h ? `Помоћник: ${h.task ? 'ради / чека' : 'тражи задатак'} · Носи: ${h.carriedFindIds.length} · Складиште: ${view.storage.findIds.length}` : 'Помоћник: није у овој проби';
    const helperMesh = inspectQaHelperMesh(native.adapter.scene);
    get('qa-helper-render').textContent = !h ? 'Приказ: нема купљеног помоћника.'
      : view.location.room !== 'excavation' || h.siteId !== view.location.activeSiteId ? 'Приказ: помоћник чека на свом налазишту.'
        : !frame.transient?.helpers.length ? 'Приказ: чека положај из симулације.'
          : !helperMesh?.enabled || !helperMesh.meshCount ? 'Приказ: модел недостаје или је искључен.'
            : !helperMesh.inFrame ? 'Приказ: модел је ван кадра.'
              : !helperMesh.unobstructedSamples ? 'Приказ: модел у кадру; проверити заклањање.'
                : 'Приказ: модел у кадру. Плава кошуља, светли шешир.';
    const writeText = `${stateNames[state.state]} · Уписи: ${writer.writes} · Покушаји: ${writer.attempts}`;
    get('qa-write').textContent = writeText;
    for (const id of ['qa-retry']) get<HTMLButtonElement>(id).disabled = state.state !== 'failed';
    for (const id of ['qa-complete', 'qa-clean-complete']) get<HTMLButtonElement>(id).disabled = state.state !== 'pending';
    get('qa-clean-complete').hidden = state.state !== 'pending';
    get<HTMLButtonElement>('qa-camp').disabled = !frame.interactionEnabled || view.location.room !== 'excavation';
    get<HTMLButtonElement>('qa-pit').disabled = !frame.interactionEnabled || view.location.room !== 'outdoors' || site.closed;
    get('qa-error').textContent = JSON.stringify({ ...controller.inspect(), diagnostic: state.diagnostic, helper: h ?? null,
      helperMesh, runtimeHelper: state.runtime?.helper, selectedFixture: select.value, loadedFixture,
      build, upgrades: upgradeDiagnostics(), spatial: inspectTerrainSpatial(state.save!, state.runtime!) }, null, 2);
    const finds = view.fossils.finds.filter(f => f.siteId === site.id);
    const key = `${frame.publication.session}/${frame.interactionEnabled}/${finds.map(f => `${f.id}:${f.status}:${f.canBrush}:${f.canCollect}`).join()}`;
    if (key !== lastFindKey) {
      lastFindKey = key; const list = get('qa-finds'); list.replaceChildren();
      for (const find of finds) {
        const b = document.createElement('button'); b.dataset.find = find.id;
        b.textContent = `${find.definition.name} · ${find.collected ? 'прикупљено' : find.canCollect ? 'спремно' : find.canBrush ? 'очисти' : find.custody ? 'код помоћника / у складишту' : find.exposure.visible ? 'делимично откривено' : 'под земљом'}`;
        b.disabled = !frame.interactionEnabled || !(find.canBrush || find.canCollect); list.append(b);
      }
    }
    ui.update(frame);
  }
  function focusScene() { keyboard.clear(); canvas.focus(); }
  function retry() { controller.writer.setMode('success'); mode.value = 'success'; controller.retry(); update(); }
  function fresh(reload: boolean) {
    keyboard.clear(); ui.reset(); paused = false;
    get('qa-pause').textContent = 'Пауза'; mode.value = 'success';
    if (reload) controller.reload(); else { controller.reset(select.value as QaFixtureId); loadedFixture = select.value as QaFixtureId; }
    focusScene(); update();
  }
  root.addEventListener('click', event => {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>('button'); if (!target || target.disabled) return;
    const id = target.id;
    if (target.dataset.find) {
      ui.clean(target.dataset.find); keyboard.clear(); cleaning.focus();
    } else if (id === 'qa-start') fresh(false);
    else if (id === 'qa-reload') fresh(true);
    else if (id === 'qa-pause') { paused = !paused; controller.pause(paused); target.textContent = paused ? 'Настави' : 'Пауза'; focusScene(); }
    else if (id === 'qa-retry') retry();
    else if (id === 'qa-complete' || id === 'qa-clean-complete') { controller.complete(); mode.value = 'success'; }
    else if (id === 'qa-camp' || id === 'qa-pit') {
      controller.send({ family: 'travel', command: { kind: 'travel', destination: { kind: id === 'qa-camp' ? 'site-camp' : 'site-pit', siteId: frame.view.location.activeSiteId } } }); focusScene();
    }
    update();
  }, options);
  mode.addEventListener('change', () => { controller.writer.setMode(mode.value as QaWriteMode); update(); }, options);
  canvas.addEventListener('pointerdown', focusScene, options);
  let brush = { x: .5, y: .5 };
  cleaning.addEventListener('keydown', e => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) return;
    e.preventDefault(); e.stopPropagation();
    if (e.code === 'Space') {
      ui.brush(brush);
    } else brush = { x: Math.max(0, Math.min(1, brush.x + (e.code === 'ArrowRight' ? 1 : e.code === 'ArrowLeft' ? -1 : 0) / 24)),
      y: Math.max(0, Math.min(1, brush.y + (e.code === 'ArrowDown' ? 1 : e.code === 'ArrowUp' ? -1 : 0) / 14)) };
    update();
  }, options);
  function visibility() { keyboard.clear(); controller.pause(paused || document.hidden); previousTime = 0; update(); }
  document.addEventListener('visibilitychange', visibility, options);
  window.addEventListener('blur', () => { keyboard.clear(); controller.pause(true); }, options);
  window.addEventListener('focus', visibility, options);
  // Never change the observed canvas backing size inside observer delivery.
  const resize = new ResizeObserver(() => { resizePending = true; }); resize.observe(canvas);
  function animate(time: number) {
    if (disposed) return;
    if (resizePending) { resizePending = false; native.resize(); }
    const seconds = previousTime ? Math.min((time - previousTime) / 1000, .05) : 0; previousTime = time;
    if (seconds > 0 && !document.hidden) {
      const next = controller.step({ seconds, direction: keyboard.direction(controller.snapshot().save!.room) });
      if (next?.kind === 'ready') { frame = next; ui.advance(seconds, frame); }
    }
    native.adapter.render();
    const position = frame.transient?.player.position, anchor = get('qa-anchor');
    const projected = position && native.adapter.project({ ...position, y: position.y + 1.7 });
    anchor.hidden = !projected?.visible;
    if (projected) {
      const scaleX = canvas.clientWidth / native.engine.getRenderWidth(), scaleY = canvas.clientHeight / native.engine.getRenderHeight();
      anchor.style.left = `${projected.x * scaleX}px`; anchor.style.top = `${projected.y * scaleY}px`;
      anchor.textContent = frame.state === 'ready' ? 'Истраживач' : stateNames[frame.state];
    }
    const helperRoot = native.adapter.scene?.getTransformNodeByName('digging-helper');
    const helperPoint = helperRoot?.isEnabled() ? native.adapter.project({ x: helperRoot.position.x, y: helperRoot.position.y + 1.7, z: helperRoot.position.z }) : null;
    const helperAnchor = get('qa-helper-anchor');
    helperAnchor.hidden = !helperPoint?.visible || helperPoint.x < 0 || helperPoint.x >= native.engine.getRenderWidth()
      || helperPoint.y < 0 || helperPoint.y >= native.engine.getRenderHeight();
    if (helperPoint) {
      helperAnchor.style.left = `${helperPoint.x * canvas.clientWidth / native.engine.getRenderWidth()}px`;
      helperAnchor.style.top = `${helperPoint.y * canvas.clientHeight / native.engine.getRenderHeight()}px`;
    }
    if (time - uiTime > 120) { update(); uiTime = time; }
    raf = requestAnimationFrame(animate);
  }
  inspect = () => structuredClone({ snapshot: controller.snapshot(), writer: controller.writer.inspect(), ...controller.inspect(),
    build, upgrades: upgradeDiagnostics(),
    scenePlayer: native.adapter.scene?.getTransformNodeByName('native-player')?.position.asArray(),
    sceneBlade: native.adapter.scene?.getTransformNodeByName('native-player')?.getChildMeshes().find(m => m.name === 'shovel-blade')?.getAbsolutePosition().asArray(),
    helperDiagnosticsVersion: 1, selectedFixture: select.value, loadedFixture,
    spatial: inspectTerrainSpatial(controller.snapshot().save!, controller.snapshot().runtime!),
    scenePlots: native.adapter.scene?.meshes.filter(m => m.name.startsWith('plot-') && m.isEnabled()).map(m => ({ name: m.name, position: m.position.asArray() })),
    presentationHelpers: frame.view.helpers, transientHelpers: frame.transient?.helpers,
    helperMesh: inspectQaHelperMesh(native.adapter.scene),
    playerY: native.adapter.scene?.getTransformNodeByName('native-player')?.position.y,
    visibleSoil: native.adapter.scene?.meshes.filter(m => m.name.startsWith('native-soil:') && m.isEnabled()).length,
    visibleFinds: [...new Set(native.adapter.scene?.meshes.filter(m => m.name.startsWith('native-find:') && m.isEnabled()).map(m => m.metadata.discoveryId))] });
  function dispose() {
    if (disposed) return; disposed = true; cancelAnimationFrame(raf); abort.abort(); resize.disconnect(); keyboard.dispose();
    ui.dispose(); controller.dispose(); native.dispose(); inspect = null; root.replaceChildren();
  }
  window.addEventListener('pagehide', dispose, options);
  update(); native.resize(); focusScene(); raf = requestAnimationFrame(animate);
  return dispose;
}
