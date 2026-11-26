# First museum MVP — scope freeze and delivery baseline

Recorded **2026-11-26**. Target release: **2026-12-21**. Finish the existing **V2**, using native schema-27 gameplay, the existing schema-26 UI/presentation assets and procedural fossils. No V3, engine replacement or unnecessary rebuild.

This is the authoritative first-museum release scope, based on Miloš's scope-freeze request and the sources below. It supersedes older delivery backlogs and slice-size limits, not frozen save contracts. **This task authorizes documentation only.** Implementation milestones below are future work; production activation remains a separate explicit decision.

## 1. Verified baseline

- Branch `main`, HEAD `8ebe848bacd2be7ab165f7cfe180cdf47d4ee59f`, three commits ahead of the locally recorded `origin/main`. No fetch was performed. There are 26 modified tracked files, 31 untracked files and no staged changes before this task. The [repository baseline](repository-baseline.md) inventories and fingerprints all 57 pending files, including QA-FIX-1/1B. These fingerprints are evidence, not a recoverable backup.
- Production still uses **schema 26**. Native schema 27 is playable through the isolated `qa-terrain.html` entry, with shared UI and native commands/coordinator. Its writer is **in-memory**: in-page reload can restore the slot; browser refresh discards it. Native persistent loading, locking and recovery execution are incomplete.
- **Existing implementation:** Room 1, two sites, four exhibits and 14 finds/parts; digging, cleaning, bag, assembly/placement, original-site storage, money, progressive stand purchases, paid Site 2, one available helper, three one-level upgrades, visitors/cashier, proximity cash pickup and Room 1 completion feedback. Production persistence exists; native browser durability does not.
- **Required extension:** revisioned content and save validation beyond Room 1, actual room purchases/receipts, multi-room navigation/collision/visitor routes, six more travel/camp/pit destinations, full completion feedback and durable native saves.
- **Missing content:** 13 fossil packages, including recipes/parts, excavation footprints/burial, identifiable models or impressions, assembly/placement views, stand integration and short Cyrillic educational content.
- **Deferred polish:** additional decoration, richer animations, enhanced specimen detail and optional story illustrations. Existing assets and working interactions are reused.

The old audit's “3 current / 14 missing” predates Walchia and is no longer the baseline. Synthetic seventeen-exhibit dependency tests are not evidence of a playable seventeen-exhibit museum.

## 2. Frozen rooms, exhibits and excavation assignments

All **17 exhibits (8 large, 9 small)** are required. “Large/small” are approved gameplay categories; they do not settle biological size, fossil representation or part count. Room membership below is independent of purchase order.

| Room / stable ID | Required large exhibits | Required small exhibits | Featured exhibit | Current status |
| --- | --- | --- | --- | --- |
| 1 — Рани перм / `permian-room-1` | Dimetrodon, Eryops | Trilobite, Walchia | Eryops | Playable; initially owned; existing full hall |
| 2 — Пермски дивови / `permian-room-2` | Moschops, Estemmenosuchus, Edaphosaurus | Arthropleura, Glossopteris, Captorhinus | Moschops | Definitions only; all six fossil packages and playable room missing |
| 3 — Касни перм / `permian-room-3` | Gorgonops, Scutosaurus, Inostrancevia | Helicoprion, Gorgonops tooth, Dicynodon, Permian ammonoid | Inostrancevia | Definitions only; all seven fossil packages and playable room missing |

| Site / stable ID | Room | Assigned fossils, first one triggers paid-site access | Existing versus planned | Price status |
| --- | --- | --- | --- | --- |
| 1 / `courtyard-dig` | 1 | Dimetrodon; trilobite | Playable: six assembled groups + one whole slab; one layer | Free, current |
| 2 / `eryops-dig` | 1 | Eryops; Walchia | Playable: six assembled groups + one plant slab; two layers | 20, current |
| 3 / `moschops-dig` | 2 | Moschops; Arthropleura | Assignment only; both fossil packages and site missing | 30, provisional only |
| 4 / `estemmenosuchus-dig` | 2 | Estemmenosuchus; Glossopteris | Assignment only; both fossil packages and site missing | 40, provisional only |
| 5 / `edaphosaurus-dig` | 2 | Edaphosaurus; Captorhinus | Assignment only; both fossil packages and site missing | 50, provisional only |
| 6 / `gorgonops-dig` | 3 | Gorgonops; Helicoprion | Assignment only; both fossil packages and site missing | 60, provisional only |
| 7 / `scutosaurus-dig` | 3 | Scutosaurus; Gorgonops tooth | Assignment only; both fossil packages and site missing | 75, provisional only |
| 8 / `inostrancevia-dig` | 3 | Inostrancevia; Dicynodon; Permian ammonoid | Assignment only; all three fossil packages and site missing | 90, provisional only |

