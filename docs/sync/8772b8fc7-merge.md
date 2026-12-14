# 上游 8772b8fc7 合并复核

工作分支：`codex-sync-8772b8fc7`，目录：`/workspace/sp-codex-sync-8772`。

- 第一父提交：`b1faa16354260bd11049e29804f66af8121527be`。
- 第二父提交：`8772b8fc778f38d7cbeb5e588c0f8bd5d81d22d4`。
- 合并基：`ada7ab812f4d61b016d5d102d694dd9c6eb66a5e`。

本次继续现有合并，没有重新 merge、abort、rebase、amend、force、push 或部署。
接手时索引已无未合并阶段，`:1:`、`:2:`、`:3:` 不再存在，因此以合并基、第一父和第二父的对应文件作三方复核。
以下列出 MERGE_MSG 记录的全部 19 个冲突文件。

| 文件 | 最终处理 |
| --- | --- |
| `CHANGELOG.md` | 加入上游回放及 #1091–#1094 玩法修正；其余 fork 内容保留，修复条目随上游调整位置。 |
| `data/versions/act3autochess-v3_1_1/config.json` | 同盟终极的实测强化列表采用上游，单人等级 20 及其他配置保留；与对应生成器一致。 |
| `docs/history/0.4.0.md` | 合入上游 §37.513–§37.516，并修正旧的回放暂缓说明；保留 fork 段落，注明 Demo 与战斗回放并存。 |
| `public/i18n/ja.json` | 保留 fork 词条，加入上游回放词条；逐键检查未丢失任一侧独立修改。 |
| `public/i18n/ko.json` | 保留 fork 词条，加入上游回放词条；逐键检查未丢失任一侧独立修改。 |
| `public/i18n/zh-TW.json` | 保留 fork 词条，加入上游回放词条；逐键检查未丢失任一侧独立修改。 |
| `public/js/main.js` | 保留 Demo 录制、demoId/matchId、文字聊天、公告和资源等接线，加入上游战斗回放录制；`s.room?.code !== 'DEMO'` 同时保护统计和战斗回放保存。 |
| `public/js/screens/stats.js` | Demo 列和本机/云端播放继续使用；加入上游回合战斗回放、导入、导出和删除，分别处理点击事件。 |
| `public/js/ui/gameLogic/settings.js` | 加入 autoSaveReplay 默认值和规范化；保留 fork 的部署、主题、预载、语音、FPS 等设置及当前默认值。 |
| `shared/plugins/skillSpec.js` | 在现有 mod key 集合加入上游 aspdMul，保留 hpRegenMul、施放规格和其余验证。 |
| `test/golden/act3autochess-v3_1/fields.json` | 实算茧的 pair/solo 场景，最终场景结果与上游一致。 |
| `test/golden/act3autochess-v3_1/matches.json` | 实算茧和精准影响的场景；保留已复现的 fork 淘汰阵容及旧 stand-in 整局差异。 |
| `test/golden/act3autochess-v3_1/roster.json` | 按畸变恶性瘤攻速乘算及解除阻挡的新规则实算，最终场景结果与上游一致。 |
| `test/golden/act3autochess-v3_1_1/fields.json` | 实算茧的 pair/solo 场景，最终场景结果与上游一致。 |
| `test/golden/act3autochess-v3_1_1/matches.json` | 实算实测终极强化、茧及畸变恶性瘤影响的整局；仅保留已复现的 fork 淘汰阵容差异。 |
| `test/golden/act3autochess-v3_1_1/roster.json` | 按实测终极强化及畸变恶性瘤规则实算，最终场景结果与上游一致。 |
| `test/golden/matches.json` | 默认版全部 291 个场景实算通过；保留 fork 淘汰阵容快照（`coop2-HARD-4`、`coop3-ABYSS-5`），此文件最终无需相对第一父修改。 |
| `test/ui/gameLogic.test.js` | 继续用 fork DEFAULT_SETTINGS 作完整设置断言，补入自动保存回放的开关测试。 |
| `tools/versions/act3autochess-v3_1_1.mjs` | 合入上游实测同盟终极列表和来源注释；单人等级 20 列表及其他难度列表保留。 |

## 其他暂存文件与 fork 功能

复核了全部暂存差异，并将上游所有变动路径与合并基和第一父逐文件核对：无冲突文本的三方合并结果与工作树一致，
英文语言包的额外调整也已逐键验证，没有丢失独立改动。模拟改动对应上游 #1091–#1094；
新增战斗回放样式、存储、播放器、Worker 协议和设置已接入。
`docs/design/engine.md` 的分支攻速说明保留，补充 aspdMul 与茧血线规则；其他设计文档 fork 段落没有被覆盖。
四种语言（含自动合并的英文）逐键检查均未丢失任一侧独立修改。

`public/js/demoRecorder.js`、`demoReplay.js`、`demoStore.js` 均与第一父保持相同；
main.js 继续调用 startDemoRecorder，统计继续关联并播放 Demo；自定义表情白名单、CDN 接线和文字聊天保留。
服务端 attachWorkerState 仍由 matchPool 两处调用，完整 Match Worker、状态增量和持久化实现继续保留。

golden 首轮发现 19 个旧预期未正确合入，已只重算这 19 个场景；加上先前正确合入的变化，
相对第一父共更新第三期上半 15 个、下半 27 个场景。逐场清单及保留差异见 [golden README](../../test/golden/README.md)。

## 验证

验证环境：Node 24.22.3。

- lint：0 错误，187 警告。
- 生产 build：通过，保留分包体积提示。
- 导入边界、typecheck：通过。
- i18n 严格检查：四个语言包各 3420 条，100%，0 missing，0 errors。
- 针对回放、Demo、统计、表情、聊天审核、本次玩法和文档的 12 个测试文件：323 通过，4 跳过，0 失败。
- Vite、文字聊天、联机 Demo 播放与账号 Demo 的 4 个测试文件：39 通过，0 失败；其中包括打包模拟与 Node 的结果比对。
- 两组定向测试合计：362 通过，4 跳过，0 失败。
- 六个版本的完整 golden 全部匹配：默认 291、第一期下半 220、第一期上半 218、第二期上半 269、
  第三期上半 256、第三期下半 258 个场景。
- 按用户要求未运行 `npm test`、`tools/test-run.mjs` 或全仓 `node --test`；全量测试留给外部执行。
- `git diff --check` 与暂存区空白检查通过。

定向测试命令（未开启浏览器自动化）：

```sh
node --test --test-concurrency=4 test/ui/replay.test.js test/ui/demo-recorder.test.js test/ui/stats.test.js test/ui/gameLogic.test.js test/ui/emotes.test.js test/ui/localArt.test.js test/chat-moderation-lifecycle.test.js test/content/bonds_addon.test.js test/sim/regulation-enemies.test.js test/sim/cocoon-targeting.test.js test/docs-consistency.test.js test/docs-paths.test.js
node --test --test-concurrency=2 test/vite.test.js test/chat.test.js test/ui/team-demo-replay.test.js test/accounts-team-demos.test.js
```

未运行浏览器自动化、真机或 Docker 验收，未 push、未部署，也未修改其他工作树。
本次更新了游戏数据，部署前仍需将 data 同步至实际 Nginx/CDN 数据目录并核对版本。
