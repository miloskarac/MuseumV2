# Museum for Luka — V2 Decisions and Open Questions

Use this log to prevent ideas, assumptions, and current implementation details from being mistaken for approved requirements. New explicit decisions take precedence over older notes. Add dates when choices are made.

## Confirmed decisions

| Topic | Decision |
| --- | --- |
| Audience | The primary player is Luka, age six. |
| Language | Player-facing text is Serbian Cyrillic. |
| Project approach | V2 is a clean project; use V1 as a source of requirements and lessons, not as a codebase to copy wholesale. |
| Engine and language | Keep Babylon.js and TypeScript, with Vite for local development. |
| Visual direction | `docs/references/digging-master-reference.png` is the primary rendering-style reference: bright, stylized low-poly 3D, angled view, readable fossil displays, and simple characters. `docs/references/museum-layout.png` is the current V1 appearance and baseline to improve. `docs/references/target-state.png` is a secondary concept reference for a bright, welcoming museum and exhibit details; its hand-illustrated rendering is not the required 3D style. |
| First museum theme | Start with prehistoric life before the dinosaurs. |
| Future content direction | Dinosaur/fossil and Ice Age content are intended directions; their sequence and scope are not yet locked. |
| Gameplay values | Keep discovery, forgiving excavation/cleaning/assembly, visible progress, and short educational content central. |
| V1 save migration | Do not migrate V1 saves by default. Start V2 with a clean save contract unless the owner later asks for import. |
| Work process | Build small playable increments; Miloš makes product decisions and performs QA; Codex implements and verifies. |
| Phase 6 direction | Approved 2026-10-23: local museum economy, stands/expansions, world map and paid site progression, visitors/tickets, active-site helpers and per-site storage. Subsequent explicit packages authorize 6.1–6.7, now implemented in normal play under schema 19, including permanent boots/shovel/helper tools. Both development QA slots remain independent. Additional visitor improvements and new content require separate scope; Phase 5 acceptance stays open. |

## V1 behavior to consider carrying forward

These are implemented in V1 and are strong candidates, but changing them remains a product decision:

- Screen-relative keyboard movement and a fixed-angle orthographic camera.
- Partial digging progress persists when interrupted.
- Cleaning progress persists and errors cannot damage a fossil.
- Forgiving assembly snapping and a click-based alternative to drag-and-drop.
- Placed bones appear immediately; completed specimens unlock the story card.
- Short tutorial prompts disappear after the first discovery.
- Excavation sites finish only after their required discoveries are recovered and cleaned.
- Purchases, ticket income, visitors, and cash collection form a separate museum-management loop.

## Open questions — decide when needed

| Question | Why it matters | Default until decided |
| --- | --- | --- |
| What is the exact V2 first playable slice? | Determines early code and art scope. | One museum hall, one excavation area, and one complete discovery-to-display journey. |
| How many exhibits belong in the first museum? | Affects content definitions, progression, asset workload, and balance. | Do not hard-code a final total; design data structures to add exhibits without per-exhibit engine changes. |
| What is the sequence and scope of later museums? | Affects progression and future setting/content design. | Keep dinosaur/fossil and Ice Age ideas in the roadmap as uncommitted directions. |
| How closely should V2 preserve the V1 economy? | V1 prices and rewards were tuned for V1's smaller collection. | Do not copy V1 prices or reward amounts without a V2 playtest. |
| How should the Phase 6 cashier, prices and visitor scaling work? | Phase 6 economy/visitors are approved in direction, but the detailed design and all V2 numbers need approval. | Review `phase6-plan.md`; implement only the approved increment. |
| Which character/fossil assets will be hand-built, procedural, or externally created? | Determines art pipeline, visual fidelity, and performance. | Prototype one representative scene and one fossil before choosing a full asset pipeline. |
| Should V2 support tablets/touch? | Changes input, UI sizes, and interaction design. | Keep architecture open to touch, but do not block the first browser prototype on it. |
| Will V2 need V1 save import? | Adds migration complexity and may not benefit a fresh start. | No import unless explicitly requested. |
| What persistence and reset behavior should V2 have? | Prevents accidental loss or duplication of progress. | Define and test a small versioned save contract before adding substantial progression. |

## Historical V1 values — reference only

V1 currently has 16 discoveries across four exhibits, two excavation sites, and a particular set of prices, rewards, visitor limits, and save behavior. Those values document V1; they are not approved V2 requirements. See `v1-handoff.md` for details.

## Decision record

### 2026-10-04 — Distinguish the V1 baseline from the visual target

Historical decision: its rendering-style guidance is superseded by the reference hierarchy recorded below.

Decision: Treat `docs/references/museum-layout.png` as the current V1 appearance and starting point for improvement. Use `docs/references/target-state.png` as the desired warm, cartoonish, detailed, non-pixelated V2 visual direction.
Reason: Miloš explicitly clarified the roles of the two images.
Impacts: Visual guidance and comparison criteria in AGENTS.md, game-vision.md, architecture.md, and roadmap.md. The target filename mismatch is documented in game-vision.md; no assets are renamed by this change.
Supersedes: Earlier wording that identified museum-layout.png or an unspecified museum reference as the desired visual target.

### 2026-10-04 — Clarify the visual reference hierarchy

Decision: Use `docs/references/digging-master-reference.png` as the primary rendering-style reference: bright, stylized low-poly 3D with an angled view, readable fossil displays, and simple characters. Keep `docs/references/museum-layout.png` as the current V1 appearance and baseline. Use `docs/references/target-state.png` as a secondary concept reference for a bright, welcoming museum and exhibit details; its hand-illustrated rendering is not the required 3D style.
Reason: Miloš explicitly clarified the three references' roles and rendering priority.
Impacts: Visual guidance and acceptance criteria in AGENTS.md and the relevant docs. All three reference files are now present at their intended paths. This update changes documentation only.
Supersedes: The rendering-style guidance in the earlier same-day decision above. The V1 baseline role remains unchanged.

### 2026-10-05 — Implement Phase 2 only after visual approval

Decision: Miloš approved the current museum and excavation screenshots and authorized only Phase 2 of `roadmap.md`: one persistent excavation, cleaning, and collection journey. Preserve the approved visual direction and existing navigation; do not begin later phases.
Reason: Explicit visual approval and the subsequent bounded Phase 2 implementation request.
Impacts: One authored unnamed bone study, retained digging and spatial cleaning, collection once, a versioned local save, and tested failure/retry/confirmed-reset behavior. The [Phase 2 save contract](phase2-save-contract.md) records the implementation defaults and recovery behavior; timing, brush size, and threshold remain prototype tuning rather than separately approved product decisions.
Supersedes: Phase 2 was previously a proposed next step. Later phases remain outside the authorized implementation scope.

### 2026-10-05 — Outdoor dig-site and grid refinement

Decision: Miloš requested an outdoor landscape with multiple visible sites, ordered progression, a 6 × 6 one-level first pit, automatic opening of cleaning when a fossil is found, and sequential removal of every remaining tile after uncovering the final part. Build only the first site and the minimum structure for future locked sites. Preserve the approved museum and existing cleaning, save/retry, and exactly-once collection behavior.
Reason: Explicit excavation-refinement request with separate dig-site and museum reference folders.
Impacts: A third room (outdoors), tile-based excavation and collisions, data-defined prerequisites/dimension progression, reference-guided cleaning presentation, and schema 2 with explicit conversion from the existing V2 schema 1. Museum geometry and controls remain intact. [Implementation scope](excavation-refinement.md) distinguishes approved requirements from timing/depth defaults and the future-purchase placeholder.
Supersedes: The earlier Phase 2 single soil pocket and direct museum-to-pit transition. This request authorizes the specified clearing/progression behavior only, not other Phase 3 or management features.

### 2026-10-07 — V1-style shovel actions in the V2 pit

Decision: Miloš requested an 8 × 8 first pit with larger tiles, automatic proximity digging, a visible shovel action for each of two hits per tile layer, unchanged material within a layer, and different materials at deeper layers. Site 1 has exactly one layer; later site depths remain configurable. The existing cleaning popup suspends digging and normal digging resumes afterward. Do not bulk-clear remaining tiles or redesign the museum/cleaning systems.
Reason: Explicit gameplay engineering request using `dig-sites/V1 digging logic.mp4` and `dig-sites/V2 current state.mp4` as behavioral references.
Impacts: 1.05-unit tiles (previously 0.85), contact-driven shovel animation, normalized per-column layer progress, V2 save schema 3 with explicit schema-1/2 conversion, and updated navigation/visual QA. [Current digging and save contract](digging-shovel.md) records implementation and tuning.
Supersedes: The October 5 6 × 6 geometry, horizontal size progression, eight-second continuous tile shrinking, and remote post-discovery clearing sequence. Every remaining tile now requires nearby shovel hits. One-second swings are a reversible prototype timing choice, not a V1 measured constant. Existing first-site-only scope, cleaning, exactly-once collection, and future purchase placeholders remain.

### 2026-10-07 — Automatic cleanup, return, and site closure

Decision: After every assigned fossil is recovered and cleaned, automatically finish the cleaning result popup, remove all remaining soil tiles one at a time with visible animation, move the character in front of that site's outdoor entrance, and only then close the site. Closure is persistent, prevents re-entry, and preserves existing next-site eligibility. Normal digging and movement cannot interrupt this sequence.
Reason: Miloš explicitly requested the V1 end-of-site sequence as a separate follow-up to the shovel work.
Impacts: A bounded cleanup/exit controller, pop animation, automatic ladder/entrance/front movement using existing navigation, a closed-site rail and removed entry ring, schema 4 with validated closure flags and V2 schema-1/2/3 upgrades. [Current completion and persistence contract](site-completion.md) records the flow and checks.
Supersedes: The previous same-day requirement to manually dig remaining tiles after collection, leave the cleaning success panel manually, and keep completed pits enterable. The existing 8 × 8 geometry, depth configuration, two-hit shovel loop before recovery, cleaning mechanics, and unrelated museum/site content are unchanged.