`future-site-03` is an inactive historical placeholder, not a ninth site or an alias for `moschops-dig`. Keep Gorgonops and `gorgonops-tooth` separate in content, inventory, placement and rewards.

New part counts, restoration modes, silhouettes, footprints, burial positions, grid sizes and depths are **not specified by this freeze**. Author and review explicit per-fossil/site content before integration; never copy another animal's anatomy merely to satisfy validation. Total future find count remains undecided. Existing Room 1 geometry/content must retain its historical interpretation.

## 3. Required play and progression

1. Start a new local game in Room 1. Buy the first stand, visit the free first site, approach soil to dig, uncover finds, brush them without damage, explicitly collect them, return and place them. Preserve visible interrupted progress and forgiving drag/click assembly; existing whole fossils use direct placement.
2. Every site supports travel, entry, excavation, all assigned finds and original-site custody. Helpers retain their existing assignment, work, delivery and pause rules; storage findings still require player collection/cleaning. After all required finds are recovered and cleaned/collected, finish the existing sequential cleanup, exit and persistent closure. Closure is independent of museum placement; closed pits stay closed, with their camps accessible.
3. Buy stands in this exact global order, each after valid display of all predecessors and ownership of its room:
   - Room 1: **Dimetrodon → trilobite → Eryops → Walchia**.
   - Room 2: **Moschops → Arthropleura → Estemmenosuchus → Glossopteris → Edaphosaurus → Captorhinus**.
   - Room 3: **Gorgonops → Helicoprion → Scutosaurus → Gorgonops tooth → Inostrancevia → Dicynodon → Permian ammonoid**.
4. Room completion means every required fossil is restored/assembled and actually displayed on its correct owned stand in an owned room. All four Room 1 displays make Room 2 eligible for purchase; all six Room 2 displays make Room 3 eligible. Eligibility does not grant ownership. Featured exhibits confer no extra reward or shortcut.
5. Site 1 is accessible before stand purchase. The approved future graph requires the site's owned room and its first listed fossil's purchased stand for Sites 2–8. One site purchase covers all assigned fossils; early finds cannot skip stand order. Resolve the existing Site 2 closure-gate conflict below before replacing its contract. Do not invent additional gates for Sites 3–8.
6. Keep recurring visitors, attended ticket sales and proximity collection of pending cash. Pending cash is not spendable wallet money. Helpers/upgrades remain optional: every required fossil must be obtainable without them. No successor-room ownership may be needed anywhere in a room's acquisition, cleaning, restoration or display chain.
7. Show a clear next required action and a final museum-complete state once all 17 displays are valid and all three rooms are owned. The release playthrough must also complete all eight sites. Completion feedback creates no bonus money or fossil entitlement.

### Economy baseline — preserve, do not rebalance

| Item | Current implemented terms / extension boundary |
| --- | --- |
| Starting wallet | 20 coins |
| Room 1 stands, purchase order | 12 / 8 / 16 / 10 |
| Sites 1 / 2 | 0 / 20; Sites 3–8 prices above need approval |
| Tickets | Valid large/small displays contribute +4/+2; Room 1 sequence 4/6/10/12. Extending the same rule gives cumulative 30 after Room 2 and 50 after Room 3; these are derived expectations, not new balancing values. |
| Visitors | Owned-room capacity tiers are 6 waiting / 6 admitted, then 10/12, then 14/18. Later tiers exist as rules/tests, not currently purchasable rooms. Preserve arrival/service behavior. |
| Helper and upgrades | One currently available helper at 60; boots 16, shovel 24, helper tools 30, one level each. Native upgrades remain buyable after site exhaustion under QA-FIX-1/1B's approved rule. Preserve other prerequisites and effects. |
| Soil / payments | Preserve existing deterministic one-time soil rewards, receipts, partial stand contributions and save-before-success behavior. No rescue grants, free unlocks or new recurring charges. |
| Rooms 2/3 and later stands | Prices and paid-room receipt/credit-consumption rules unresolved. Simulation values are not approved purchase terms. |
| Historical west wing | No live purchase offer. Preserve paid receipts, partial investment and dedicated expansion credit; do not refund it, treat it as wallet money or spend it without a versioned contract. |

