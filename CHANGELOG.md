# Change Log

## 0.9.8 - 2026-12-18

- 中英文介绍页新增五段动图和 48 秒完整演示，涵盖添加标签、跨文件顺读、选点后继续顺读、随手私记和复制跳转链接。扩展功能与 0.9.7 相同。

## 0.9.7 - 2026-11-23

- 随手私记支持 `/*me: … */`，正文可以跨多行。在代码行中间写的私记可原位显示和展开。离开私记、收起后再保存，编辑器中的标签不会给源码增加占位字符。
- 收起时清理私记前多余的空格和 Tab，保留代码需要的分隔。实验性注释外观可在 `codeJumpTags.inlineNote.experimentalCommentAppearance` 中开启，默认关闭。
- 改进 C / C++、JavaScript、C#、Dockerfile 等语言的注释识别。支持常规 Make 注释。SQLite 通过 `codeJumpTags.inlineNote.sqlDialect = "sqlite"` 显式启用，支持行私记和块私记。
- 隐藏文件夹时也会隐藏该组的编辑器私记标签。开启随手私记汇总组后，仍可以从侧边栏跳转并临时显示。
- 顺读快捷键 `Alt+]` / `Alt+[` 从光标所在的正式标签起算。光标未停在标签行时，优先从最近一次手动跳转的标签起算。气泡标题上的按钮继续从当前步骤翻页。
- 修复外部覆盖和连续保存后标签被误判可疑，以及展开的私记在重开文件后找不到原编辑绑定的问题。

## 0.9.6 - 2026-09-30

- **打开大文件时标记出来得更快。** 原来那行已经找不到的标签（侧边栏里的 ⚠ 失配）会让插件把整份文件逐行拿去做模糊比对，大文件里几条这样的标签就能让打开文件卡上一两秒。现在明显不可能匹配的行直接跳过，比到确定够不上就提前停，实测最慢的文件从约 1.1 秒降到约 55 毫秒。找回结果和原来完全一样。

## 0.9.5 - 2026-09-30

- **眼睛图标统一成表示状态。** 睁眼 = 在显示,闭眼 = 已隐藏,点一下切换;侧边栏顶上和每个文件夹上都是这一套。文件夹隐藏后行首不再换成闭眼图标,改为变灰的定位图标,描述标「已隐藏」。
- **顶栏的眼睛改成「全部文件夹隐藏 / 全部显示」,不再是总闸。** 全部隐藏之后,每个文件夹仍可以单独点开。原来的 `codeJumpTags.showMarkers` 设置废弃;如果它原本是关着的,升级后首次打开工作区会换算成「所有文件夹隐藏」。
- **隐藏不再从上级继承。** 点文件夹的眼睛会把它连同全部子文件夹一起设成隐藏或显示;之后子文件夹可以单独打开,上级照样隐藏。子树里状态不一致时,描述标「部分显示」或「部分隐藏」。`cjtag hide / show --folder` 同样连带子文件夹。

## 0.9.4 - 2026-09-29

- **新增按文件夹隐藏标签标记。** 教学用的链路一导就是几十上百条,代码里满屏标记。现在文件夹行上多了一个眼睛按钮(右键也有「隐藏此文件夹的标记 / 显示此文件夹的标记」):隐藏后,该文件夹连同全部子文件夹的标签不再在编辑器里画行号栏图标、注释和悬停;侧边栏照常列出、照常能点。隐藏的文件夹显示灰色闭眼图标,描述里标「标记已隐藏」,被上级带着隐藏的子文件夹标「随上级隐藏」。从侧边栏跳到某条标签、或顺读到某一步时,只把当前那一条临时画出来。隐藏的标签在你改代码时照样跟随行号。
- **`cjtag` 新增 `hide` / `show --folder`**,`list` 输出里隐藏的文件夹带 `"hidden": true`。

## 0.9.3 - 2026-09-24

- **顺读气泡默认折叠,翻页按钮挪到气泡标题栏。** 之前每一步都把讲解气泡展开压在代码上。现在开始顺读时气泡是折叠的(只在行号旁留一个评论图标,点开即看);手动展开后翻页会保持展开,折叠回去也会保持折叠。「上一步 / 下一步 / 结束顺读」从正文底部的文字链接改成气泡标题栏里的图标按钮,跟折叠按钮挨着;第一步没有「上一步」、最后一步没有「下一步」。上一步/下一步的图标由上下箭头换成左右箭头,免得和折叠按钮的 `^` 混在一起。`Alt+[` / `Alt+]` 照旧可用,气泡折叠时也能翻。