### 2026-10-07 — Digging and cleaning polish

Decision: Improve the shovel motion while keeping feet planted; allow brushing throughout the dirt canvas; require the explicit **Стави у торбу** action after cleaning; modestly accelerate sequential cleanup; allow walking over unexcavated soil while preserving pit boundaries.
Reason: Miloš's explicit follow-up polishing request for the existing V2 systems.
Impacts: Bent-arm shovel poses and torso lean, full-tray coverage with readiness derived from the existing mask, schema 5, a guarded bag action, 0.32-second tile pops, surface-relative walking, and ladder entry/exit collision. [Implementation and persistence details](digging-polish.md).
Supersedes: Automatic collection and dismissal of the cleaning popup, the 0.45-second cleanup default, and solid unexcavated-tile obstacles. The existing forgiving cleaning threshold remains tuning; at completion the final specks clear before the bag action is enabled. Museum, site layout, content, and progression remain intact.

### 2026-10-08 — Authorize the first complete discovery-to-display slice

Decision: Miloš requested Phase 3: recover/clean every required find, assemble a growing display with forgiving drag and click placement, reveal the completed specimen's name/story, and end the bounded slice clearly. Preserve the first-displayed-discovery tutorial cutoff and site completion independent of museum placement. Do not add further specimens, sites or simulation systems.
Reason: Explicit Phase 3 implementation request supplied as an attachment.
Impacts: Two anatomy groups, accepted placement persistence (schema 6), derived inventory/completion/tutorial dismissal, and bounded completion/card UI. The user explicitly delegated the minimum anatomy-group count: the implementation chooses **two**, head and body/legs, because this is the minimum that exposes partial assembly. [Content, save compatibility and review contract](phase3-slice.md).
Supersedes: The Phase-2-only implementation boundary for this requested slice. The latest shovel, full-tray brushing, explicit bag action, cleanup/exit timing and closure decisions remain intact.

Implementation assumptions, not separately confirmed owner decisions: identify the reused quadruped study as stylized Eryops pending content/art review; use a 28px forgiving drop margin; convert an older collected single-find entitlement to both groups so a previously exhausted site stays closed. These choices and their rationale are recorded in the contract above. Scientific review is still required.

Observed comprehension issues are recorded separately in [Phase 3 QA](qa/phase3.md). No Luka play session occurred during implementation, and no tutorial-cutoff change was made or approved.

### 2026-10-08 — Dimetrodon requires six finds

Decision: The first specimen is Dimetrodon, with exactly six required groups: skull, spine and sail, ribs, front legs, hind legs and tail. Every find must be recovered and cleaned before collection. Collection, site completion and museum placement remain distinct; exhaustion is saved before animation and does not depend on placement. V1 reference screenshots do not establish existing V2 implementation.
Reason: Miloš's explicit Phase 3 excavation/collection request.
Impacts: Six shared definitions and first-site tiles, schema 7, rule/save regression tests and the existing six-group presentation integration. [Current contract and migration assumptions](dimetrodon-collection.md).
Supersedes: The earlier same-day two-group minimum and Eryops implementation assumption. No additional specimen or broader progression is authorized.

Compatibility assumption: map the previous combined-body progress to its five component groups and head progress to skull, preserving already accepted work and closed legacy sites. Fresh saves require six separate finds. This is documented implementation behavior, not a new owner-approved balance rule or a reward.

### 2026-10-11 — Assemble Dimetrodon against a whole-skeleton guide

Decision: Miloš requested museum assembly guided by the V1 video, with recovered parts placed once into their anatomical positions, a visibly growing skeleton, and persistent partial/completed displays. Preserve excavation, cleaning, movement, museum layout and six-part recovery progression.
Reason: Explicit museum fossil assembly request. The supplied video is present at `docs/references/museum/fossil assembly.mp4`.
Impacts: A close preview reusing the actual museum model, anatomical placement markers, recovered-part thumbnails, brief placement feedback, and a completed-model view on the story card. Existing `placed` state, validation and schema 7 remain. [Behavior, assumptions and QA](qa/museum-assembly.md).
Supersedes: The separate-card assembly presentation. The video's demonstrated ordering is not treated as mandatory; existing any-order placement remains an implementation assumption.

### 2026-10-18 — Replace floating exhibit cards with floor circles

Decision: Remove the floating exhibit card in every assembly state. Use a floor circle like the museum exit: blue for a stand with no placed bones, yellow for partial assembly, green for a complete fossil.
Reason: Miloš's explicit screenshot-based request.
Impacts: Museum presentation and the assembly/story entry point. Color derives from existing placed groups; inventory and saved progression remain unchanged. Walking onto the circle opens assembly or the completed story; closing it requires leaving and re-entering before automatic reopening. Clicking the circle remains available.
Supersedes: The floating plaque/button entry point and historical V1 incomplete-exhibit color guidance.

### 2026-10-18 — Name completed stands and expand the fossil story

Decision: Show the fossil's name on the stand's white plate once assembly is complete. Expand the opened educational card using the supplied V1 screenshot as a reference: a skeleton preview and short explanations about when it lived, its food, appearance and whether it was a dinosaur.
Reason: Miloš's explicit follow-up request and two screenshots.
Impacts: Completion-derived lettering on the physical plate, a slightly wider plate for Cyrillic lettering, and Serbian Cyrillic story content/layout. Preserve the floor-circle entry point, assembly behavior and existing saved progression. Facts are checked against museum sources, with source notes in `docs/qa/exhibit-story.md`.
Supersedes: The blank completed plate and short two-paragraph fossil card.

### 2026-10-18 — Show bone pictures in the bag

Decision: Replace the bag's text-only list with pictures of the owned parts, matching the assembly tray.
Reason: Miloš's explicit request and bag/assembly screenshots.
Impacts: Reuse the assembly illustrations, Serbian names and part numbering in a responsive bag grid. Keep existing inventory rules: only collected parts that have not been placed appear. Tiles are for viewing; assembly still happens at the stand.
Supersedes: The bag's plain bulleted list.

### 2026-10-18 — First whole fossil: trilobite

Decision: Start the proposed Phase 4 whole-fossil increment, using a trilobite on a stone slab. A whole fossil goes directly from the bag onto its stand without an assembly puzzle.
Reason: Miloš asked to start the proposed solution and explicitly selected “Trilobite (recommended)” over Apateon.
Impacts: Add one find, one small museum stand and a short Serbian Cyrillic card. Reuse digging, cleaning, bag pictures, floor-circle interaction and persistence. As the smallest playable acquisition path, make the existing second-site marker enter a separate one-level 8 × 8 pit after the first site closes; there is no purchase or currency. These dimensions and free prerequisite entry are implementation defaults for this increment, not a commitment to later site balance. Preserve all existing Dimetrodon progress. The third site remains unavailable. Existing scientific-review and Luka-playtest gates remain open.
Supersedes: The second marker being reserved for a future purchase in the earlier one-site prototype. Does not authorize visitors, economy or a larger collection.

### 2026-10-18 — Shared pits and explicit placement for small fossils

Decision: Small whole fossils belong in the same dig pit as large specimens. The trilobite shares the first pit with Dimetrodon's six parts. Placing a small fossil should work like placing a large fossil's parts: open the stand, select its recovered picture and click its target or drag it into place.
Reason: Miloš explicitly requested both corrections after reviewing the first trilobite increment.
Impacts: Seven discoveries in one pit; closure requires all seven collected. The slab remains one intact part. Entering its circle opens placement without consuming the bag item. The second pit is no longer playable. Schema 9 preserves recovered/placed fossils and partial cleaning from schema 8; older first pits reopen only if the slab is missing, with existing bone and earth progress retained. See [current behavior and QA](qa/shared-pit-slab.md).
Supersedes: The separate trilobite pit and automatic museum placement from the earlier Phase 4 increment. No new site, economy or collection batch is authorized.

### 2026-10-18 — Eryops, second excavation and larger museum

Decision: Eryops is the next fossil, recovered in another excavation site and displayed on its own stand in an enlarged museum. Use Miloš's `docs/references/museum/Eryops.png` as the skeletal reference.
Reason: Miloš explicitly requested these four additions.
Impacts: Add a distinct low, broad-headed skeleton, its recovered-part pictures and educational card; reuse digging, cleaning, click/drag assembly and saved progress. Extend the museum to fit another large stand with clear routes. Implementation defaults: six groups (skull, spine, ribs, front legs, hind legs, tail), a second 8 × 8 one-level pit opening after first-site closure, and no purchase. These defaults do not establish later content counts or balance. The trilobite stays with Dimetrodon in the first pit.
Supersedes: The second plot being unavailable in the preceding shared-pit increment. No visitors, economy or extra small species are included.

### 2026-10-19 — Fossils span multiple dirt tiles

Decision: Larger finds must lie beneath several dirt tiles: long tails, broad ribs and whole fossils should no longer be squeezed into one tile.
Reason: Miloš explicitly requested size-appropriate excavation footprints.
Impacts: Both current pits use non-overlapping footprints, with intact silhouettes revealed progressively beneath removed soil. Cleaning starts only after every covering tile is cleared. Implementation defaults: four-tile tails, 2 × 2 ribs/limbs/slab, and proportionate skull/spine areas. Preserve the two-hit shovel action, collection, assembly and closure rules. Schema 11 retains old earth work and expands already uncovered finds so existing cleaning and collection never regress. See [behavior, save contract and QA](qa/find-footprints.md).
Supersedes: One dirt tile per discovery and the fixed single-column find layout. Does not add finds, sites, rewards or dependencies.

### 2026-10-19 — Gradually deeper sites and two-layer soil bands