No future upgrade tiers/costs or additional helper counts are required by this MVP. Existing purchases must work; do not add those hypothetical costs to the critical path.

## 4. Minimum presentation and acceptable limitations

- Three navigable rooms with readable boundaries, accessible stands and usable connections. Locked rooms remain inaccessible and visibly unavailable; use the existing bright low-poly style and minimal empty/dimmed previews. Reuse current camera behavior; exact Room 2/3 layout must be tested without making a camera redesign a dependency.
- All 17 fossils must be recognizable at actual gameplay scale, with distinct silhouettes or impressions. Reuse procedural skeleton/slab systems across digging, cleaning, bag, assembly and display. Partial large displays must show placed parts; no generic token may count as finished fossil art at release.
- Keep readable interaction circles, completed names and short Serbian Cyrillic descriptions/facts. New facts and taxon/period labels need reliable-source review. Interpretive reconstructions must be labeled as such. Existing fossil/plant art can remain stylized.
- Forgiving controls, clear progress and completion feedback take priority over decoration. Check player, helper, fossils, routes and targets in actual browser viewports; tests alone do not establish Luka's comprehension.
- Acceptable: simple procedural models, minor cosmetic clipping that obscures no required action, basic visitor routing, existing same-pit helper operation, existing single-level equipment and no offline simulation. Additional museum themes, audio/camera changes, multi-helper/background-work expansion, custom decoration systems and richer art are deferred.
- **Release blockers:** inaccessible/missing required content; progression or money deadlocks; required targets obscured or unreachable; unrecoverable save failure/loss; duplicate rewards/charges; broken cleaning/placement; invalid room/receipt validation; crash or performance failure preventing completion. Cosmetic defects become blockers when they prevent a child from identifying or performing a required action.

## 5. Conflicts and decisions still required

| Issue / sources | MVP treatment or decision needed |
| --- | --- |
| Older one-room/three-exhibit scope, open collection size and “start clean” wording versus this request | Resolved by this freeze: finish existing V2 with 3 rooms / 8 sites / 17 exhibits. Retain the current implementation and compatibility work. |
| November 11 future helper design permits working elsewhere; current native/legacy runtime uses same-pit helpers | Latest instruction to retain existing helper mechanics governs this MVP. Background/cross-museum work is deferred; do not silently implement it. |
| Future graph explicitly has no previous-site closure prerequisites; current Site 2 travel/save rules still require Site 1 closure | Integration decision required: retain the Room 1 prerequisite or remove it in a new contract. Preserve current behavior until decided; no silent changes to historical readers. |
| Candidate depth/material tables in `permian-difficulty.ts` and simulations versus November 19 terrain contract | The newer terrain schedule supersedes old coefficient candidates: 1.00/1.30/1.70/2.20 for layer pairs 1–2/3–4/5–6/7–8. This does not select new-site depths, base durability or fossil footprints. Approve an explicit site content package; do not activate simulation defaults. |
| Simulation prices, upgrade tiers and old site-before-stand ordering | Strict stand order and eight assignments above supersede simulated ordering. Room 2/3 prices, 13 new stand prices and Sites 3–8 prices still need approval; future upgrade tiers are deferred. Decide expansion-credit consumption before enabling room receipts. |
| Permian-only theme versus specimen/art choices flagged by the audit | Retain the approved roster; review period/taxon fit, including Arthropleura and the generic trilobite's Isotelus example illustration. Decide exact Permian ammonoid and Helicoprion display object, and any roster/label/art correction explicitly. This document does not assert a scientific resolution. |
| Large/small classifications versus absent restoration definitions | Decide authored recipes/representation and footprints for the 13 missing fossils. “Small” does not automatically authorize a one-part slab for every fossil. |
| Historical fresh-start permission versus later archive-first migration safeguards | Fresh QA games are permitted; automatic reset/discard is not. Preserve raw existing data and frozen readers. Production activation and any actual migration remain separately authorized. |

Missing prices/content choices do not block the next isolated persistence task. Resolve them before dependent content/purchase implementation. Existing upgrade and outdoor-collision manual PASS results must not be reopened as unresolved bugs without new evidence.

## 6. Save and migration safety

