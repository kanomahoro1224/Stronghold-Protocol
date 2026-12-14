# Golden results

The simulation is deterministic: the same seed and inputs give the same battle and the same match, bit for bit. These
files record the exact outcome of a fixed corpus of seeded scenarios, so a change that alters gameplay — even one meant
to be a pure refactor that only reorders random draws, hook order or iteration order — fails loudly instead of slipping
through.

- `tools/golden.mjs` builds the corpus from `data/*.json` (fixed order, fixed seeds) and reduces every scenario to a
  digest. Its header documents the families and the digest fields.
- `test/golden/<family>.json` hold the digests (`roster`, `bonds`, `fields`, `matches`, `standins`, `diy`).
- `test/golden.test.js` recomputes them and compares. On a mismatch it prints the scenario, the field and old → new.

## The corpus

| family | what runs |
|---|---|
| `roster` | 49 battles: every visible chess record (normal and elite) with every selectable skill and module (DESIGN §16), 12 operators per battle on a real stage (all 11 in turn) against the round's real wave three times over, every non-leader enemy kind of `data/enemies.json` as extra spawns (half of them bounties), placeable summons on the board, every equipment item, band, battle-side 机变 card and stage map card in turn, bonds from the board |
| `bonds` | 46 battles: every bond at its activation threshold (1 layer) and at its top tier (999 layers) |
| `fields` | 22 battles: every Final Assault / Hidden Core leader on a pair and a solo template (shared pool, 200 s cap) and the 联防 field with 1 and 2 helpers on the round's stage, both halves (carried HP / SP, a knocked-out operator, two leakers' enemies) |
| `matches` | Full matches in virtual time: bot-only solo and co-op, server-run combat, boosted Hidden Core runs, partially owned human rosters and a human with no NORMAL operators (AI 托管, offline; `standIns` records the fielded stand-ins per round), and human 自选 picks with 调度中心 level 5 from the first prep (`diy` records shop draws and deployed pieces). `matchScenarios()` lists every configuration. |
| `standins` | 10 battles: every NORMAL chess record (normal and elite, 110) fielded as its 补位 stand-in (`standIn: true`: the stand-in's body, backup skill / module and kit — all 17 stand-ins, every skill a chess names for them), 12 per battle by strength band, laid out by the stand-in's position on a real stage, against the round's real wave three times over plus 8 ground enemy kinds (melee stand-ins always meet an enemy), an item each, bonds from the board |
| `diy` | battles of 自选 pieces (a DIY slot with its `diy` pick, `shared/diy.js`): every owned 6★ with an operator kit (`kits/index.js OPERATOR_KITS`) in each form of tiers 5 and 6 (normal; elite with no module and with each module) under each skill, then every prototype pick with a kit at its locked selection, normal and elite, 12 per battle against the round's real wave; a new operator kit adds its scenarios (the battle count grows with the kits) |

Battles go through the production BattleSpec path (`server/sim/spec.js`, as browsers and the server's headless fields
run them); matches construct `Match` directly with a `VirtualScheduler`. Every option is explicit, so a change to a
test-harness default never moves a digest.

What a digest ignores on purpose (it does not affect gameplay): object key order, engine unit ids (snapshot ids are
renumbered by first appearance, units are named by board uid or def id), board piece uids, the order of client events
within a tick (they are counted, not hashed) and wall-clock time. Damage / healing sums are rounded to integers and HP
to 2 decimals.

`npm test` runs the fast subset: the scenarios marked `"fast": true` in the golden files, selected by `isFast` in
`tools/golden.mjs`. `GOLDEN_FULL=1` checks everything. Use the listing commands below to inspect the current corpus
and fast subset.

## Workflow

```sh
node tools/golden.mjs --list                     # list the current corpus without running it
node tools/golden.mjs --fast --list              # list only the fast subset
GOLDEN_FULL=1 node --test test/golden.test.js   # the whole corpus (≈ 20 s with 4 worker threads)
node --test test/golden.test.js                 # the fast subset
npm run golden                                  # the same comparison from the tool (all families, a short report)
npm run golden:update                           # recompute and rewrite test/golden/*.json
node tools/golden.mjs --twice                   # determinism: the corpus twice in one process, the second pass reversed
```

- **A refactor commit must never change these files.** Run `GOLDEN_FULL=1 node --test test/golden.test.js` before
  committing it. If a digest moves, the refactor changed behaviour: find out why (the first differing value of `snaps`
  says when two runs parted, in 10-game-second steps) instead of updating the files.
- **An intended gameplay change** (a fix, new content, a data rebuild): run `npm run golden:update` and commit the
  changed files together with the change, saying in the commit message which scenarios moved and why. Until the
  official versions' M1 started, `test/versions-default-guard.test.js` (G1) also pinned the sha256 of these files and
  of the default `data/*.json` as the M0 merge check (DESIGN §35.22.2); M1 deleted it (§35.23), so these files and
  `test/golden.test.js` are the only pin again.
- **Reviewing the diff:** every scenario is a block of its own and every unit / enemy / round is one line, so a diff
  shows which scenarios moved and which values changed. A change confined to the scenarios that contain the touched
  operator, enemy or rule is expected; a change everywhere (every `rngDraws`, every `snaps`) means something global
  moved — the RNG draw order, the tick order, a shared rule.
- **Adding to the corpus** (a new family, more scenarios, a new digest field) changes the files by design: do it in a
  commit of its own, never together with a refactor.
- A new engine hook, event or chess record does not change the digests of the existing scenarios by itself — the
  hook list is frozen in the tool and the corpus is regenerated only on `golden:update` — but new data records do join
  the corpus there (the roster family enumerates `data/chess.json`).

The original stand-in / DIY seeds remain as outcome regressions even when they field no such operator. The
`coop2-NORMAL-1-unowned-roster` scenario supplies no owned NORMAL operators, so stand-in coverage does not depend on
the bot choosing one of a small set of missing operators. `coop2-NORMAL-5-coverage-diy` covers the DIY path.

Historical versions (0.3.2 M2): pass `--version <official-id>` to use the snapshot in an isolated process/worker.
The six corpora live under `<versionSlug>/`; root JSON files remain the default. Generate a historical corpus with
`node tools/golden.mjs --version act1autochess --update --twice`; the second pass reverses scenario order.
`test/versions-golden.test.js` checks corpus identity, engine errors and representative worker execution.

## Regulation noStack layers (2026-11-26)

Based on dev `3f75ad535` (whose full Node 22 golden CI passed). The correction applies to the regulation
family: noStack bonds receive no permanent or temporary layers, do not absorb highest-layer grants or affect
helper layer ranking, and bot acquisition estimates use the same eligible targets. Covenant keeps hidden
counts and its existing Yu exception.

Every moved match was rerun on untouched dev `3f75ad535`; the original stored digest was reproduced in all ten cases.

All 256 regulation scenarios were computed: 246 unchanged and the following 10 matches updated. The roster,
bonds, fields and DIY sections remain unchanged; stand-ins change only in `coop2-NORMAL-1-unowned-roster` (see the table). Engine/scheduler errors are zero.

| Match (`act3autochess-v3_1/matches.json`) | Changed digest sections | Cause |
| --- | --- | --- |
| `coop2-NORMAL-3` | end, rng, rounds, players | NoStack exclusion changes highest-layer targets, acquisition estimates and downstream bot/play outcomes. |
| `coop2-HARD-4` | rounds, players | Removal of noStack balances from prep/player records. |
| `coop3-ABYSS-5` | end, rng, rounds, players | NoStack exclusion changes highest-layer targets, acquisition estimates and downstream bot/play outcomes. |
| `coop4-FUNNY-6` | rounds, players | Removal of noStack balances from prep/player records. |
| `coop4-ABYSS-7` | rounds, players | Removal of noStack balances from prep/player records. |
| `coop2-NORMAL-8-serverrun` | players | Removal of noStack balances from prep/player records. |
| `coop2-ABYSS-10-boosted` | end, rng, rounds, players | NoStack exclusion changes highest-layer targets, acquisition estimates and downstream bot/play outcomes. |
| `coop2-NORMAL-1-coverage-standins` | rng, rounds, players | NoStack exclusion changes highest-layer targets, acquisition estimates and downstream bot/play outcomes. |
| `coop2-NORMAL-5-coverage-diy` | rounds, players | Removal of noStack balances from prep/player records. |
| `coop2-NORMAL-1-unowned-roster` | end, rng, rounds, players, standIns | NoStack exclusion changes highest-layer targets, acquisition estimates and downstream bot/play outcomes. |

The full default covenant corpus (`act2autochess`, 291 scenarios) also matches unchanged. Actual-data
regressions for all four covenant versions retain prep gains, permanent/temporary battle gains, settlement,
pending views, helper totals and bot acquisition estimates.

## Sync upstream `8772b8fc7` (2026-12-14)

Parents: fork `b1faa16354260bd11049e29804f66af8121527be`, upstream
`8772b8fc778f38d7cbeb5e588c0f8bd5d81d22d4`; merge base `ada7ab812f4d61b016d5d102d694dd9c6eb66a5e`.
The seven conflicted JSON files were compared against all three commits, then checked with the merged simulation.
The first full comparison reproduced all 291 default scenarios, but found 7 stale scenarios in V3_1 and 12 in V3_1_1.
Those 19 scenarios were recomputed with `tools/golden.mjs --update --only ...`; no file was replaced from either parent.

The complete changes relative to the fork parent are listed below (15 upper-half and 27 lower-half scenarios).
The default row describes retained differences against upstream, not changes from the fork parent.
The other scenarios retain their computed results.

| Version | Family | Moved scenarios | Rule |
| --- | --- | --- | --- |
| Default (retained) | matches | `coop2-HARD-4`, `coop3-ABYSS-5` | Fork's eliminated-player lineup snapshots; unchanged from the fork parent. |
| V3_1 | bonds | `bond-preciShip-high` | Precision includes melee operators deployable on ranged tiles (#1093). |
| V3_1 | diy | `diy-045` | Tumor attack-speed multiplier and immediate unblock cleanup (#1092). |
| V3_1 | fields | `boss-boss_12-pair`, `boss-boss_12-solo` | Cocoon evasion triggers once below each HP threshold (#1094). |
| V3_1 | matches | `solo-FUNNY-2`, `coop2-NORMAL-5-coverage-diy` | Cocoon evasion / Precision (#1094 / #1093). |
| V3_1 | roster | `roster-002`, `roster-004`, `roster-006`, `roster-008`, `roster-034`, `roster-048`, `roster-058` | Tumor (#1092). |
| V3_1 | standins | `standin-10`, `standin-11` | Tumor (#1092). |
| V3_1_1 | bonds | `bond-preciShip-high` | Precision (#1093). |
| V3_1_1 | diy | `diy-022`, `diy-034`, `diy-039`, `diy-046` | Tumor / measured co-op ABYSS round effects (#1092 / #1091). |
| V3_1_1 | fields | `boss-boss_12-pair`, `boss-boss_12-solo` | Cocoon evasion (#1094). |
| V3_1_1 | matches | `solo-FUNNY-1`, `solo-FUNNY-2`, `coop3-ABYSS-5`, `coop4-ABYSS-7`, `coop2-ABYSS-10-boosted`, `coop2-NORMAL-14-standins` | Tumor, Cocoon evasion and measured co-op ABYSS round effects (#1091–#1094). |
| V3_1_1 | roster | `roster-001`, `roster-005`, `roster-007`, `roster-010`, `roster-016`, `roster-022`, `roster-027`, `roster-034`, `roster-051`, `roster-052`, `roster-055`, `roster-058` | Tumor / measured co-op ABYSS round effects (#1092 / #1091). |
| V3_1_1 | standins | `standin-10`, `standin-11` | Tumor (#1092). |

The regenerated roster and fields results equal upstream scenario by scenario. The remaining match differences are
the fork's eliminated-player lineup snapshots (default: `coop2-HARD-4`, `coop3-ABYSS-5`; V3_1: `coop2-HARD-4`,
`coop3-ABYSS-5`, `coop4-ABYSS-7`; V3_1_1: `coop2-HARD-4`) and the existing fork result in V3_1
`coop2-NORMAL-14-standins` (unchanged from the fork parent, reproduced with the merged code). They are retained and
checked by simulation; the default `matches.json` requires no change.

Verification on Node 24.22.3: all six full corpora matched without `--fast` — default 291, act1autochess 220,
act1autochess V1_1 218, act2autochess V2_1 269, act3autochess V3_1 256, and act3autochess V3_1_1 258 scenarios.
