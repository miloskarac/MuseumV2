# Repository baseline — first museum MVP

Recorded 2026-11-26 for the [MVP specification](first-museum-mvp.md). This is a read-only inventory of the pre-existing working tree, not a backup, commit or claim of release readiness.

- Repository: `F:\Milos\Repos\Museum v2`.
- Branch: `main`.
- HEAD: `8ebe848bacd2be7ab165f7cfe180cdf47d4ee59f`.
- Locally recorded upstream: `origin/main`; ahead by three commits. No remote fetch performed.
- Pending: **26 tracked modifications + 31 untracked files = 57 files**; index empty.
- Existing commits above upstream: `754b6a0` terrain/migration foundations; `bdcbbd9` excavation gameplay integration; `8ebe848` application command coordination.
- QA-FIX-1 and QA-FIX-1B remain pending and preserved. Latest manual status: collision PASS; upgrades PASS; deep digging retest pending. No work is marked accepted merely by this inventory.

## Pending file fingerprints

SHA-256 values describe raw file bytes, including line endings. Paths are relative to the repository. Untracked directories are expanded to individual files. Ignored local QA evidence is outside Git's pending-file inventory and was not modified.

| Path | SHA-256 |
| --- | --- |
| `docs/decisions.md` | `01bf7c81055e18b78941770f8bedfbd033d4da94575481e3bf8eb1be5c79f3ac` |
| `docs/phase7/7.8.1c4c3-qa-fix1.md` | `f37d5acddea7c709dfcc086bbc1e62bc790a6c772b8a4ad6a004384140592ff2` |
| `docs/phase7/7.8.1c4c3-qa-fix1b.md` | `68b50f7eba0047817220a1e15056a83057db3eb837807d9cf0f8767691aea4c5` |
| `package.json` | `d68ca0762198abfbce8eabebf4222d0b33f1f6d59d071e2a18be5e25955f3c87` |
| `qa-terrain.html` | `6dbbf470aeded356a9d3614582d0c4ec60cc2890566b56df9f2b49b3a7b32c69` |
| `src/app/terrain-runtime.ts` | `a75da499bb1b0cc9108941795be57ec74a144c9548b9b37179ec82120de431da` |
| `src/game/terrain-geometry.ts` | `a8e6c7bb50b466a7e7abc74bf0042c3756f71a94af6ffa81248d0e490a71c546` |
| `src/game/terrain-player-digging.ts` | `ba33a78daee7843f38265e22c70fd004f3c8cc1f26c5712829b14d68c0f31008` |
| `src/game/terrain-room1-adapter.ts` | `02899ec0d9151169d0a3aee248d1c1ea8e7976a0d92ec62488eac97b52889c52` |
| `src/game/terrain-site-completion.ts` | `1b7760214f38023523ffc341dca7e8f67b264ad38f89340bd23a311929167ce0` |
| `src/presentation/assembled-exhibit.ts` | `75f20bca3f9783f24c9e257e135606933c785acb9ed0f1b8bd1c772436e51759` |
| `src/presentation/assembly-preview.ts` | `23e9b97a0459a1551a4ddb9415ceb56fc954cda37e9279fe71f6ef7dd68ca037` |
| `src/presentation/dig-animation.ts` | `a6e7a45c29dc062dc4a585fff960c22290e02170c7654163c5e97cbb27c091e9` |
| `src/presentation/helper.ts` | `e26a2612e5e05e1dc48f57bcb13153755fcf429dccb1b9267fe6c79dc340f9e1` |
| `src/presentation/museum-shell.ts` | `ca0b77feef5c011b697843dac622d363681c24c23ff031f198191371f7dd2dd1` |
| `src/presentation/outdoors.ts` | `e537e7b1c57afa279fe1c957dfaba5180e41bdd8a6ae4214a394cb3150440903` |
| `src/presentation/slab-exhibit.ts` | `819363121ccb2555197c39a1a7053853f7bd51596a39079f3cdd656218361e5c` |
| `src/presentation/storage.ts` | `12843d02654a1fe4540febe9325a160a0a41669aeeb1cb17295f0664cb6cbdf8` |
| `src/presentation/terrain-presentation.ts` | `20a97bf319549775706a8517c52315fcfd68b3bc50985fe08c0467145f7a5419` |
| `src/presentation/terrain-scene.ts` | `bb721fd41e7d7573c83bee0371630cb9cc48e08741e7b44a7e3326c8b06685af` |
| `src/presentation/terrain-scene-excavation.ts` | `3acc5fbedbf64408ac0b9284735d1351f9c4e8fec04e66579fb540e039fb4d60` |
| `src/presentation/terrain-view-contract.ts` | `d2273e38407456a550bed05508c64b46ad84c41c3bea9148e0e5a2a5ab569516` |
| `src/presentation/terrain-views.ts` | `1225d69afaee51f9255f002fca6177c65c26dc3f89c97aedb3b704f1469e77c0` |
| `src/presentation/world.ts` | `9dbc25dbface3c1bebde71873a0178753e25e5df705575f9a573eca64d71dccb` |
| `src/qa/terrain-app.css` | `8eb45c52987791ef597d316729f374095890bffd258ae3d502d548b693d214fa` |
| `src/qa/terrain-app.ts` | `b09c358f5de84dd45bad0e3921b4d6053544c4f4d8d2b0af9cef65d389ac3e08` |
| `src/qa/terrain-controller.ts` | `5299d5186b09850ed5e9f3178781b6524af3b7e9164a197e94fffc5b876ae108` |
| `src/qa/terrain-entry.ts` | `3183a6908423c33e393ee606eb414bc1599dc2d5dfbe171ae9f543cc316edd60` |
| `src/qa/terrain-fixtures.ts` | `09a9c49afc76fbb33b3fa5575e6f44276e03a7b89c995acd43a3a2a5c9ac3255` |
| `src/qa/terrain-helper-visibility.ts` | `515cc65510c169458670bf936eda2a9a099917e6a3b03228311b787bee191a42` |
| `src/qa/terrain-memory.ts` | `2908fdf338c53c24b728dca9dec7e1e1b40ee38e805407e0cd208ea85944e6f1` |
| `src/qa/terrain-spatial-diagnostics.ts` | `6406b05babd5140155f7cb94432cd0755e53bd5ba8af21d3703837f02eb4576e` |
| `src/qa/terrain-ui.ts` | `f1f2aa7cde4786a6cfbbd17a28473888d8edf9e37c2ce2ba38a156698150fa10` |
| `src/ui/assembly.ts` | `bf33ff585281f6c2ad77c035cc68e9d0c6f26f85a89c054ab26ae05c0527ca5c` |
| `src/ui/helpers.ts` | `216a15d3b86a512744413d87f1f9fc00aa85d708737c2e5deeb96a6f77fc3298` |
| `src/ui/journey.ts` | `238a85b83211340fb6c040bb1b111167466f76164de0ddf5d7ab7d24d7e305d5` |
| `src/ui/purchases.ts` | `309d46f7b463b473c3519316c1e4482cc7d5997802f819c949e27238c2dd20cc` |
| `src/ui/storage.ts` | `3c994081bd3622d2472e8f0ce3f42fae21f2d3cf5e18d65a690a4766d119535b` |
| `src/ui/upgrades.ts` | `9de2ff7591fad1452a0a34760eaaaea4688c3bc4b60e86a108bf2f683b362d2f` |
| `src/ui/visitors.ts` | `07163f5aa18a423a5cc0748fd1a3b75ef99699a67e979f43846633f91e2e7e1f` |
| `src/ui/world-map.ts` | `1531486581ea44788c738d9e932ef62df9f83c59670882d39f660803ae36209a` |
| `tests/browser/terrain-helper-visibility.mjs` | `5a3610da793c6c5f4d3e2e8735b04b1b792c2b9b08d12a8dc0f35baf203ca48f` |
| `tests/browser/terrain-qa-fix1.mjs` | `4d06bd254ab9da122ef471069403d512e34a917931b26436680cb168a3c59e88` |
| `tests/browser/terrain-qa-fix1b.mjs` | `82bdf359a332131d1a0053dc15627e4c944810131698785ed5f99cfe5d7ec3ff` |
| `tests/browser/terrain-qa-smoke.mjs` | `b9e054e02554e1ba249280e83ed7cf18101bab04e15bd5db8228c2b11f4b297f` |
| `tests/browser/terrain-ui-compatibility.mjs` | `b2044fa3fc0e246c55b2334dccbe838c7cb0a1f39e3712fa120770d5d85f8a59` |
| `tests/browser/terrain-ui-smoke.mjs` | `3544b48998ec404785b69833cc5c03773d06734b9d2576c9884d298144c6354b` |
| `tests/helpers/babylon-resolution.ts` | `33d479af8271f2b61d6099fa956053ac131f6e2dd0e919ee298d9720bbfdaa23` |
| `tests/terrain-museum.test.ts` | `1084901ecc5610639ed3cd9146b77a905a5d831a115556e6af31e2ce445d0f0b` |
| `tests/terrain-player-digging.test.ts` | `2d6d9a83b6ad9e095a088cb179e935dbc0dd6d86ea5500d8b23be63432e595f6` |
| `tests/terrain-qa.test.ts` | `7691e995350b6191d08bd2eab678c6ec8b888c477601f833245f601e333eb4d2` |
| `tests/terrain-qa-fix1.test.ts` | `cb4cbddae430037a26825720d1108431a3014c7e4b633b0c48429b04b0f545cd` |
| `tests/terrain-qa-fix1b.test.ts` | `a4e140b5184114d8fc5fa156af0a1756cce389749d6219bfe21cfbbfe9623737` |
| `tests/terrain-room1-adapter.test.ts` | `3512dc4835c88164665ecc4e2f9cce9d1186b0186bdad51ad90409799ecfcbe8` |
| `tests/terrain-scene.test.ts` | `7fe043be6a0124881df37593b94dc7eb85388ee68bdd3b0e91641f1d3f3dc219` |
| `tests/terrain-ui.test.ts` | `9cf39d3968f6acbdf6a41c629c7fa7d60c5771254a72501bb05f533a742589fe` |
| `tests/terrain-views.test.ts` | `4f0b8566517cdb011c9e4fcd465809ed37d8e8b1cbf3316b688b1677e83bc750` |

## Planning-task verification

The only additions from this task are `docs/mvp/first-museum-mvp.md` and this file. All 57 pre-existing pending file fingerprints, branch, HEAD and empty index were rechecked after writing the documents. Local Markdown links and document whitespace were checked. No gameplay, package, existing decision log or test file was changed.

No reset, stash, clean, branch change, stage, commit, push, browser-storage access, migration, production activation or production-save alteration was performed. Application tests/build and manual browser QA were not rerun because the task changes documentation only. The reported 1,166-test/build/browser passes belong to the prior [QA-FIX-1B report](../phase7/7.8.1c4c3-qa-fix1b.md).

The first implementation milestone must produce a verified recoverable checkpoint of tracked **and** untracked work before editing. These hashes alone cannot recover file contents; this planning task did not create that checkpoint.