- First add the minimum durable **native QA-only** writer/loader, reusing the coordinator, committer and existing validation. Use a separately identified QA slot/profile and writer lock; never read/write production slots as a fallback. Retain volatile fixtures for failure testing. Browser refresh/restart must restore confirmed native progress.
- Persist terrain, discoveries, cleaning, placement, custody, purchases/deposits, wallet/pending cash, visitor accounting, helper work/upgrades, site closure and room ownership consistently. Unknown schema/content revisions fail safely without replacing the saved game. Failed writes retain the exact candidate; retry publishes once. Lock loss/reset/session replacement must prevent stale writes as well as stale callbacks.
- Schema 27 currently resolves only `{ id: 'room1', revision: 1 }`; the room-ownership v1 validator accepts no paid room receipts. A mutable list of 17 names cannot extend either contract. Introduce explicit versioned content/gameplay/room-receipt rules; choose a new serialized schema only if the shape requires it. Never reinterpret frozen Room 1 geometry, reward IDs or old receipts in place.
- Test upgrade paths using synthetic copies. Preserve the original raw snapshot before any historical normalization/conversion, archive before replacement, refuse conflicting archives/changed sources and keep failures recoverable. Reuse existing narrow recovery diagnostics; do not round epsilon conflicts, discard private helper work or invent entitlement to make a save load.
- Production remains schema 26 until a separately approved activation after isolated rehearsal. Minimum fresh-native QA durability need not wait for a complete production migration executor; it must reject historical input it cannot safely handle. No migration or browser-storage operation occurs in this planning task.

## 7. Critical-path milestones

Sequence is a delivery plan toward December 21, not evidence of completed work. Keep each increment playable and preserve the current four-exhibit loop.

| Priority | Milestone / classification | Exit gate |
| --- | --- | --- |
| 1 | Safe checkpoint — preserve existing implementation | Inventory/hash all tracked and untracked work, including QA-FIX-1/1B; create and verify a recoverable copy in the next authorized task, without reset/stash/clean/branch changes. A Git commit is not authorized by this plan. Current documentation records evidence only. |
| 2 | Minimum durable native QA save/load — required extension | QA-only slot and lock; fresh native Room 1 survives browser refresh/restart; failure/retry, conflicting tab, reset and late-callback tests pass. No production activation or legacy conversion needed for this gate. |
| 3 | Versioned multi-room / eight-site content — required extension | Resolve blocking prices/content/gate choices; introduce versioned catalogs, ownership/receipts and compatibility rules; preserve Room 1 and validate all 17 acquisition-to-display chains. Synthetic tokens alone cannot pass playable gates. |
| 4 | Playable Room 2 — missing room/content | Buy room and all six stands, visit Sites 3–5, recover/restore/display all six fossils, earn tickets and reload at intermediate states. Use functional initial representations. |
| 5 | Playable Room 3 — missing room/content | Buy room and seven stands, visit Sites 6–8, recover/restore/display all seven fossils, complete museum and reload. Gorgonops/tooth identities stay distinct. |
| 6 | All missing fossil representations — missing content | All 13 new packages meet the recognizability standard in every relevant view; finish art gaps left by Room 2/3 integration. No placeholder-only exhibits or missing essential stories. Extra polish stays deferred. |
| 7 | Full progression/economy verification — required verification | Fresh native playthrough completes 8 sites / 17 displays / 3 rooms at approved prices without grants, cheats or fixtures; optional purchases cannot deadlock progress. Ledger, receipts and credit reconcile through reload. |
| 8 | Final stabilization and release | Close completion blockers and outstanding manual regressions, run save/recovery rehearsal, tests/build and target-browser/Luka QA. Prepare a reviewable release and separate production-activation decision. Ship by December 21 only when acceptance below passes. |

**Recommended next implementation task:** after a verified recoverable checkpoint, implement milestone 2 only: durable fresh-native QA saving/loading, with strict slot isolation and existing Room 1 content. Do not bundle new rooms, migrations, balance, camera, audio or helper changes. Obtain the pending deep-dig manual retest alongside that work.

## 8. MVP acceptance tests

Run on disposable QA saves. Record browser/version, viewport, build/content revision and results. Use real inputs for the end-to-end acceptance run; fixture checkpoints may supplement regression coverage but cannot replace it.

