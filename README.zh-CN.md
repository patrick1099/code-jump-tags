# Code Jump Tags

**中文** | [English](https://github.com/patrick1099/code-jump-tags/blob/main/README.md)

在代码旁记下当时的想法，以后从标签树或复制的链接跳回原处。Code Jump Tags 会让批注跟着代码行移动。

## 上手

```sh
code --install-extension patrick1099.code-jump-tags
```

1. 在 VS Code 里打开一个文件夹或工作区。
2. 从活动栏打开 Code Jump Tags。
3. 点视图标题栏的加号，或者从命令面板运行 `Code Jump Tags: Enter Tag Edit Mode`。
4. 点目标行左边空白处的 `+`，写下批注。
5. 从树里、行内悬浮框里或复制出来的链接点回该处代码。

标签存在当前工作区的 `.code-jump-tags/store.json`。若存在旧的 `.lodestar` 目录，加载时自动迁移。

## 它能做什么

- 一行可以挂多条标签。每点一次 `+` 就新增一条，它们并排渲染在行上方，形如 `⌖ A | ⌖ B`，
  该行的悬浮框会列出全部。
- 在支持的注释里写一条私记，移开光标就会收起，代码旁只显示标签。
- 标签跟着代码走。改变量名、剪切粘贴整行、就地编辑，标签都还钉在你要的那一行。
- 文件在插件看不见的地方被改动时，标签把自己标成**可疑**。
- 用嵌套文件夹整理标签，支持拖放和重排。
- 单条标签或整个文件夹都能复制成 `vscode://` 链接。
- 删除进的是可恢复的回收列表。

## 常用操作

### 添加标签

进入标签编辑模式，点行号旁的 `+`，写下批注并点击「添加标签」。
批注会出现在代码上方，也能从标签树里找到。

![在代码行旁添加标签](images/demo-add-tag.gif)

### 改一条标签

点该标签在行上方的短批注，或点它在悬浮框里的 `✎`，或从树里重命名。编辑气泡里可以保存、取消或删除。

### 按文件夹顺读

点文件夹旁的播放按钮，按顺序阅读其中的标签。`Alt+]` 跳到下一条，`Alt+[` 回到上一条，
一条阅读路线可以跨越多个源码文件。

![按阅读路线跨文件跳转](images/demo-read-folder.gif)

### 手动选点后继续顺读

顺读途中点到另一条标签，再按 `Alt+]`，就会从你刚选中的标签继续走下一步。

![手动选中标签后继续顺读](images/demo-resume-reading.gif)

### 随手私记
行尾可以写 `//me: 稍后再看`。支持块私记的语言也可以写 `/*me: 稍后再看 */`，正文可跨多行。
默认标记里的冒号要写上。

移开光标就会收起，回到这一行可以继续编辑。想让私记留在源码之外，等它收起后再保存。

![写入、收起并重新展开随手私记](images/demo-scratch-note.gif)

块私记写在一行代码中间时，收起后会在原位置显示标签。周围代码仍匹配时，回到该行会原位展开。
要让私记避开源码提交，先移开光标，等它收起后再保存。如果私记是唯一改动，且收起后恢复了原字节，
源码文件的 Git diff 就为空。展开时保存会写入注释。清理原有分隔空格或保留后来添加的文件末尾换行，仍可能产生差异。

想让标签显示成注释样式，可以打开 `codeJumpTags.inlineNote.experimentalCommentAppearance`。
SQLite 需要将 `codeJumpTags.inlineNote.sqlDialect` 设为 `"sqlite"`，再用 `--me:` 或 `/*me: */`。
[私记语言范围](docs/INLINE_NOTE_LANGUAGE_SCOPE.md)

随手私记没有行号栏图标。隐藏所在文件夹会隐藏编辑器里的私记标签。打开
`codeJumpTags.inlineNote.showSummaryGroup` 后，可从侧边栏汇总组跳转并临时显示它。
要删除私记，展开后清空标记后面的正文，再移开光标。删除后还可以从回收站找回。

### 标签找不到自己那一行时

每条标签把所在行的文本记成一个不可变的身份。你在 VS Code 里编辑时，插件看着改动发生并跟上，
所以编辑一条带标签的行永远不会把它标成可疑。

当文件在插件看不见的地方发生变化（别的编辑器写了它、`git pull` 重写了它、VS Code 关着的时候
被改了），身份对不上的标签变成可疑：行号旁一个灰色 `?`，悬浮框里给出原身份与当前内容的对照。
你可以采纳新位置，把当前行提升为该标签的新身份，也可以手动把标签移到光标所在行。可疑标签还会
被收进树顶的 `⚠ 待处理` 分组，方便一次清完。

可疑检测在若干触发点上跑，不是每次按键都跑。见下面的 `codeJumpTags.recheckOn.*` 设置。

### 复制链接

`Copy as Link` 生成一条 Markdown 链接，背后是 `vscode://patrick1099.code-jump-tags/goto` 深链。
`Copy Folder Links` 复制某个文件夹里的全部链接。

![复制整组链接到笔记，再跳回源码](images/demo-copy-links.gif)

[完整 48 秒演示（MP4）](https://github.com/patrick1099/code-jump-tags/blob/main/images/demo-0.9.7.mp4)。
以上片段均在 VS Code 中使用 Code Jump Tags 0.9.7 实机采集。

## 设置

| 设置项 | 默认值 | 说明 |
| --- | --- | --- |
| `codeJumpTags.showMarkers` | `true` | 是否在带标签的行旁显示标记。 |
| `codeJumpTags.confirmDelete` | `true` | 删除标签或文件夹前询问。删除对话框里可以关掉。 |
| `codeJumpTags.exclude` | 见下 | 完全不参与标签功能的 glob：不折叠随手私记，也不做可疑复检。 |
| `codeJumpTags.inlineNote.enabled` | `true` | 启用支持的注释里的随手私记。 |
| `codeJumpTags.inlineNote.markers` | `["me:"]` | 跟在受支持的注释起始符后面的标记词。加 `"?"` 就同时认 `//?`。 |
| `codeJumpTags.inlineNote.sqlDialect` | `"off"` | 设为 `"sqlite"` 后使用 SQLite 的 `--me:` 和 `/*me: */` 私记；其他 SQL 方言保持关闭。 |
| `codeJumpTags.inlineNote.experimentalCommentAppearance` | `false` | 把收起的私记标签显示成注释样式。 |
| `codeJumpTags.inlineNote.showSummaryGroup` | `false` | 在树顶显示只读的 `💬 随手` 分组，汇总全部随手私记。 |
| `codeJumpTags.recheckOn.open` | `true` | 打开或切到某文件时复检它的标签。 |
| `codeJumpTags.recheckOn.focus` | `true` | 窗口重新获得焦点时复检。 |
| `codeJumpTags.recheckOn.externalChange` | `true` | 文件被本编辑器之外的东西改动时复检。 |
| `codeJumpTags.recheckOn.save` | `false` | 保存时复检。 |
| `codeJumpTags.recheckOn.idle` | `false` | 编辑停顿后复检。 |

`codeJumpTags.exclude` 的默认值是 `**/.code-jump-tags/**`、`**/.git/**`、`**/.vscode/**`、
`**/node_modules/**`、`**/out/**`、`**/dist/**`、`**/build/**`。

## 存储格式

工作区的 `.code-jump-tags/store.json` 保存文件夹、标签和回收列表。要保留私有批注，
就把 `.code-jump-tags/` 留在版本控制之外。

## 开发

```powershell
npm install
npm run build
npm run test:unit   # 纯逻辑单测 (vitest)
npm run test:e2e    # 真实 VS Code 扩展宿主里的端到端测试
npx @vscode/vsce package --no-dependencies -o code-jump-tags.vsix
```

本地测试：

```powershell
code --install-extension .\code-jump-tags.vsix --force
```

装完新打的 VSIX 后要重载 VS Code 窗口。

## 来源

Code Jump Tags 源自 Microsoft CodeTour，沿用其 MIT 许可证。对外的产品形态从「导览」改成了
轻量的代码标签与跳转链接。