Decision: Each successive excavation site is deeper than its predecessor, and each soil color spans two vertical excavation layers. Keep the first tutorial pit approachable and the sequential completion prerequisite unchanged.
Reason: Miloš explicitly requested data-driven depth progression, matching soil bands and safe saved-progress behavior.
Impacts: The gradual implementation default is one additional layer per site: 1, 2, 3, 4…; the existing 8 × 8 horizontal grid and 0.7-unit layer height remain. The first site's single layer is a truncated first color band. Soil columns and walls share the same band mapping, with ladders reaching the deeper floors. Schema 11 retains normalized excavation percentages and all recovered finds; fully cleared columns stay clear. Only the existing two sites are playable. See [depth progression and QA](qa/depth-progression.md).
Supersedes: Equal depth for the first two sites, depth increasing only every second site, and one color per layer. Does not unlock additional sites or change collection/placement rewards.

### 2026-10-19 — Clear whole layers and share the first pit's camera

Decision: Every tile of the current excavation layer must be cleared before digging any tile in the next layer. The second excavation site must use the same camera angle as the first.
Reason: Miloš explicitly requested both corrections after testing progressive depth.
Impacts: Derive the active layer from the shallowest remaining column across the whole active site. Both proximity selection and shovel actions obey that layer. Retain older uneven excavation saves without erasing deep progress; unfinished upper layers take priority. Use the original fixed camera position and target for every pit. Two-hit layers, paired soil-color bands, sequential site unlocks and automatic completion remain unchanged. See [QA](qa/layer-order.md).
Supersedes: Independent column-by-column descent and the steeper camera introduced for deeper pits.

### 2026-10-19 — Mixed directions for larger buried bones

Decision: Some larger fossil pieces run vertically across the dirt grid, alongside horizontal pieces.
Reason: Miloš requested more variation in the placement of large bones.
Impacts: The first pit's tail occupies one column by four rows, and the second pit's spine occupies one column by three rows. Move the first pit's slab to keep all footprints separate. Covered tile counts stay the same; the existing renderer fits and turns each silhouette to its footprint. Schema 12 validates schema 11 against its original layout, keeps earth progress, and exposes the new footprint of every previously uncovered find. Cleaning, collection, placement and site closure survive migration. See [QA and screenshots](qa/find-orientation.md).
Supersedes: The horizontal layouts for those two pieces. Layer order, depth progression, camera and sequential unlock rules stay as previously decided.

### 2026-10-21 — Bones extend through soil depth

Decision: A larger fossil piece can extend through two or three different vertical dirt layers. This means depth below the surface, not rotation across the pit floor.
Reason: Miloš clarified the meaning of “vertically” and requested reusable logic for future larger fossils.
Impacts: Define each find's optional shallow/deep layer and slope direction in content. Derive its covering dirt cells and rendered elevation from the same placement. Reveal shallow sections as their soil clears; cleaning waits for all occupied depths. Keep whole-layer digging order, the tutorial's single layer, existing camera and unlock rules. Use Eryops's spine as the two-layer example and verify three-layer placement in tests without adding another playable site. Existing tile progress and collected finds remain valid. See [implementation and QA](qa/burial-depth.md).
Supersedes: The preceding interpretation that turning bones across grid rows fulfilled the requested vertical placement.

### 2026-10-21 — Natural two-handed shovel motion

Decision: Correct the digging animation so the shovel stays clear of the head and the hands hold it naturally.
Reason: Miloš supplied `docs/references/dig-sites/digging.mp4`, showing the shovel passing through the head and awkward arm movement.
Impacts: A short forward shovel action, crossbar-centered interpolation, downward elbow bends and terrain-aware grip positioning. Preserve planted feet, digging cadence, hit timing and all progression/save behavior. See [before/after and QA](qa/shovel-pose.md).
Supersedes: The backward-lifting shovel poses from the October 7 polish pass.

### 2026-10-21 — Development game speed selector

Decision: Add ×1, ×2, ×5 and ×10 game speed controls for development and testing.
Reason: Miloš explicitly requested a testing toggle with these four speeds.
Impacts: Show the selector in the Vite development build. Scale movement, digging and automatic cleanup/return using bounded simulation steps. Default to ×1 on reload/reset; keep the setting outside saved game progress. Cleaning and assembly remain pointer-driven. Production builds retain normal speed without the testing control.
Supersedes: Development play previously always ran at normal speed.

### 2026-10-21 — Compare fossils with living-animal illustrations

Decision: Put the completed fossil on the left of its story card and a picture of the living animal on the right, using web-sourced illustrations.
Reason: Miloš marked this layout on the Dimetrodon story screenshot and requested pictures from the web.
Impacts: Use the same responsive comparison for the three current exhibits, with local licensed illustrations, attribution and reconstruction notes. Stack the two views on narrow screens. Preserve assembly, story facts and all saved progression.
Supersedes: The completed story card's full-width fossil-only preview.

### 2026-10-22 — Optional story button on completed exhibit circles

Decision: Stepping onto a completed fossil's circle shows an **О фосилу** button instead of automatically opening its story card.
Reason: Miloš wants to walk past completed exhibits without unwanted windows opening.
Impacts: All three completed exhibits offer an explicit button while the player is on their circle. Leaving hides it; closing the story lets the player reopen it without stepping off. Unfinished exhibits keep automatic assembly, and final placement keeps its existing completion reveal. Direct circle clicks remain an explicit way to open a card. No save or progression changes.
Supersedes: Automatic story opening on entry to completed circles in the October 18 marker decision.

### 2026-10-22 — Open the front of excavation pits

Decision: Remove the highlighted camera-facing pit frame and foreground obstruction so deeper layers and the character remain visible.
Reason: Miloš's screenshot shows the front edge hiding the character as excavation descends.
Impacts: Cut away the front (-Z) wall, coping and ground apron; retain the other three sides, ladder and original camera. Mark exposed soil-layer boundaries with subtle seams, including layers of the same color. Match the outside walking limit to the removed apron so the character cannot walk into empty space; retain the pit barrier and ladder entry. Keep digging progress, depth, collection and saved state unchanged.
Supersedes: Fully enclosed excavation presentation at the near edge.

### 2026-10-22 — Slightly turn the excavation view

Decision: Rotate the excavation view a few degrees in the direction marked by Miloš, making the open front face the viewer more directly.
Reason: Miloš requested an angle adjustment after reviewing the front cutaway.
Impacts: Use an 8° horizontal camera orbit as the initial tuning, shared by both excavation sites. Keep camera height, distance, target and framing unchanged. Match screen-relative keyboard controls to the new view. Museum/outdoor views, pit geometry and saved progress stay unchanged.
Supersedes: The exact original camera azimuth for excavation; all pits still share one angle.

### 2026-10-22 — Remove excavation progress card

Decision: Remove the excavation card showing “Откопано”, its percentage/bar and digging instructions.
Reason: Miloš marked the card as unnecessary.
Impacts: No information card during excavation. Keep cleaning accessible through a standalone “Очисти фосил” / “Настави чишћење” button when a revealed find is available. Preserve outdoor site information, the header and gameplay/save behavior.
Supersedes: The persistent excavation progress/instruction card.

### 2026-10-23 — Authorize Phase 6 direction and a planning-only assessment

Decision: Proceed with Phase 6 museum management following Miloš's supplied specification. The immediate deliverable is a repository-grounded architecture, gameplay and implementation proposal; do not modify gameplay code and stop for approval before Increment 6.1. Keep Phase 5 open until its actual remaining gates pass.

Approved gameplay direction:

- Ticket income increases gradually for each unique fully completed and displayed fossil; incomplete/undisplayed fossils contribute nothing. Some dirt tiles grant small one-time coins. All V2 values remain configurable and require approval; do not inherit V1 numbers.
- Purchases cover museum expansions, stands and excavation sites, then helpers and separately approved upgrades. Validate prerequisites and affordability, keep ownership permanent, prevent duplicates and economic deadlocks.
- A dedicated hub/menu world map shows defined sites and their periods, availability, prices/prerequisites and travel. The first site is free; later unlocks cost money. Preserve independent progress and last valid location, with a safe hub fallback. New site content/periods need separate scope approval.
- Visitors follow readable routes, visit displayed fossils and leave without blocking Luka. Cashier/payment behavior and exact scaling are to be proposed before implementation.
- Helpers are approved for later increments only, after prerequisite systems. They are permanent purchases with configurable limits, less effective than Luka, assigned to one unlocked site, and work only while that site is active. No offline excavation/discovery/resources or elapsed-time catch-up; hidden tabs and blocking states pause work.
- Leaving pauses and preserves unfinished helper tasks; reassignment cancels only unfinished task progress while preserving ownership, future permanent upgrades and committed discoveries. Invalid tasks are cancelled without destroying unrelated entitlements.
- Each site has its own persistent fossil storage box for helper discoveries. Record confirmed discoveries before delivery animation; normal delivery deposits in that site's box for manual collection, not directly in the bag. Leaving/reloading/reassigning during delivery preserves the find in its original site's storage; collection cannot duplicate it.
- Persist money, entitlements, progress, helpers/tasks, confirmed discoveries/storage and necessary visitor/payment data in the existing local architecture. No backend, accounts, multiplayer or cloud saves. Explain client-side durability/integrity limits honestly.

Reason: Miloš explicitly supplied the consolidated Phase 6 requirements and requested planning before implementation.

Impacts: [Phase 6 plan](phase6-plan.md), updated roadmap and current-status note on the historical architecture proposal. Required sequence is 6.1 economy foundation, 6.2 stands/expansion, 6.3 map/sites, 6.4 visitors/tickets, 6.5 helpers, 6.6 storage/persistence, 6.7 separately approved upgrades. The plan's numbers, cashier recommendation, cleanup coin policy, helper cleaning/work semantics, migration entitlements and release grouping are recommendations, not decisions recorded as approved here.

Supersedes: Phase 6 being wholly deferred and helpers being unapproved future ideas. Earlier free site/stand behavior remains the running implementation until approved increments change it. Does not close Phase 5, approve new species/sites, authorize gameplay changes during this assessment, or approve upgrade implementation.

### 2026-10-23 — Approve Increment 6.1 economy foundation