| Test | Required outcome |
| --- | --- |
| A1 — New game/bootstrap | Room 1 initially owned; later rooms/sites gated; 20 coins and no unearned finds/displays. First 12-coin stand and free site permit the first display without random soil income or equipment. |
| A2 — All eight sites | Visit each by normal travel; uncover every assigned find at authored depths; pause/leave/return; clean and collect each once. Cleanup/exit/closure finishes, persists and does not strand a player or fossil. |
| A3 — All seventeen exhibits | Every part comes from its assigned site, can be cleaned and placed on its correct purchased stand; wrong assembly attempts are harmless. All 17 recognizable completed displays and their cards are reachable; no duplicate identity/placement. |
| A4 — Room/purchase sequence | First room available, Room 2 buyable only after four valid displays, Room 3 after Room 2's six. Verify every required stand/site/room purchase, insufficient funds, partial-payment interruption where supported, repeated action and failed-write retry. No successor-room dependency or free ownership. |
| A5 — Economy and optional systems | Complete with no helpers/upgrades, then test earliest legal optional purchases and interrupted contributions. Cashier income remains reachable, pending cash collects exactly once, costs/credit reconcile and every required purchase remains fundable. Helpers, storage, upgrades and visitor capacity work in new content without policy changes. |
| A6 — Durable reload matrix | Browser refresh/restart during partial digging, cleaning, helper custody/work, partial assembly/payment, pending cash, travel, cleanup and room completion restores accepted progress. Hidden/closed game grants no offline work/income; completion effects do not grant twice. |
| A7 — Failure/recovery | Delayed/failed write and retry, second-tab ownership, lock loss, reset and stale callbacks preserve atomicity. Corrupt/unknown saves remain intact with a recovery message. Test version conversion/archive failure on synthetic copies only before any production activation. |
| A8 — Complete ordinary playthrough | Start fresh, complete all eight sites, display all 17 exhibits and own all three rooms using normal controls and earned money; save, close, reopen and verify final state. No fixture jumps, debug grants or storage editing. Record elapsed active play time and any adult assistance. |
| A9 — Visual/control acceptance | Actual target-browser inspection covers room routes, excavation layers/rim, helper visibility/delivery, cleaning, placement and required UI at gameplay scale. Capture before/after for visual changes; confirm readable Cyrillic and review with Luka. Minor nonblocking defects may remain recorded. |

Existing checks are `npm test` and `npm run build`; use the relevant `tests/browser/*.mjs` scripts and canonical `npm run dev:qa` at `http://127.0.0.1:5189/qa-terrain.html` for future authorized QA. Browser scripts require an available Playwright module; they are not package test scripts. Extend focused tests for new contracts/content and run the production build for application changes.

**Current blockers/evidence limits:** native saves are volatile; Rooms 2/3, six sites and 13 fossils are unimplemented; future receipts/catalogs and purchase/content decisions are incomplete; the real full-museum economy/playthrough is unverified. QA-FIX-1B deep-rim digging has a fix and passing Chrome/Edge keyboard regressions but awaits Miloš's new manual retest. Earlier helper-visibility P1/delivery presentation acceptance also remains open in the C.4C record; do not claim a new reproduced failure or a manual PASS. Upgrades and outdoor collisions have manual PASS. Last recorded full checks are 1,166 tests, build and Chrome/Edge QA-FIX-1B passes; these were not rerun for this documentation task.

Release requires all acceptance cases above and **no known completion blocker**. A planned graph, automated pass or deadline alone cannot establish release readiness.

## Sources and precedence

- [Game vision](../game-vision.md), [decision log](../decisions.md), [V1 handoff](../v1-handoff.md) (historical, not V2 prices).
- [Room definitions](../phase7/7.4a-room-content-definitions.md), [completion predicates](../phase7/7.4b-room-progression-rules.md), [eight-site graph](../phase7/7.6a-fossil-site-dependency-graph.md); current definitions in `src/content/permian-museum.ts` and `permian-progression.ts`.
- [Progressive purchases](../phase7/7.7b-progressive-purchasing-economy-mvp.md), [visitor tiers](../phase7/7.7c-visitor-capacity-and-admission.md), [Walchia](../phase7/7.7d-walchia-room1-completion.md), [cash/Walchia hotfix](../phase7/7.7-hotfix-cash-walchia.md).
- [Native foundation](../phase7/7.8.1b-schema27-foundation.md), [migration safety](../phase7/7.8.1c0-migration-safety.md), [coordinator/writer boundary](../phase7/7.8.1c4b4-native-coordinator.md), [QA-FIX-1B acceptance](../phase7/7.8.1c4c3-qa-fix1b.md).
- [Historical gap audit](../project-audit/12-permian-museum-gap-analysis.md) and [v2.1 simulation](../phase7/7-economy-digging-v2.1-simulation.md) supply risks/candidates only. New explicit decisions and current source take precedence over their stale implementation counts or hypothetical balance.