## 0.9.2 - 2026-09-24

- **修复:编辑模式开着时点「顺读此文件夹」,第一步弹出的是编辑框,而且没有「下一步」按钮。** 顺读和编辑模式共用同一个「当前 tour」,编辑模式的标志位 `isRecording`/`isEditing` 在开始顺读时没被清掉,气泡于是按编辑态渲染(出输入框),导航链接也因为「正在编辑」被省掉;得先保存一次才变回阅读态,再点一次顺读才出按钮。「有概率」其实就是「当时编辑模式是否开着」。现在开始顺读前会先收掉当前的 tour(编辑模式随之关闭,gutter 的 `+` 消失),第一步直接是阅读态、带上一步/下一步。

## 0.9.1 - 2026-08-31

- **修复:把标签拖进空文件夹,标签会消失。** 空文件夹展开后那行「No steps recorded」是个占位项,不是文件夹本身,落在它上面时拖放拿不到目标文件夹;而搬运函数在目标解析不出来时会静默把节点放到树的根层,根层的散标签又不在侧边栏渲染 —— 于是标签还在 `store.json` 里,人却看不见了。现在占位行等同于它所属的文件夹(落上去就是进那个文件夹),认不出来的落点一律整个不动,搬运函数也改成先确认目标存在再摘节点。已经掉到根层的标签会在下次打开工作区时自动收进「未分组」,不会丢。

## 0.9.0 - 2026-08-30

- **新增顺读模式。** 侧边栏每一层文件夹上都多了一个 ▶「顺读此文件夹」:点下去跳到第一个标签所在行,代码行上方弹出气泡显示 `Step #1 of N` 和这一步的讲解,`Alt+]` 下一步、`Alt+[` 上一步,一路读到底。顺读会递归展开子文件夹,所以点最顶层的章节就能连着读完它下面所有小节;随手私记不参与。播放器引擎本来就在,这一版把它接到了命令、菜单和键位上,并补了到头不再越界的守卫。
- **新增命令行工具 `cjtag`,用来批量写标签。** 此前只能手改 `store.json`,要自己填 id、时间戳和三种锚点。现在喂一个只有 `{folder, file, line, note}` 的数组即可:`folder` 用 `/` 分层、不存在就逐级建,其余全部自动补齐(锚点直接从源文件对应行读,UTF-8 解不出会回退 GBK)。另有 `add` / `list` / `clear`(进回收站)和 `--ai-help`。
- **新增 `store.json` 文件监听。** 外部工具写完标签,侧边栏立刻刷新,不用重启窗口。另有「重新载入标签」命令兜底。

## 0.8.1 - 2026-07-31

0.8.0 「随手私记」的一批修复,外加把失配的判定口径收回到设计本意。

**随手私记(行尾 `//me:`)**

- **修复:删不掉、还越删越多。** 以前把行内的 `//me: 私记` 删掉是没有意义的——sidecar 才是真源,光标一回到该行就把它原样注回来。更糟的是,在展开态一路按退格,把 `//me:` 啃成 `//me` 的那一刻标记就认不出来了,扩展当场把整条私记原地重注一份拼在残骸后面(`code //me  //me: 私记`),再退格再啃坏再注一份,越删越长。现在:行内编辑一律不触发任何注入;把私记文字删掉(或只留一个光秃秃的 marker)再把光标移走,这条私记就真的被删除了(进回收站,可从「从回收站恢复」捞回)。
- **修复:一写私记就莫名失配,行尾小字跟着消失。** 展开态的行带着 `//me: 私记`,拿它去跟标签的干净身份锚比对必然对不上,于是该行上的标签(包括同行并存的正式标签)被判失配,而失配行不画行尾小字。现在所有锚匹配都先把 marker 剥掉再比,展开态与折叠态在匹配层完全等价。
- **修复:私记内容会漏进同一行正式标签的身份锚并落盘。** 「私记不落源码」的承诺现在对 sidecar 里的正式标签也成立。
- **变更:不再画 gutter 标记,也不再画失配标记**,只保留行尾那条灰色小字。随手私记是行尾的一次性便条,不占用「这一行有正式标签」的视觉语汇。
- **变更:默认不进侧边栏。**「💬 随手」汇总组默认关闭(想要可在设置里打开),「⚠ 待处理」分组也不再收随手私记。