Decision: Implement 6.1 with 20 starting coins, a saved 12.5% chance of one coin per cleared soil cell-layer, and exactly-once settlement during both ordinary excavation and automatic cleanup. Existing V2 saves receive the starting amount once and keep their progress; already-cleared soil earns no retroactive money. Publish economic success only after saving, with gameplay paused for retry after a failed write.
Reason: Miloš explicitly approved the proposed 6.1 defaults and implementation.
Impacts: Money/coin state, versioned local persistence, balance/earnings UI, transaction/session protection and focused unit/browser QA. Existing stands and site access remain free during 6.1. The approved implementation plan is [Phase 6 plan](phase6-plan.md).
Supersedes: The planning-only gate for 6.1. Later increments and their proposed numerical/interaction decisions remain outside this authorization; Phase 5 stays open.

### 2026-10-23 — Approve Increment 6.2 stands and expansion in isolated QA

Decision: Implement fixed-slot stand purchases at 12 coins for Dimetrodon, 8 for the trilobite and 12 for Eryops, plus an 18-coin expansion opening the existing Eryops wing. Assembly remains at owned stands and accepts partial placement. Existing V2 saves retain every current stand and all current space, including empty stands, without payment or refunds. Keep paid progression in a separate QA mode until ticket income is ready.

Reason: Miloš requested 6.2 and explicitly selected the proposed price, fixed-slot, assembly, migration and QA-release package.

Impacts: New games in the purchase preview start with the original 16-unit hall and no stands. Expansion requires a completed first-pit display; Eryops's stand requires the wing and access to site two (currently first-site closure; paid site ownership belongs to 6.3). A schema-14 QA snapshot stores ownership and paid/legacy provenance. Normal 6.1 play retains schema 13 and free stands/site progression. The development preview uses `?purchases=1`, a separate save key and writer lock; production ignores that parameter. See [6.2 QA](qa/purchases.md).

Supersedes: The unapproved status of 6.2 prices, fixed slots, first-hall/wing layout, assembly-at-stand interpretation and grandfathering. Authorizes neither visitors nor a money grant to compensate for missing ticket income. Phase 5 acceptance and later increments remain open.

### 2026-10-24 — Approve Increment 6.3 map, sites and saved travel

Decision: Miloš requested Phase 6.3 after the proposed 24-coin second-site package. The first site remains free. New access to site two requires first-site closure, one completed display and a single 24-coin purchase. Purchasing and travelling are separate actions. Miloš explicitly chose “Preserve already-earned access”: an existing save keeps site two free if first-site closure or legitimate second-site progress already earned access; early saves adopt the purchase rule.

Impacts: The same isolated `?purchases=1` preview now uses schema 15, with site receipts and `hub` / `site-camp` / `site-pit` locations. Schema 14 remains a frozen migration reader. Map access is available in the header and at the world travel sign. Automatic cleanup/exit completes before travel resumes. Invalid location metadata falls back to the museum while invalid economic/progress data remains protected. Closed pits restore to their visitable camps. Normal play remains schema 13 until 6.4 supplies recurring income.

Reversible presentation choices for review: Зелена пољана and Окерни брег, green/ochre campsite palettes and simple vector map pictures. “Перм” reuses the existing large-specimen period text; the camps are gameplay settings, not ancient habitat reconstructions, and no narrower age is asserted for the generic trilobite. The third site is an unavailable placeholder with no selected period. No fossil redistribution or new specimen facts.

Supersedes: The pending 6.3 cost/prerequisite and legacy-access decisions. Visitors, helpers, storage boxes and future site content remain outside this increment. See [6.3 QA](qa/world-map.md).

### 2026-10-24 — Approve Increment 6.4 visitors and attended ticket sales

Decision: Miloš requested 6.4 and explicitly selected the proposed package: standing at the desk serves one visitor per second; payment credits the coin balance immediately after saving. Tickets cost 2/3/4 coins for 1/2/3 unique completed displays. Visitors arrive every 12/10/8 seconds respectively, capped at six total and three unpaid. No visitors arrive before the first completed display. No offline income. Reload retains unpaid visitors and retires paid visitors without repayment. No cash pile or automatic cashier.

Impacts: Implement bounded visit records and a monotonic sequence, derived ticket price, simple nonblocking visitor routes and safe income commits. Keep existing digging rewards and purchase prices. Verify the zero-drop progression route, migrations and browser flows before enabling the combined 6.2–6.4 paid progression in normal play under the existing release gate. Existing saves retain stands/space and already-earned site access. Helpers and storage remain later increments; Phase 5 human acceptance remains open.

Delivery update, 2026-10-26: schema 16 and the combined paid loop are enabled in normal development/production play after 130 tests, the build, visitor/purchase/map/full-journey browser regressions and production migration/isolation checks passed. The development QA flag still selects an independent slot. See [6.4 QA](qa/visitors.md). This fulfills the previously accepted recurring-income prerequisite; it does not close Phase 5 human acceptance.

### 2026-10-26 — Approve Increment 6.5 helpers in isolated QA

Decision: Miloš requested 6.5 and explicitly selected the proposed package: one permanent helper costs 60 coins, requires two completed displays, second-site ownership and unfinished eligible work. The global limit is two, with only the first available until later productive content is approved. A helper contributes half a player hit every 1.5 seconds: six seconds of work per untouched layer, plus walking. Leaving preserves private task progress; reassignment cancels only unfinished work. No offline work.

Impacts: Implement ownership, assignment, reachable tasks, player priority and a visible helper in a separate `?helpers=1` development save. Normal play remains schema 16. In this preview helpers skip clears that would reveal a fossil; Luka retains manual discovery/cleaning. Release helpers only after 6.6 supplies original-site custody, delivery recovery and manual storage collection. No storage, upgrades, free helper migration or new site is authorized in 6.5.

Supersedes: The unapproved 6.5 price, limits, effectiveness and release grouping. The 6.6 cleaning decision and Phase 5 human acceptance remain open.

### 2026-10-26 — Approve Increment 6.6 storage and manual cleaning

Decision: Miloš requested 6.6 and selected the proposed storage flow: a helper's confirmed find belongs to its original site's box, with one slot per finite authored find and no capacity fee. Luka selects a dirty stored find, uses the existing forgiving brushing activity, then explicitly presses Стави у торбу. Interrupted cleaning retains its mask. Leaving, reassigning or reloading during delivery safely deposits the find at its original site.

Impacts: Add canonical discovery custody, visible carrying and site boxes, strict save validation/migration and interruption checks. Preserve manual discovery, prices, helper effectiveness and site completion only after manual cleaning/collection. Fulfill the accepted 6.5–6.6 release gate before enabling helpers in normal play; QA slots remain independent. No upgrades or new sites are included.

Supersedes: The pending 6.6 cleaning/capacity choice and the temporary 6.5 no-exposure boundary once storage is available. Phase 5 human acceptance remains open.

Delivery update, 2026-10-26: schema 18 and the combined helper/storage flow are enabled in normal play after 149 tests, the production build, storage/helper/visitor/map/full-journey browser regressions and production purchase/migration/isolation checks passed. Both development QA slots remain independent. See [6.6 QA](qa/storage.md). This fulfills the accepted storage prerequisite for releasing helpers; it does not approve upgrades or close Phase 5 human acceptance.

### 2026-10-26 — Approve Increment 6.7 permanent upgrades

Decision: Miloš selected the proposed package: one permanent level each of boots (16 coins, +20% player walking), shovel (24 coins, 0.8-second swing with two hits unchanged) and helper tools (30 coins, 4.8 seconds per untouched layer). Player upgrades require one completed display; helper tools require the owned helper; digging upgrades also require useful unfinished work at an owned site. Existing saves receive no free upgrades. Visitor improvements remain deferred. Enable normal play after verification.

Impacts: Implement the [6.7 package](phase6-7-upgrades.md), retaining helper task percentage, original-site custody and existing income/completion rules. Persist unique paid upgrade ownership; migrate without grants. Phase 5 human acceptance remains open.

Supersedes: The pending 6.7 price/effect/prerequisite and release decisions. No additional helper, site or species is authorized.

Delivery update, 2026-10-26: all three upgrades are enabled in normal play under schema 19 after 159 tests, the production build, focused upgrade and production checks, and helper/storage/map/visitor/full-journey browser regressions passed. Existing saves retain progress with no free upgrades. See [6.7 QA and screenshots](qa/upgrades.md). Remaining work is combined human playtesting and Phase 5 readiness; no further content scope is implied.

### 2026-10-30 — Front visitor entrance, reversed cashier and visible ticket money

Decision: Add an entrance on the museum's front edge, with visitors arriving there and waiting in front of the cashier. Move Luka's selling circle to the opposite side of the desk. Show money piling beside the cashier. Miloš explicitly selected a visual pile with ticket payments still credited immediately.

Impacts: Shared doorway/queue/station geometry in both hall sizes, a register facing the selling circle, visitor routing around that circle and a bounded gold-coin display derived from committed lifetime ticket income. The display restores from existing sales counters, stays unchanged on failed payments and clears on reset. It is not money waiting to be collected; spending does not erase the visual history of ticket sales. The pile's visual size caps at 40 coins to preserve readability. No new save fields or migration, prices, service timing, capacity or collection interaction.

Supersedes: The October 24 “no cash pile” presentation choice and the previous rear arrival point. Immediate credit and all payment integrity rules remain in force. See [entrance and cashier QA](qa/visitor-entrance.md).

### 2026-10-30 — Museum plaza, street, bus stop and parking

Decision: Add a plaza and street in front of the museum, with a bus stop and parking.
Reason: Miloš requested this next step after the front visitor entrance.
Impacts: A paved frontage, crossing aligned with the entrance, sheltered bus stop with a stationary bus, three parking spaces with two parked cars, and small planted beds. Match the existing low-poly scene and both hall sizes; reframe the museum camera without changing its angle or screen-relative controls.
Bounded implementation assumption: these are scenery in this pass. Player bounds, visitor spawning/service, travel, income and save schema remain unchanged. No bus schedules, vehicle simulation or new outdoor activities are introduced. See [exterior QA](qa/museum-exterior.md).

