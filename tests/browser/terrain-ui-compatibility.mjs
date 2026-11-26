// Exercises retained schema-26 wrappers with a synthetic legacy save in an
// ephemeral browser. No production entry, storage, locks or migrations run.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(() => {
    window.forbidden = [];
    const deny = name => () => { window.forbidden.push(name); throw Error(name); };
    for (const name of ['localStorage','sessionStorage','indexedDB']) Object.defineProperty(window,name,{get:deny(name)});
    Object.defineProperty(navigator,'locks',{get:deny('locks')});
  });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${process.env.QA_BASE_URL || 'http://127.0.0.1:5189'}/qa-terrain.html`);
  await page.waitForTimeout(1800);
  const result = await page.evaluate(async () => {
    const [{createHud},{createJourneyUi},{createMapUi},{createHelperUi},{createUpgradeUi},{createPurchaseUi},{createStorageUi},{createVisitorUi},
      {createRoom1Game},{buyPurchase,museumJourney},{mapText},{helperText},{upgradeText}] = await Promise.all([
      import('/src/ui/hud.ts'),import('/src/ui/journey.ts'),import('/src/ui/world-map.ts'),import('/src/ui/helpers.ts'),import('/src/ui/upgrades.ts'),
      import('/src/ui/purchases.ts'),import('/src/ui/storage.ts'),import('/src/ui/visitors.ts'),import('/src/game/room1-economy.ts'),
      import('/src/game/purchases.ts'),import('/src/content/world-map.ts'),import('/src/content/helpers.ts'),import('/src/content/upgrades.ts'),
    ]);
    const root = document.createElement('div'); root.id = 'compatibility'; document.body.append(root);
    root.style.cssText='position:fixed;inset:0;background:#fff7e5;z-index:1000;display:grid;grid-template-rows:auto 1fr auto';
    const hud=createHud(root), noop=()=>{}, position={x:5.4,z:1.6}; let save=createRoom1Game(42);
    const ui=createJourneyUi(root,{assemble:noop,place:()=>false,clean:noop,collect:noop,bag:noop,close:noop,reset:noop,confirmReset:noop,retry:noop,brush:noop});
    const map=createMapUi(root,{open:noop,buy:noop,travel:noop}), helper=createHelperUi(root,{open:noop,buy:noop,assign:noop});
    const upgrades=createUpgradeUi(root,{open:noop,buy:noop}), purchases=createPurchaseUi(root,noop,noop), storage=createStorageUi(root,{open:noop,select:noop}), visitors=createVisitorUi(root);
    const query=s=>root.querySelector(s); const checks=[];
    const check=(name,ok)=>checks.push({name,ok});
    hud.setRoom('museum'); ui.update(museumJourney(save),false,position);
    map.update(save,true,false,false);
    check('map Cyrillic title',query('#activity-title').textContent===mapText.title);
    check('owned first-site travel',!query('[data-travel="courtyard-dig"]').disabled&&!query('[data-travel="courtyard-dig"]').hidden);
    check('locked Site 2 purchase',query('[data-site-buy="eryops-dig"]').disabled);
    map.update(save,false,false,false); helper.update(save,true,false,false,false);
    check('helper prerequisites',query('#helper-purchase-status').textContent===helperText.displays&&query('#hire-helper').disabled);
    helper.update(save,false,false,false,false); upgrades.update(save,true,false,false);
    check('upgrade prerequisites',query('[data-upgrade="boots"]').disabled&&query('[data-upgrade-card="boots"] .upgrade-status').textContent===upgradeText.displayFirst);
    upgrades.update(save,false,false,false); purchases.update(save,'stand-dimetrodon',true,false,position,false);
    check('stand price and availability',query('#buy-purchase').textContent.includes('12')&&!query('#buy-purchase').disabled);
    save=buyPurchase(save,'stand-dimetrodon'); purchases.update(save,'stand-dimetrodon',true,false,position,false);
    check('stand receipt and wallet',query('#buy-purchase').disabled&&save.economy.coins===8);
    purchases.update(save,null,false,false,position,false);
    storage.reset(save); storage.update(save,position,true,false,false,{x:300,y:300});
    check('museum storage hidden',query('#open-storage').hidden);
    storage.update(save,position,false,false,false); visitors.reset(save); visitors.update(save,position,false,null,null,null);
    check('visitor initial price',query('#ticket-price').textContent==='0');
    ui.selectExhibit('dimetrodon'); ui.show('assembly'); ui.update(museumJourney(save),false,position);
    check('legacy assembly preview',!query('#assembly-view').hidden&&query('#assembly-count').textContent.includes('0/'));
    ui.show(null);
    check('legacy dialog closes',!query('dialog').open);
    for (const component of [map,helper,upgrades,purchases,storage,visitors,ui]) component.dispose(); root.remove();
    return checks;
  });
  assert.ok(result.every(c=>c.ok),JSON.stringify(result)); assert.deepEqual(errors,[]);
  assert.deepEqual(await page.evaluate(()=>window.forbidden),[]);
  console.log(`PASS ${result.length} schema-26 DOM wrapper checks, including assembly preview and disposal; zero storage/lock access.`);
  await context.close();
} finally { await browser.close(); }