**失配(可疑态)**

- **变更:失配只认「没看见的改动」。** 以前你在编辑器里改一行再保存,标签就会被判失配——因为可疑判定不分「看见没看见」,一律拿不可变的身份锚去比。现在扩展会记住「这一行的现内容是我看着它变成这样的」,自己改的行不再报失配。失配留给它本来的场景:文件被别的编辑器改过、git 拉取、VS Code 没开着时被动过。身份锚本身依然只由建标签和你显式重设写入。

**一行多签**

- **修复:已有标签的行,gutter 的 `+` 不见了。** 0.8.0 的「一行多条标签」只落在了数据层和渲染层,创建入口没跟上——注释范围是按「未打标签的行」拼的,建完第一条这行的 `+` 就被挖掉了;而行尾写一条随手私记同样会把该行的 `+` 干掉。现在每一行都有 `+`,在已有标签的行上点它就是再加一条(编辑旧标签仍走它自己行上方的小字或悬停里的 ✎)。

**排除名单**

- **新增设置 `codeJumpTags.exclude`(glob)**。此前扩展对文件没有任何排除机制,`.code-jump-tags/`、`.vscode/`、`node_modules/`、构建产物一律参与扫描。最要命的是扩展自己的 sidecar:store.json 里存着私记文本,被当普通文件扫描时其中的 marker 会被折叠、反过来改写 store.json。默认排除 `.code-jump-tags/`、`.git/`、`.vscode/`、`node_modules/`、`out/`、`dist/`、`build/`,可自行增删。顺带掐掉了「保存 store.json → 文件监听器 → 重新校验」的空转回路。

**内部**

- 新增真实 VS Code 扩展宿主里的端到端测试(`npm run test:e2e`,19 条),覆盖折叠/展开往返、增殖、删除手势、排除名单、失配口径。此前只有纯函数层的单元测试,而这些 bug 全部住在焊死于 vscode API 的编排层里——「测试全绿但装上去一堆问题」的根源。单元测试 187 条。

## 0.8.0 - 2026-07-26
- 新增「行尾私有注释」:在代码行尾敲一个自定义 marker(默认 `//me:`)写随手私记,光标一离开该行就自动折叠——marker 文字从源码里消失、私记存进 sidecar(`.code-jump-tags/`,不进 git),行尾只留一小条悬浮标签;光标回到该行又展开成 `//me: 私记` 文本,就地改完再离开即重新收起。**私记不落源码、不进 commit**,想带着注释调试、又不想污染提交时用这个。
- marker 可自定义、可多种并存:在设置 `codeJumpTags.inlineNote.markers` 里填跟在行注释符后的 token(自带标点),默认 `["me:"]`,可加成 `["me:", "?"]` 这样 `//me:` 和 `//?` 都认。
- 跨语言:按当前文件语言自动拼行注释符(`//`、`#`、`--` 等,内置常见语言小表,冷门语言退回 `//`)。
- 这些随手私记在标签树里默认隐藏,单独汇总到置顶的「💬 随手」分组(可用 `codeJumpTags.inlineNote.showSummaryGroup` 关);树里右键可把随手私记「提权为标签」,也可把正式标签「降格为随手」。
- 兜底:打开 / 切换文件时自动扫一遍残留 marker 并折叠;命令面板也有「扫残留 inline 注释」手动触发一发,尽量堵住「光标正停在展开行时文件被保存」的泄漏窗口。
- 已知限制 / 取舍(暂按此行为):
  - 若在**展开态**(光标正停在该行、`//me:` 文本可见时)手动保存,marker 文字会**短暂**落盘,直到下次切文件 / 扫残留把它折叠。主路径(光标离开即折叠)不受影响。
  - 撤销(Ctrl+Z)与自动折叠 / 展开交织时,marker 文本可能**短暂闪现**——是外观毛刺,不影响数据 / 隐私,扫残留兜底会收敛。
  - 字符串字面量里恰好出现 marker(如 `"http://me: x"`)会被误认成注释;遇到手动降格 / 删掉即可。
  - 独占一行的 marker 折叠后是空行、锚点较弱——主场景是**行尾**跟在代码后面。
  - 在**展开态**(`//me: 私记` 文本可见时)对同一行执行「移到光标行」(`codeJumpTags.moveTagToCursor`),会把 marker+私记一并抓进那次重锚的身份锚——该命令按当前行原始文字重新识别身份,不知道这行正处于展开态。这是人手动触发的边缘场景,再次「移到光标行」到一条普通行即可清掉。