### 2026-11-07 — Phase 6 gameplay fixes, batch 1

Decision: Ticket sales create pending cashier revenue, collected explicitly by clicking/tapping banknotes. Vary visitors' viewing sides, positions and observation times while preserving navigation and the visitor lifecycle. Remove excavation-site prerequisites from every stand purchase; retain prices and legitimate placement restrictions.

Reason: Miloš's explicit Phase 6 batch-1 bug-fix request.

Impacts: Schema 21 stores `pendingTicketRevenue` separately from spendable coins. Migration preserves previously credited income and starts pending revenue at zero. Collection uses the existing critical commit/retry and writer-lock system. The fixed banknote pool caps at 20 notes, while the Cyrillic collection button shows the exact amount. Tours sample reachable perimeter positions with occupancy preference and 3.5–6.5-second observation times. Eryops still needs the west wing for placement, but neither site-two ownership nor first-site closure gates its stand. Site progression, prices, partial purchase deposits and attended ticket service remain unchanged.

Supersedes: October 24/30 immediate ticket credit and historical coin-pile presentation, and the excavation-site prerequisites for stands. See [batch-1 QA and engineering review](qa/phase6-batch1.md).

### 2026-11-09 — Approve Phase 7.4A Permian room definitions

Decision: Museum 1 is dedicated to the Permian, with three ordered rooms and 17 exhibits (8 large, 9 small). Room 1 contains Dimetrodon, Eryops, trilobite and Walchia, featuring Eryops. Room 2 contains Moschops, Estemmenosuchus, Edaphosaurus, Arthropleura, Glossopteris and Captorhinus, featuring Moschops. Room 3 contains Gorgonops, Scutosaurus, Inostrancevia, Helicoprion, Gorgonops tooth, Dicynodon and a Permian ammonoid, featuring Inostrancevia. Each room requires all its listed exhibits for completion. Room 1 is initially available; completion of the preceding room makes Room 2/3 eligible for purchase, not automatically owned.

Reason: Miloš's explicit Phase 7.4A specification.

Impacts: Add isolated room/exhibit planning definitions and pure derived helpers only. The existing three playable exhibits, west wing, prices, sites, geometry and schema 22 stay unchanged. The other 14 exhibits remain planned; no parts, discoveries, assets, stories or purchase offers are authorized by this definition task. See [Phase 7.4A definitions](phase7/7.4a-room-content-definitions.md).

Supersedes: Earlier uncertainty about the first museum's theme, room sequence and collection size. This does not authorize their gameplay/persistence integration or expansion-credit migration.

Additional explicit constraint: every room's required exhibits must be obtainable, reconstructable and displayable without ownership of any direct or indirect successor room. Validate declared predecessor and required-display dependencies now; reject cycles and successor dependencies. Future site/content integration must enforce the same rule across acquisition, reconstruction and display prerequisites. The site graph is not yet defined, so no excavation unlock rules are invented and full progression reachability is not claimed as verified. This addition changes no live gameplay, purchase rule or persistence contract.

### 2026-11-09 — Complete Phase 7.4B pure room progression rules

Decision: Room completion requires every required fossil's assembled/restored parts, actual display on a correct owned stand, and availability of that stand's assigned room. Replace trusted completed-exhibit ID lists with explicit typed inputs. Reuse one pure display predicate for missing-required-exhibit, featured-exhibit and completion/status queries. Featured completion alone grants no room completion, purchase eligibility, money or bonus.

Reason: Miloš's explicit Phase 7.4B request following the completion verification.

Impacts: Synthetic test-only recipes and stands support planned IDs without activating content. Update the isolated helpers and their callers/tests; retain existing dependency validation. No live purchase commands, economy, schema 22, west-wing credit, sites, fossils or presentation integration. See [Phase 7.4B rules](phase7/7.4b-room-progression-rules.md).

Supersedes: The hypothetical trusted `completedExhibitIds` input from Phase 7.4A. Approved room membership and the no-successor-dependency constraint remain unchanged.

### 2026-11-09 — Phase 7.5A persistent room ownership baseline

Decision: Introduce schema 23 with a version-1 Permian room ownership envelope. Derive initially available Room 1 from a frozen initial-room definition; leave Rooms 2 and 3 unowned. Preserve all historical progress, financial records, west-wing receipts and partial payments. Eligibility remains distinct from ownership.

Reason: Miloš's explicit Phase 7.5A request.

Impacts: Migrate validated schema-22 saves and the supported historical chain, retain the room envelope across existing runtime transitions and use the existing commit/retry/reset/session mechanisms. Accept only empty purchase receipts until future versioned rules can validate room prices and spending. See [Phase 7.5A contract and validation](phase7/7.5a-room-ownership-save-contract.md).

Boundary: No active room purchase, west-wing credit conversion, new content, geometry or live progression gate. Phase 7.5B credit migration and Phase 7.5C purchases require their own explicit contracts and validation. The planned four-exhibit Room 1 gate does not affect the playable west wing.

### 2026-11-09 — Phase 7.5B west-wing investment credit

Decision: Preserve paid west-wing investment as dedicated future-expansion credit: 18 for a valid paid purchase, the exact cumulative amount for partial contributions, and zero for legacy zero-paid ownership or no investment. Continuing existing west-wing payments must update this credit in the same durable transaction. Preserve the original receipts, deposits, current access and purchase behavior.

Reason: Miloš's explicit Phase 7.5B specification.

Impacts: Schema 24 adds a versioned west-wing source record with recognized, remaining and consumed amounts. Recognized/remaining must equal verified investment; consumed remains zero. Credit is neither new income nor spendable cash. Historical validators remain unchanged. See [Phase 7.5B migration and validation](phase7/7.5b-west-wing-credit-migration.md).

Boundary: No credit consumption, room purchase, new gate, content, geometry or UI. Phase 7.5C needs a versioned transaction/accounting extension before spending can be enabled.

### 2026-11-11 — Phase 7.6A future Permian fossil/site dependency graph

Decision: Approve the strict global exhibit/stand order Dimetrodon, trilobite, Eryops, Walchia; Moschops, Arthropleura, Estemmenosuchus, Glossopteris, Edaphosaurus, Captorhinus; Gorgonops, Helicoprion, Scutosaurus, Gorgonops tooth, Inostrancevia, Dicynodon, Permian ammonoid. Preserve the three rooms' membership and featured exhibits. Only the next stand is eligible after valid display of all preceding exhibits and ownership of its room; eligibility never grants ownership.

Decision: Approve eight future site assignments: Dimetrodon/trilobite; Eryops/Walchia; Moschops/Arthropleura; Estemmenosuchus/Glossopteris; Edaphosaurus/Captorhinus; Gorgonops/Helicoprion; Scutosaurus/Gorgonops tooth; Inostrancevia/Dicynodon/Permian ammonoid. Preserve `courtyard-dig` and `eryops-dig`; use specimen-based stable IDs for Sites 3–8. The initial site is free and available without buying a stand. Each later site's eligibility requires its first listed exhibit's purchased stand and the site's owned room. Purchase the site once for all its fossils; early acquisition cannot bypass stand order. Prices 0/20/30/40/50/60/75/90 remain provisional, not live values.

Decision: Future excavation materials and coefficients use two-layer groups (layers 1–2, 3–4, then 5), independently configurable per site, with positive material resistances. Depth counts and coefficients remain balancing candidates. Purchased digging helpers and their upgrades must persist across museums; a player visit activates work at each new site, work continues elsewhere while the game runs, closing/pausing stops work without offline catch-up, and recovered parts remain in the original site's chest until player transport.

Reason: Miloš's explicit Phase 7.6A specification.

Impacts: Future-only definitions, pure ownership/display queries reusing Phase 7.4B, structural and mixed-dependency cycle validation, a deterministic synthetic reachability witness, isolated depth metadata, and tests. See [Phase 7.6A graph and limitations](phase7/7.6a-fossil-site-dependency-graph.md). No live offers, travel sites, models, purchases, geometry, helper behavior, ticket prices, west-wing functionality or schema-24 contracts change. The existing ownership/save contract still cannot accept future room purchase receipts.

Supersedes: The v2.1 simulation's hypothetical placement of Inostrancevia at Site 7, its site-before-stand policy, and its recommendation to choose room-specific order rather than the now-approved strict global sequence. That historical simulation remains reproducible and is not retroactively rewritten. Complete physical acquisition/reconstruction/display reachability remains unverified until real future content exists; this phase verifies the planned dependency graph only.

### 2026-11-11 — Phase 7.7A makes the full existing hall Early Permian Room 1

Decision: Room 1 is initially available and contains the two existing large stands (Dimetrodon and Eryops), the trilobite slab, and a non-purchasable reserved small Walchia stand. Eryops no longer requires west-wing ownership or payment. Keep the three active identities, prices, sites and current purchase ordering; do not activate Walchia or later rooms.

Reason: Miloš's explicit Phase 7.7A layout and access specification.

Impacts: Use the existing 25×12 floor from the start, preserve active fossil/entrance/cashier anchors, add Walchia at (-11,4.5) and a closed far-wall recess for the future room connection. Remove the live wing offer; preserve historical receipts, deposits and expansion credit without refunds. Schema 24 retains its serialized shape and number, with an explicit current-reader Eryops prerequisite policy; historical readers/contracts remain frozen by default. See [layout, validation and review](phase7/7.7a-early-permian-room-layout.md). Progressive purchasing, Walchia content and Room 2/3 remain deferred.

Supersedes: The live Eryops west-wing gate and compact/expanded floor distinction. Historical contract behavior and the future four-fossil Room 1 completion definition are unchanged.

### 2026-11-12 — Phase 7.7B progressive purchasing and Economy v2 MVP

Decision: Activate only Dimetrodon → Trilobite → Eryops stand purchasing, gated by valid preceding displays, at 12/8/16 coins. The existing Eryops site costs 20 for new purchases and requires its owned stand. Valid large/small displays contribute 4/2 admission, producing 4/6/10 along the new sequence. Preserve Room 1 geometry, current excavation/cleaning, visitor arrivals/capacities, manual collection, historical payments and unused expansion credit. Walchia and later content remain inactive; three active displays do not complete the four-exhibit room.

