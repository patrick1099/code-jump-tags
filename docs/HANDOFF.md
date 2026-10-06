# 交接 · 2026-09-30

**在做**：继续压「打开文件时标记出来得慢」。用户原话「我发现随着标签变多，第一次加载会变慢。有优化空间吗」。最贵的一块（找不回的标签整文件逐行比对）已在 0.9.6 修掉；剩下 codex 评审时指出的第二个热点，量级比 0.9.6 那块小一个数量级，没做。

**已完成**：CHANGELOG「2026-09-30 打开大文件时标记出来得慢：位置找回提速（0.9.6）」。0.9.6 已合进 main（33fda8c），并已装到本机 VS Code，用户还没反馈实际体感。

**做了一半**：无。代码、分支都是干净的，没有临时文件（上次的测速测试已删）。

**下一步**（先开 worktree，见「约束」）：
1. **先测，再改。** 在 `test/` 下临时写一个 vitest 测试，读用户本机一个标签多的真实工作区的 `.code-jump-tags/store.json`（路径问用户，别写进仓库），把标签按 `file` 分组，读真实源文件后逐文件计时。那台机器有透明加密，node 读出来就是明文；GB2312 文件先按 utf8 解，出现 `\uFFFD` 就改用 `new TextDecoder("gbk")`。测完删掉，不进仓。用户原话提到「标签变多」，要单独看标签总数变多时，打开一个只有一两个标签的文件要花多久。
2. **按文件建标签索引。** `src/player/decorator.ts` 里的 `getTourSteps(document)` 先把 `store.allTours` 的全部 step 展开，每条都 `await getStepFileUri(...)` 解析 URI，然后才和 `document.uri` 比较、筛出当前文件。所以别的文件标签越多，打开任何文件都越慢。改成按相对路径（step.file）先筛，或维护一份按文件分组的索引，在 `rebuildTours`（`src/lodestar/persistence.ts`）里随 `allTours` 一起重建。
3. **同一份文档快照共用一次匹配结果。** 同一份文本，下面这几处各自做一遍 `resolveTagLine` / `matchAnchor`（`src/lodestar/relocate.ts`）：
   - `updateDecorations`，通过 `getTourSteps`；
   - `TagCodeLensProvider.provideCodeLenses`（decorator.ts，也调 `getTourSteps`）；
   - `recheckFile`（`src/player/recheck.ts`，走 `classifyFileTags` → `matchAnchor`）。

   `trackLineShifts`（decorator.ts）里也调了两次 `getTourSteps`，分别在同行编辑分支和结构编辑分支。可以按「文档 URI + version」缓存一次匹配结果，让这几处共用。缓存必须在文本或 store 变化时作废。
4. **小优化。** `matchAnchor`（relocate.ts）在 `original === current`、而且两个都找不回时，会用同一个锚文本整文件搜两遍。两者相等时跳过第二遍即可。
5. 验证、交付，见下。

**约束**：
- **行为必须等价。** 标签落在哪一行、判不判可疑、画不画，都和现在一样。只是更快，不改结果。
- **隐藏文件夹里的标签，照样要跟随行号。** `getTourSteps` 本身不按隐藏过滤，隐藏只在画的时候由 `isStepVisible` 挡。建索引、做缓存时不能把隐藏的标签漏掉，否则改代码时它们的行号不再跟着走。
- **随手私记。** 匹配要喂归一化文本（`canonicalText`），不能用原文。recheck 路径会滤掉 inline 标签，画标记的路径不滤。共用结果时别把这两种口径混了。
- `src/lodestar/` 不许 import vscode（persistence / commands / editThread 除外）。纯逻辑放这里，才能写 vitest 测试。
- 个人仓规矩：先 `git worktree add .worktrees/<名> -b <分支>`，给 worktree 的 node_modules 建 junction 指向主仓的；改完 fast-forward 合回 main，再 `cmd //c rmdir` 拆掉 junction、删 worktree 和分支。提交身份用 patrick1099 的 noreply 邮箱，提交信息里不带任何 AI 署名。

**验证和交付**：
- `npm run test:unit` 全绿，现有 224 个测试。新加的纯逻辑要补等价性测试，可以参照 `test/lodestar/similarity-fast.test.ts`：先在旧代码上跑通预期，再拿来验新代码。
- 用上面的临时测试对比改前改后的耗时，数字写进汇报和 CHANGELOG。
- 构建：`npm run build`。webpack 的 ts-loader 会做类型检查；直接跑 `tsc --noEmit` 会因为 node_modules junction 报一堆重复类型，那是噪音。
- 升版本号（package.json），按规矩更新 `docs/CHANGELOG.md` 和根目录的 `CHANGELOG.md`（插件市场说明），然后 `npx @vscode/vsce package --no-dependencies`，再 `code --install-extension code-jump-tags-<版本>.vsix --force`，只提醒用户 Reload Window。
- 编辑器里的实际体感单测覆盖不到，要用户装上之后确认。

**等用户拍板**：
- **推送和发布。** 0.9.6 已于 2026-10-06 经用户同意推到 origin、打 `v0.9.6` tag，并用本机 `hub secrets exec vsce publish --packagePath <vsix>` 发到市场。GitHub 仓库 8 月重建后没有 `VSCE_PAT` secret，推 tag 不会自动发布；下一版照样本地发，或者等用户自己 `gh secret set VSCE_PAT` 恢复 CI。
- 用户试完 0.9.6 如果觉得已经够快，这一轮就可以不做。那时把这份 HANDOFF 删掉，遗留项已经记在 CHANGELOG 0.9.6 那条里。

**别碰**：
- 主仓 main 工作区里暂存着用户自己的 `AGENTS.md` 改动，还有一处文档改名（`docs/code-jump-tags/功能-代码对照.md` 改名进 `docs/archive/`）。不是 AI 做的，别提交，也别还原。
- 0.9.6 的相似度剪枝（relocate.ts 的 `similarityIfClose` / `normalizedLines`）已经过 codex 评审和等价性验证，这一轮不用再动。