- 相关设置:`codeJumpTags.inlineNote.enabled`(总开关)/ `.markers` / `.showSummaryGroup`。
- 正式标签恢复「一行多条」:同一行按 `+` 每次新建一条独立标签(不再改去编辑已有那条);行上方多条注释以 `⌖ A | ⌖ B` 并排、点哪条编辑哪条,互不共享编辑框;「移到光标行 / 撤回移动」也可落在已有标签的行。(编辑旧标签改用它自己行上方的小字 / 悬停「✎」/ 树重命名。行尾样式的静态小字受 VS Code 限制不可点;行尾 inline 随手仍一行一条。)

## 0.7.2 - 2026-06-30
- 维护:发版流水线升级到 actions/checkout@v5、actions/setup-node@v5,清除 GitHub Actions 的 Node 20 弃用警告。扩展功能与 0.7.1 一致。

## 0.7.1 - 2026-06-30
- 修复:删掉某个文件里最后一个「可疑」标签后,标签树顶部的「待处理」分组会残留成空的「待处理 (0)」、要等下次切窗口才消失;现在删除时立即清理,分组随之消失。
- 修复:在打了标签的行上行内编辑(比如往行尾输内容),当该行有多处一模一样的内容(如多个函数里相同的注释行)时,标记会随打字跳到下面那条同款行;现在编辑时标记钉在你正在改的这一行,不再乱跳。文件被整体覆盖 / 行真的搬到别处(关窗口外部改动后重开)时,仍按内容把标签找回真行。
- 已知限制(暂未处理):若把打了标签的**整行剪切 / 删除**,而文件别处恰好有一模一样的行(如多个函数里相同的注释行),标签会跟到那条同款行。这是「整行剪切粘贴、标签跟得住」追踪的副作用——光凭文字无法区分「你真把这行粘到那儿」和「那儿碰巧有同款」。触发条件较苛刻(同款行多 + 标签正好在其一 + 把它剪掉);如遇到,用悬停里的「移到光标行」手动把标签重指回去即可。

## 0.7.0 - 2026-06-29
- 标签现在分「身份」和「位置」两本账:身份(original)只有你亲手确认才会变,机器自动追踪只动位置。重命名变量、整行剪切粘贴,标签都跟得住;关掉窗口后被 git pull / 外部工具改了,重开时也按身份把标签找回真行。
- 当一行内容变得和标签身份差太多、机器认不出了,标签会进入「可疑」态:编辑器 gutter 变灰带「?」,鼠标悬停显示「原身份 vs 现内容」两行对照,并给一键动作——
  - 「采纳新位置」:把现在这行认作新身份(对应你改了名/重构);
  - 实在认不出新位置时(硬可疑),用「移到光标行」手动把标签重指到光标处。
- 标签树里可疑标签带「?」角标,顶部多一个「待处理」分组,把所有可疑标签汇总到一处,便于一次清理(修完自动移出)。也能在树里右键这两个动作。
- 可疑检查只在「落定点」按文件做、不打扰你打字:默认在切回窗口 / 打开切换编辑器 / 文件被外部改动时检查;可在设置里增减(保存时、空闲后),也能用命令「重新校验当前文件的标签」手动来一发。

## 0.6.1 - 2026-06-24

- 给「移动标签」加了撤回 / 恢复:移错或后悔时,一步把标签放回上一处,并跳回它原来的文件那一行。
  - 「撤回移动」退回最近一次移动;「恢复移动」把刚撤掉的再做一遍(像编辑器的撤销/重做)。
  - 标签视图标题栏常驻「撤回 / 恢复」两个按钮,随手可点;没有可撤回/可恢复时点一下会提示。
  - 也能在树里右键某个标签「撤回此标签的移动」,只退它自己的上一次。
- 撤回是会话级的:只记最近若干次移动,关掉窗口就清空(和编辑器的撤销一样,不跨重启)。
- 撤回到的原位置若已被别的标签占用,会提示并跳过,维持「一行一签」。
- 删除标签不走这个撤回——删除本来就进回收站、可从回收站恢复(而且跨会话保留)。