Reason: Miloš's explicit Phase 7.7B specification.

Impacts: Schema 25 explicitly distinguishes inherited purchase/sales evidence from current terms, without rewriting old receipts or money. The active catalog projects into the existing Permian graph; candidate-state commits remain authoritative. See [implementation, validation and independent review](phase7/7.7b-progressive-purchasing-economy-mvp.md).

Decision: Enforce the same Dimetrodon → Trilobite → Eryops purchase order immediately for fresh and loaded games. This development-stage project intentionally starts milestones at 0% progress; obsolete historical saves need not remain playable. Do not add grandfathered purchase-order exceptions, alternative purchase paths, refunds or free money. Keep historical parsers/migrations and stored data; resetting requires an explicit user action and confirmation.

Reason: Miloš explicitly chose option 2 on 2026-11-12 after reviewing the historical bootstrap deadlock.

Impacts: A loaded save without the Dimetrodon stand or admission income, whose bank balance, pending cash and Dimetrodon deposit cannot fund that stand, receives a conservative recovery notice. It explains the new sequence and offers keeping the saved game or confirming a new beginning. This is a possible-dead-end warning, not a proof that remaining soil cannot fund recovery. Structurally invalid saves retain the existing separate recovery flow. Tests and disposable browser contexts use synthetic saves only; real player storage is untouched.

Supersedes: New-game simultaneous stand availability, Eryops stand price 12, site price 24 and count-based admission pricing. Historical receipts and sales retain their original values and earlier readers remain frozen by default.

### 2026-11-12 — Phase 7.7C independent waiting and admission capacity

Decision: Derive visitor capacity from owned rooms: one room allows 6 waiting / 6 admitted, two allow 10/12, three allow 14/18. Waiting visitors do not occupy admission places; paid visitors retain a place throughout movement, viewing and exit. Payment requires a free place and reserves it atomically with the existing sale. Full occupancy does not block arrivals while waiting space remains. Preserve arrival intervals, ticket prices, manual collection and existing reload/travel semantics.

Reason: Miloš's explicit Phase 7.7C request.

Impacts: Live schema 25 derives 6/6 from validated initial room ownership, with independent visitor-count validation and no added saved fields. Historical readers retain their old limits. Later tiers are tested through explicit synthetic validated ownership projections; future receipts and room purchases remain unavailable. Fold six queue positions within the cashier area without changing room geometry, stand positions or decorations. See [implementation and validation](phase7/7.7c-visitor-capacity-and-admission.md).

Supersedes: Live schema-25 three-person waiting limit and six-person combined visitor cap. Historical contracts and research baselines remain unchanged.

### 2026-11-13 — Phase 7.7D Walchia completes the first Permian room

Decision: Activate Walchia as the fourth Room 1 exhibit, sharing the existing Eryops site. Use one plant-impression slab, the approved small stand at (−11, 4.5), an explicit 10-coin purchase after valid Eryops display, and +2 admission only after valid placement. All four displays yield 12-coin admission and derived Room 1 completion. No Room 2 purchase, free room, completion bonus or fifth stand is activated.

Reason: Miloš's explicit Phase 7.7D request.

Impacts: Schema 26 adds the new fossil/stand contract while preserving historical readers and accounting. Migration reopens a completed Site 2 for its new material without resetting soil/rewards or granting Walchia. The original procedural plant impression is a playtest placeholder; facts are source-checked. The skippable celebration waits until the information card closes and never replays on restore. Visitor limits remain 6 waiting / 6 admitted. See [implementation and validation](phase7/7.7d-walchia-room1-completion.md).

Supersedes: Walchia's planned-only status and three-exhibit active Room 1 roster. Historical receipt and ticket values remain unchanged.

### 2026-11-16 — Focused Phase 7.7 cash and Walchia hotfix

Decision: Cashier revenue is collected automatically when the player reaches or crosses its pickup radius. Remove manual cash collection. Use banknotes and a growing visual wallet stack for pickup feedback while retaining the exact balance and existing pending-cash accounting. Center and enlarge whole-fossil placement targets; show Walchia's fossil alongside a locally bundled, explicitly labeled living-plant reconstruction.

Reason: Miloš's explicit two-bug Phase 7.7 hotfix request.

Impacts: Proximity detection calls the existing atomic pending-to-balance command. No currency values, receipts, rewards, save fields/version, fossil entitlement, placement validation or room-completion rules change. Original project SVG uses source-checked general Walchia-type morphology; colors/crown are labeled interpretive. See [hotfix validation and review](phase7/7.7-hotfix-cash-walchia.md).

Boundary: No Phase 7.8, map/travel work, new content progression, dependency, user-save reset or Git commit.

Supersedes: Manual cash collection retained by the earlier 7.7B/C notes; Walchia's missing living-plant comparison in 7.7D. The existing procedural fossil remains stylized.

### 2026-11-19 — Phase 7.8.1A inactive terrain foundation

Decision: Add a pure, explicit per-column terrain model bound to an immutable, revisioned site contract. Excavation damages only the globally active layer, removes at most one block per action and discards excess damage. Preserve uneven historical depths. Provide geometry/depth queries without changing movement or the camera.

Reason: Miloš's explicit Phase 7.8.1A specification, after committing the schema-26 baseline as `abb88d683a178fc397055c70627c869c1c0eedc2`.

Impacts: The initial material schedule for later activation is soft soil 1.00 (layers 1–2), hard soil 1.30 (3–4), rocky soil 1.70 (5–6), solid rock 2.20 (7–8), multiplied by explicitly supplied base durability. Deeper layers require explicit configuration; there is no eight-layer limit or repeated schedule. Digging power is independent of swing timing. Existing two-hit behavior is represented by test-only legacy contracts.

Boundary: The module remains inactive. Schema 26, the writer, `JourneyState.dig`, current sites, fossils, rewards, player/helpers, upgrades, completion and camera remain unchanged. Persistence and gameplay integration require a subsequent authorized task. See [terrain foundation](phase7/7.8.1a-terrain-foundation.md).

Supersedes: Earlier candidate material coefficients only for this future terrain contract; historical research and existing gameplay remain intact. Base durability and material choices beyond layer eight remain unspecified.

### 2026-11-19 — Phase 7.8.1B inactive schema-27 foundation

Decision: Add native schema-27 validation and a pure schema-26 conversion using the explicit terrain foundation. Keep the live application and storage on schema 26. Bind terrain/content revisions and soil reward identities to frozen historical Site 1/2 geometry, preserving economy, finds, custody, helper work, upgrades and progression without new entitlements.

Reason: Miloš's explicit Phase 7.8.1B request, preserving the uncommitted Phase 7.8.1A foundation.

Impacts: Schema version selects a serialized format, not a gameplay catalog. Schema 27 explicitly references the frozen Room 1 gameplay contract (revision 1), including all four exhibits and existing progression. Historical readers and live selectors remain unchanged; the selector audit records the required Phase 7.8.1C adapters before activation.

Boundary: No loader activation, browser writes, gameplay changes or future depth/material activation. Numerical or helper conversions that cannot preserve the required invariants must return an explicit diagnostic rather than round away soil or discard private work. See [schema-27 foundation](phase7/7.8.1b-schema27-foundation.md).

### 2026-11-19 — Phase 7.8.1C.0 inactive migration recovery safeguards

Decision: Preserve the exact raw schema-26 snapshot before migration or historical normalization. Offer explicit stale-task recovery only when a single first player half-hit within the same layer is consistent with fully validated predecessor and current states. Retire only that task after a decision bound to the raw snapshot, slot and task identity; never credit private work or alter settled excavation/rewards.

Reason: Miloš's explicit Phase 7.8.1C.0 request following the migration readiness review.

Impacts: Add structured preparation/recovery outcomes and read-only storage capture/replacement proposals with separate production/QA original archives. Existing archives cannot be overwritten and changed source data invalidates approval. Epsilon conflicts, broader task history, corrupt records and unrelated normalization remain blocked. See [migration safety and recovery](phase7/7.8.1c0-migration-safety.md).

Boundary: Schema 27 remains inactive. No browser writes, live loader/routing changes or persistent executor are added. UI, locked archive-first replacement and the remaining gameplay adapters require subsequent activation work. Preserve all existing 1A/1B changes.

### 2026-11-20 — Phase 7.8.1C.1 inactive gameplay/content adapters

Decision: Resolve schema-27 Room 1 gameplay through its explicit existing contract reference and a frozen snapshot of current schema-26 content. Provide read-only queries for sites, fossils, inventory/storage, purchases/access, visitors, helpers/upgrades, progression and layout selection. Reject unknown identifiers/revisions and future save schemas without historical fallback.

Reason: Miloš's explicit Phase 7.8.1C.1 request, preserving all earlier terrain/migration/recovery foundation work.

Impacts: Four exhibits remain Dimetrodon, Trilobite, Eryops and Walchia, at their current sites with unchanged footprints, burial, stands, prices and rules. Tests compare adapters to current schema-26 behavior and historical fixtures. See [implementation and classified selector audit](phase7/7.8.1c1-gameplay-contract-adapters.md).

Boundary: No schema-27 activation, live loader/factory changes, gameplay mutations, player-save writes, camera/audio work or Phase 7.8.4 content. Historical readers remain immutable. Authoritative commands, recovery persistence and application/presentation integration remain future activation work.

### 2026-11-20 — Phase 7.8.1C.2A inactive player excavation adapter

Decision: Add schema-27 automatic player swings with fixed site/column/layer/expected-progress targeting. Revalidate the original target at contact through `applyTerrainDamage`; reject stale strikes without redirecting. Preserve current stationary-input gating, swing cadence/upgrades, reach and compatibility footing, with fixed one-power damage and no spill.

Reason: Miloš's explicit Phase 7.8.1C.2A request.

Impacts: Return terrain-only proposals and exact removal identities for later transactions. Bind transient targets to caller-managed session identity across reset/restore. Keep support-height queries independent of the global digging layer. See [implementation and verification](phase7/7.8.1c2a-player-excavation.md).

Boundary: Schema 27 stays inactive. No live digging/movement, persistence, reward, fossil, helper, cleanup, depth, camera or audio changes. Completed terrain proposals require future atomic economy/custody integration before save publication; no C.2B work is performed.

### 2026-11-20 — Phase 7.8.1C.2B inactive geometry and movement foundation

Decision: Share resolved terrain geometry between inactive player digging, character support and future presentation. Keep physical completed-layer elevation distinct from the existing two-hit cosmetic dent. Derive floors and depth from explicit terrain contracts, including depths beyond eight, while preserving current Room 1 navigation and settling rules.

Reason: Miloš's explicit Phase 7.8.1C.2B request following checkpoint `754b6a0c00e4f96d7e248defcaabc48c10d6307d`.

Impacts: Pure snapshot queries expose layer/column elevations, neighbor height differences, overlapping-foot support, rim/ladder support and future camera inputs. Movement reuses existing horizontal navigation; global excavation-layer eligibility never gates walking on exposed lower surfaces. See [implementation and verification](phase7/7.8.1c2b-terrain-geometry-movement.md).

Boundary: Schema 26 remains live. No loader/writer activation, live movement or Babylon scene changes, camera/audio work, site depth/material changes, fossil/economy/helper changes or new controls. Deep fixtures prove geometry capability only; no new live content is approved or activated.

### 2026-11-20 — Phase 7.8.1C.3A inactive terrain/economy transactions

Decision: Prepare one complete schema-27 candidate from an exact captured player contact, combining authoritative terrain damage with the existing frozen soil manifest's eligible reward claim and wallet change. Validate the whole candidate and publish effects only after the existing committer persists it; retries reuse the pending candidate.

Reason: Miloš's explicit Phase 7.8.1C.3A request.

Impacts: Pure transaction effects identify block/layer, before/after state, historical reward identity/outcome/accounting and newly exposed finds. Partial damage pays nothing; stale/replayed contacts cannot pay again. A hit that invalidates private helper work returns a C.3C dependency diagnostic without a candidate or helper mutation. See [implementation and verification](phase7/7.8.1c3a-terrain-transactions.md).

Boundary: Schema 26 stays live. No manifest regeneration, new balancing/depth contracts, fossil/custody/helper commands, cleanup changes, live committer replacement, storage writes, application routing, camera or audio work. C.3B/C.3C and remaining workflow integration are required before activation.

### 2026-11-21 — Phase 7.8.1C.3B inactive fossil exposure, cleaning and custody

Decision: Resolve visibility, full exposure, cleaning readiness, collection eligibility and custody from explicit terrain plus frozen Room 1 content. Prepare brushing, collection and explicit historical delivery-settlement candidates; derive fossil effects from the same complete terrain/economy candidate and publish only after persistence succeeds.

Reason: Miloš's explicit Phase 7.8.1C.3B request.

Impacts: Preserve current multi-column/multi-depth burial, cleaning masks and threshold, stable fossil/part identities, source-site provenance, stored/delivered ownership and four-exhibit completion. Queries/loading do not emit rediscovery events. See [implementation and verification](phase7/7.8.1c3b-terrain-fossils.md).

Boundary: Schema 26 remains live. No artwork, footprints, live cleaning, helper digging, progression, rewards, camera, audio or browser-storage changes. Helper claims/contention and application routing remain C.3C/C.3D dependencies. The separately approved future configuration (Dimetrodon-only Site 1 with two soft-soil layers; Eryops/Trilobite/Walchia Site 2 provisionally four layers) is not implemented or substituted for the historical contract.

### 2026-11-21 — Phase 7.8.1C.3C inactive helper excavation and contention

Decision: Use the shared native terrain authority and settlement candidate for helper completion. Give validated player strikes priority by atomically retiring only helper tasks made stale by the affected column or global layer change. Discard incomplete private work without terrain credit or refund, preserving ownership, assignment and unrelated work.

Reason: Miloš's explicit Phase 7.8.1C.3C request, superseding the temporary player/helper conflict block in C.3A.

Impacts: Pure helper commands and proposed simulation runtime preserve cadence/upgrades, exact task identities, delivery pickup/walking timing and original-site custody. Completion, rewards, fossil effects and delivery claims publish together only after persistence succeeds. Historical stale-task migration still requires explicit recovery approval. See [implementation and verification](phase7/7.8.1c3c-terrain-helpers.md).

Boundary: Schema 26 remains live; schema 27 stays inactive. The frozen one-helper ownership contract is unchanged. No browser-storage writes, live helper changes, new balancing, cleanup, site-depth/content changes, camera or audio. Application serialization, travel composition, recovery UI and activation remain future work; C.3D is not started.

### 2026-11-22 — Phase 7.8.1C.3D inactive layer-ordered cleanup and closure

Decision: Automatic schema-27 cleanup selects and removes one block from the site's global active layer per transaction, with no whole-column shortcut or player reach gate. Preserve frozen recovery requirements, exact manifest rewards and recovery → cleanup → ladder exit → camp closure order.

Reason: Miloš's explicit C.3D request and approved site-wide active-layer cleanup rule.

Impacts: Add pure lifecycle commands and transient pacing/exit proposals. Preserve the 0.32-second interval per new block-layer removal unit; longer multilevel cleanup is possible. Final fossil collection retires only helper work made ineligible by the newly recovered site in the same validated candidate, without terrain credit/refund. See [implementation and verification](phase7/7.8.1c3d-terrain-site-completion.md).

Boundary: Schema 26, historical readers/cleanup and the live application stay unchanged. No browser writes or activation. Room/location/closure candidates require future persistence-gated routing and scene integration. Any later timing retuning or new animation contract needs a separate decision.

### 2026-11-23 — Phase 7.8.1C.4B.1 inactive native museum commands

Decision: Implement pure schema-27 stand purchases, one-coin contributions, explicit fossil placement, existing helper ownership and boots/shovel/helper-tools purchases using the frozen Room 1 gameplay contract. Preserve all current prices, prerequisites, receipts and progression; return complete validated candidates and proposed effects for later durable publication.

Reason: Miloš's explicit C.4B.1 request and clarification that this prompt is authoritative because the approved C.4A plan was not saved as a repository document.

Impacts: Transient session/expected-state guards reject stale or replayed commands, and existing committer tests prove identical-candidate retry with no early success publication. Historical readers, native validation and live mutation paths remain unchanged. See [implementation and verification](phase7/7.8.1c4b1-native-museum.md).

Boundary: Schema 26 remains live and schema 27 inactive. No browser writes, loader/factory/routing changes, visitor/cash or travel commands, new upgrades/helpers, balance, site, fossil, camera or audio changes. Later approved sequence is C.4B.2 visitor/cash, C.4B.3 travel/restoration, C.4B.4 coordination/runtime, C.4C presentation/UI, C.4D archive-first migration/recovery, and C.4E isolated QA plus explicit production activation; none is implemented here.

### 2026-11-23 — Phase 7.8.1C.4B.2 inactive native visitor accounting

Decision: Add native schema-27 arrival, admission, departure, paid-session restoration and cashier collection candidates, plus a pure visitor simulation with explicit transient runtime. Preserve frozen Room 1 fares, separate waiting/admitted limits, timings, navigation, historical ledger buckets and cash-at-counter semantics.

Reason: Miloš's explicit C.4B.2 request, with the detailed prompt authoritative when the earlier C.4A plan is unavailable.

Impacts: Reuse pure ticket-ledger arithmetic and the unchanged native validator. Session/expected-state guards reject stale financial events; the simulation pauses behind pending persistence, and proposed payment/departure runtime publishes only after a successful identical-candidate commit. Explicit restoration retains unpaid identities and accounting while retiring paid tours. See [implementation and verification](phase7/7.8.1c4b2-native-visitors.md).

Boundary: C.4B.1 is preserved. Schema 26 remains live; schema 27 remains inactive. No browser writes, historical reader or live route changes, new ticket tiers, travel commands, terrain/fossil/helper changes, camera or audio work. Complete travel/restoration composition remains C.4B.3; command coordination and runtime integration remain C.4B.4. Neither is started here.

### 2026-11-23 — Phase 7.8.1C.4B.3 inactive native travel and restoration

Decision: Add pure schema-27 site purchase, world travel, atomic first-visit terrain/manifest materialization and restoration candidates under the frozen Room 1 contracts. Compose helper departure and original-site custody settlement with the durable location transition.

Reason: Miloš's explicit C.4B.3 request; preserve exact current progression and save safety while completing only this milestone.

Impacts: Add native travel APIs and focused parity, restoration, replay and failed-save tests. A caller-owned session and monotonic command sequence prevent stale travel, including round trips to identical state. Recovery dependencies remain explicit. See [implementation and verification](phase7/7.8.1c4b3-native-travel.md).

Boundary: Preserve C.4B.1/C.4B.2, schema-26 live routes, prices, depths, materials and fossil assignments. Schema 27 remains inactive. No browser writes, C.4B.4 coordinator, presentation integration, migration activation, commit or push.

### 2026-11-23 — Phase 7.8.1C.4B.4 inactive native coordinator and runtime

Decision: Add one schema-27-native command coordinator that retains the exact pending candidate, effects and runtime until confirmed persistence. Dispatch existing native preparers; schedule completion before player contact before helper work. Keep production startup and schema 26 unchanged.

Reason: Miloš's explicit C.4B.4 request for the final inactive application-orchestration foundation before presentation and isolated QA integration.

Impacts: Add typed dispatch, immutable runtime/query ownership, session/generation/sequence guards, persisted restoration, retry and lifecycle cancellation. Separate player contact intent while preserving its existing API. See [implementation and verification](phase7/7.8.1c4b4-native-coordinator.md).