## 0.6.0 - 2026-06-24

- 新增「快速移动标签」手势,让把一个标签重新钉到某一行变成一秒钟的事:
  - 树里右键标签 →「剪切标签」,再把光标放到目标行(可在别的文件)→ 编辑器右键
    「粘贴标签到此行」。
  - 树里右键标签 →「移到光标行」,一步把它挪到当前光标所在行。
  - 标签的笔记、链接、所属文件夹都原样跟随,只换它锚定的位置与该行内容。
- 目标行若已有别的标签,会拒绝并提示「该行已有标签『…』」,维持「一行一签」。
- 不改动自动匹配:这一版只把手动纠正做成廉价手势,自动跟随真实的剪切/粘贴
  代码移动仍不去猜。

## 0.5.1 - 2026-06-24

- 修了「剪掉一整行（Ctrl+X）或删掉一整行，再撤回，标签飞到别处」。
  根因：剪行的瞬间标签那行文字暂时没了，重定位只能盲回退到原行号——而那一行此刻
  坐着顶上来的相邻代码行，旧逻辑就把标签的锚点改写成了那行相邻代码的文字。这个被
  改坏的锚点在撤回之后仍然生效，于是标签被钉死在相邻行上。现在只有在确信「定位到的
  那行真的是这个标签的行」时才会刷新锚点，剪行那种拿不准的情况保留原锚点，撤回后标签
  就能按内容找回原位。
- 行内原地小改、上下插删行、行中回车拆行等正常编辑的锚点刷新行为不变。

## 0.5.0 - 2026-06-23

- 标签跟随代码行的匹配大改，修了三类老毛病：
  - 在标签行里插一个字符、删一个词间空格，标签不再当场失配——改用「空白归一化的编辑距离相似度」做模糊匹配（阈值 0.9），小改动照样跟住。
  - 标签不再乱跳到远处的重复代码（比如被 `#if 0` 宏关掉的同名孪生函数）。找回时改成「由近及远同心扩圈」：身边改过的那行先被认领，远处的精确副本轮不到。
  - 在标签行里逐字改写时，锚点会实时刷新，不会越用越旧、也不会给下一次结构性编辑埋下跳错的雷。
- 把一行从中间敲回车拆成两行时，标签稳定留在上半行。
- 兼容旧数据：原有标签自动获得新的模糊匹配能力，复制出去的 `vscode://` 链接不受影响。
- 仍有的死角：如果标签所在行的文字被大改（相似度跌破阈值且全文件再无近似行），仍然无法找回——这是按行内容锚定的固有上限。

## 0.4.0 - 2026-06-22

- 「未分组」现在是一个真正的文件夹:可以重命名、拖进别的文件夹、删除、在其下新建子文件夹。
  它仍然是新标签的落脚点(收件箱);一旦你给它改名、把它拖出根级或删除,它就变成普通文件夹,
  下次新建标签时根级会自动出现一个新的空「未分组」接着收。打开旧数据时,原先散落的标签会被
  自动归入「未分组」文件夹。
- 侧边栏支持多选批量操作:多选标签/文件夹后可一次性拖动、复制链接、删除(删除走一个汇总确认框)。

## 0.3.6 - 2026-06-18

- Fixed the marker drifting to the old line after you overwrite a file wholesale
  (copy the whole file out, edit it, paste it all back). The jump already
  recovered the right line by searching for the tagged line's text, but the
  gutter crosshair + note kept reading the stale stored line, so they pointed at
  the wrong place while clicking the tag jumped correctly. The display now goes
  through the same content recovery as the jump, so the marker and the jump
  target always agree. The stored anchor (line + content pattern) is also
  refreshed live as you edit, so recovery stays accurate over time. Limitation:
  if the tagged line's own text changes, there is nothing left to anchor to and
  the tag can't be recovered.

## 0.3.5 - 2026-06-18

- Fixed the gutter icon smearing down several lines when you type newlines
  inside a tagged line (e.g. join the line above, then press Enter a few times).
  The tag's line number was correct, but the icon's decoration range was being
  auto-expanded across the new lines and never repainted. The gutter is now
  repainted as a clean single-line marker on every line-changing edit, even when
  the tag itself doesn't move.