Boundary: No activation, browser writes, migration/reset executor, recovery UI, production lock lifecycle or scene integration. Writer ownership must protect the actual storage boundary; callback guards cannot undo an issued write. C.4C, C.4D and C.4E remain separate tasks. Preserve all C.4B.1–C.4B.3 work; no commit or push.

### 2026-11-24 — Phase 7.8.1C.4C.1 inactive native presentation views

Decision: Derive immutable scene/UI views directly from validated schema-27 saves and frozen Room 1 contracts. Capture the missing presentation metadata separately; preserve the existing hall, four specimens, two historical site depths, prices, collisions and fossil profiles. Keep published save views, transient poses and committed one-shot effects separate.

Reason: Miloš's explicit C.4C.1 request following the complete-museum content audit.

Impacts: Add `terrain-view-contract.ts`, `terrain-views.ts` and `terrain-presentation.ts` under `src/presentation/`, with focused tests in `tests/terrain-views.test.ts`. Reuse authoritative native geometry/exposure queries and cache only validated deeply immutable published identities within a session. Layout/representation/site collections support later versioned content structurally; unsupported contracts remain rejected. Destination availability includes C.4B.3's predecessor-closure check. View rebuilds emit no effects; the committed-event cursor deduplicates coordinator notifications and starts at the current published revision on reload.

Boundary: Schema 26 remains live and schema 27 inactive. No historical state projection, application routing, Babylon/DOM integration, browser writes, migration/recovery executor, new content, camera/audio changes or activation. Future integration must feed only coordinator snapshots and confirmed notifications, honor the interaction gate and keep command validation authoritative.

### 2026-11-24 — Phase 7.8.1C.4C.2A inactive native Babylon scene adapter

Decision: Render published C.4C.1 scene views and explicitly stamped transient runtime using existing Room 1 procedural art. Keep terrain block-layer meshes stable across updates, render removal only from published terrain, and use native player Y directly. Keep the existing fixed camera.

Reason: Miloš's explicit C.4C.2A request for a directly integrable inactive scene adapter, without starting UI integration or the QA application.

Impacts: Add `terrain-scene.ts`, `terrain-scene-excavation.ts` and a shared static `museum-shell.ts`. Expose visual-only inputs alongside unchanged schema-26 wrapper signatures for digging, helpers, camp entrances, storage and exhibit displays. Scene ownership is explicit: an engine-bound adapter disposes its own scenes only; the canvas convenience also owns its engine. Apply published snapshots before consuming their confirmed notification through the C.4C.1 cursor; initial/reloaded scenes never replay celebrations. UI integration must wire resizing, frame scheduling, projected anchors, input/command dispatch and confirmed notifications.

Boundary: Preserve pending C.4C.1 work. Schema 26 remains live, schema 27 inactive; no production startup/save routing, browser storage writes, new content, changed depths/assignments/economics/timing, camera tracking, audio, migration/recovery UI or C.4C.2B. Verification uses NullEngine plus a storage-blocked isolated Edge scene harness, never Luka's profile.

### 2026-11-24 — Phase 7.8.1C.4C.2B isolated native gameplay QA slice

Decision: Compose the native coordinator, presentation reader and scene adapter behind a separate development-only `qa-terrain.html` entry. Use synthetic validated schema-27 fixtures and a private in-memory commit port; keep production schema 26 live.

Reason: Miloš requested a usable excavation vertical slice with real commands, keyboard movement, automatic digging, cleaning/collection, helper simulation and controlled persistence failures before production activation.

Impacts: Run `npm run dev -- --host 127.0.0.1 --port 5189` and open `http://127.0.0.1:5189/qa-terrain.html`. WASD/arrows control movement; standing near soil digs automatically. The panel selects fixtures, pauses, travels between camp/pit and controls failed/delayed writes. Retry flushes the retained candidate. In-page reload reads only the memory slot; refreshing the browser starts a new synthetic game. Session replacement cancels pending work. Confirmed notifications are drained after publication, then the scene's existing committed-effect cursor consumes them. Cleaning supports pointer strokes and arrows/space.

Boundary: No production entry, loader, save keys, locks, migration, persistent QA storage, new content, camera tracking, audio or balance changes. Museum purchases, assembly/placement, visitors and full navigation UI remain unconnected and explicitly disabled in this slice. Real storage durability, archive-first replacement and lock correctness remain C.4D work. Native lifecycle cleanup/exit and helper priority remain owned by the existing coordinator runtime. Browser verification uses an ephemeral Edge context with storage and locks denied. The repeatable smoke script is `tests/browser/terrain-qa-smoke.mjs`; supply an installed Playwright module through `PLAYWRIGHT_MODULE` if it is outside this repository.

### 2026-11-25 — C.4C.3 reuse of the existing UI in isolated native QA

Decision: Reuse `createHud`, `createJourneyUi` (dialog, cleaning, inventory and story), `createAssemblyUi` and its Babylon preview, `createMapUi`, `createPurchaseUi`, `createHelperUi`, `createUpgradeUi`, `createStorageUi`, `createVisitorUi`, `createEconomyUi` and `createRoomCompletionUi`, with the existing `style.css`. Preserve their schema-26 methods and callbacks. Add narrow presentation-input methods where historical save queries currently sit inside a component; native adapters supply those inputs from confirmed terrain views, never a fabricated JourneyState or historical save.

Reason: Miloš requested a complete current Room 1 QA flow using the established interface, without production activation or redesign.

Impacts: The QA composition owns panel selection and transient input only. All purchases, placement, travel, cleaning, collection and accounting use the existing native coordinator. Stand proximity payments retain the existing cadence and submit native contributions. Visitor/helper simulation stays in the native runtime. Published state drives every success indicator. Reuse the existing in-memory writer, failure/retry/reset controls and helper visibility diagnostics; clearly label browser refresh as destructive to this synthetic session.

Boundary: Schema 26 stays live. No production entry, storage, locks, migrations, content, pricing, camera or audio changes. Automated helper visibility checks do not resolve the outstanding user-reported P1 without manual confirmation. Durable QA storage and museum expansion remain later work.

Verification (2026-11-26): 1,153/1,153 tests, production build and diff checks passed. Chrome checked the shared UI at 1440×1000 and 980×700; Edge excavation regression and 11 synthetic schema-26 DOM compatibility checks passed. Browser completion used exposed-fossil checkpoints; a separate fresh-game coordinator test completed both sites and all four displays. Actual UI helper purchase/assignment, visible movement/work, cashier admission/cash pickup, partial payments and delayed/failed-write retry were checked with storage/locks denied. Raised the QA storage label and separated its helper callout after the screen-occlusion check found overlap. Manual confirmation of the earlier helper report and delivery presentation remains outstanding.

Supersedes: C.4C.2B's disabled museum UI boundary in the isolated QA entry only. QA now defaults to a fresh museum; the previous excavation fixtures and diagnostics remain selectable. Browser refresh still discards the in-memory session. Production output is not byte-identical after the shared UI seams: 65/75 files match the pre-task build; a fresh HEAD archive build also differs in `icons.svg` line endings, leaving 64/75 byte-identical files. No native QA entry or runtime is bundled into production.

### 2026-11-26 — C.4C.3 QA-FIX-1 reach, upgrade access and camp collision

Decision: Fix demonstrated native digging reach and invisible camp collision defects. Miloš explicitly approved removing the no-useful-soil restriction from schema-27 upgrade purchases after the historical restriction was identified. Keep the museum/prerequisite/affordability/ownership checks, prices, receipts and one-level upgrades. Schema 26 retains its existing rule.

Reason: Manual Room 1 QA confirmed the main gameplay flow and reported rim digging, upgrade access after site closure, and an outdoor obstruction. The isolated Chrome reproduction confirmed diagonal rim contacts and collisions against undrawn plots in both camps.

Impacts: Native player contact combines the existing horizontal/vertical reach limits and checks both authoritative support and actual runtime feet height. Native camp movement, closure and presentation queries use only the displayed plot's existing collision rectangle. QA gains second-layer and closed-site checkpoints plus read-only spatial diagnostics. See [QA-FIX-1 evidence, files and verification](phase7/7.8.1c4c3-qa-fix1.md).

Supersedes: The historical exhaustion gate for native schema-27 upgrade purchasing only. No production activation, production storage routing, migration execution, helper-policy change, camera/audio change or further phase work. The reproduced invisible-plot defect is fixed; a different obstruction still needs Miloš's coordinates and movement sequence.

### 2026-11-26 — C.4C.3 QA-FIX-1B manual regression follow-up

Decision: Preserve the user's collision PASS and approved schema-27 upgrade access. Reject lower-layer player contacts from authoritative upper-rim support, including the close ladder lip missed by the previous distance-only fix. Keep legitimate first-layer and inside-pit downward excavation and global layer ordering.

Reason: Manual retesting overruled the earlier automated completion claim. Real keyboard gameplay on canonical port 5189 reproduced actual lower-layer damage from the lip. The historical upgrade screenshot mismatch could not be reproduced in the current served native flow; Miloš subsequently confirmed “QA-FIX-1B is shown; purchases work”.

Impacts: Add strict-port QA startup, revision/contact/purchase diagnostics, a completed-room checkpoint with boots owned, and Chrome/Edge keyboard and actual-button regressions including earned ticket income and exact failed-save retry. Native/UI eligibility agrees; prices and ownership limits remain unchanged. See [follow-up evidence and files](phase7/7.8.1c4c3-qa-fix1b.md).

Boundary: Upgrade manual acceptance is PASS; deep digging awaits a new user retest despite passing browser regressions. QA-FIX-1 is not marked complete. Schema 26 remains live, schema 27 isolated, and all 75 production files match the pre-follow-up build. Preserve pending C.4C and collision work; no QA-FIX-2, commit or push.

Add new entries below in this format:

```text
### YYYY-MM-DD — Short decision title
Decision: What was explicitly chosen.
Reason: Why it was chosen.
Impacts: Systems, docs, or tests affected.
Supersedes: Earlier decision, if any.
```