## 0.3.4 - 2026-06-18

- Fixed line tracking for a newline typed at the very START of a line (column 0),
  which pushes that line's code down a row. 0.3.3 missed this case — the edit
  "ends" on the tag's own line, so neither the icon nor the note moved while the
  tagged code slid down. The anchor is now treated as the start of the tag's
  line, so a line-start newline (or joining the previous line onto it) moves the
  tag with its code.

## 0.3.3 - 2026-06-18

- Tags now follow your code as you edit above them. Previously the gutter icon
  auto-tracked edits (it slid down when you inserted lines above) but the note
  shown above the line stayed pinned to the original line number, so the two
  drifted apart. Editing above a tag now shifts the tag's stored line by the
  same amount, so the icon and the note move together — and the new position is
  saved, so the marker no longer jumps back to the old line after a reload.

## 0.3.2 - 2026-06-17

- Recycle bin checkboxes now cascade like a file tree: checking a folder checks
  every sub-folder and tag under it, and a folder stays checked only while all of
  its children are checked — uncheck them all and the folder unchecks itself.

## 0.3.1 - 2026-06-17

- Recycle bin now shows nested sub-folders. When you delete a folder that
  contains sub-folders, the bin lists its whole subtree (sub-folders and tags, at
  every depth) as indented rows — previously it only showed the folder's direct
  tags and hid the sub-folders. Any nested node can be restored on its own, or
  pick the folder to restore everything. The folder row's tag count is now
  accurate (counts tags recursively, no longer miscounts sub-folders).

## 0.3.0 - 2026-06-17

- Folders now behave like a file system: drag a folder (or tag) anywhere — into
  another folder, or onto empty space to move it back to the root. Dropping a
  folder into its own subtree is rejected.
- The folder right-click command is now just 「新建文件夹」 (was 「新建子文件夹」),
  matching how a file explorer reads — it creates a folder inside the one you
  clicked.
- Fixed: tags inside a nested sub-folder now show their gutter marker, CodeLens
  note, and hover. Previously the editor decorations only covered top-level
  folders, so tags moved into sub-folders lost their markers.

## 0.2.0 - 2026-06-17

- Folders can now be nested to any depth. Right-click a folder and choose
  「新建子文件夹」 to create a sub-folder inside it; the tree renders the nesting.
  Sub-folders are purely for organizing — expand/collapse only, no tour playback.
- Renaming, deleting, copying a folder's links, and reordering tags up/down all
  work the same inside nested folders.

## 0.1.4 - 2026-06-17

- Tags can now be renamed straight from the tree: right-click a tag and choose
  「重命名标签」 to edit its note in a quick input box (the same box folders use),
  without opening the inline comment editor. The change refreshes both the tree
  label and the in-editor annotation.

## 0.1.3 - 2026-06-17

- Code Jump Tags now lives in its own Activity Bar container with a crosshair
  icon, instead of a panel buried in the Explorer. Click the icon in the left
  Activity Bar to open the tags view directly.

## 0.1.2 - 2026-06-17

- Cleaned up leftover CodeTour identifiers so the Marketplace "Feature
  Contributions" page no longer shows `.tour` / tour wording: removed the
  unused `.tour` language + JSON validation, and renamed the contributed
  command ids (`addTag`, `deleteTag`, `saveTag`, `moveTagForward`,
  `moveTagBack`), the tree view id (`codeJumpTags.tags`), and the related
  context keys/values. No user-facing behavior change.

## 0.1.1 - 2026-06-17

- Fixed copied tag links opening to "extension not found": the `vscode://` link
  authority now uses the published extension id (`patrick1099.code-jump-tags`)
  and is resolved from the running extension so it survives publisher renames.

## 0.1.0 - 2026-06-16

Initial preview release of Code Jump Tags.

- Rebranded the extension as **Code Jump Tags**.
- Added workspace tag storage under `.code-jump-tags/store.json`.
- Added folder-based tag organization and tree actions.
- Added annotated line markers, hover notes, and configurable note placement.
- Added tag editing, delete confirmation, trash, and restore flows.
- Added single-tag and folder link copying with `vscode://patrick1099.code-jump-tags/goto` links.
- Added unit coverage for the pure tag tree, adapter, relocation, and trash logic.

## Attribution

Code Jump Tags is derived from Microsoft CodeTour, licensed under MIT.
