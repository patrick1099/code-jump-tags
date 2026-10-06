import {
  commands,
  ConfigurationTarget,
  env,
  ExtensionContext,
  Position,
  QuickPickItem,
  Range,
  Selection,
  TextEditorRevealType,
  Uri,
  window,
  workspace
} from "vscode";
import { AMBIENT_TOUR_ID, EXTENSION_NAME } from "../constants";
import { store as runtime } from "../store";
import { endCurrentCodeTour, startCodeTour } from "../store/actions";
import {
  closeTagEditor,
  openTagEditor,
  saveTagEdit,
  cancelTagEdit,
  deleteFromEditor,
  toggleNotePosition
} from "./editThread";
import { getStore, getWorkspaceId, loadStore, saveStore } from "./persistence";
import { folderToDeepTour } from "./adapter";
import { resolveTagLine, linePattern, lineAnchorText } from "./relocate";
import {
  createFolder,
  findNode,
  findTagByLocation,
  removeToTrash,
  renameFolderNode,
  restoreSelection,
  setAllFoldersHidden,
  setFolderHidden,
  retargetTag
} from "./tree";
import { TreeNode, TrashedEntry } from "./types";
import { getRelativePath } from "../utils";
import {
  Anchor,
  createJournal,
  popRedo,
  popUndo,
  pushRedo,
  pushUndo,
  recordMove,
  removeUndoForTag
} from "./moveJournal";
import { getSuspect } from "./suspect";

// Confirm a delete, honoring the codeJumpTags.confirmDelete setting. The modal
// offers a "删除并不再询问" choice that turns the setting off for next time.
export async function confirmDelete(message: string): Promise<boolean> {
  const cfg = workspace.getConfiguration(EXTENSION_NAME);
  if (!cfg.get<boolean>("confirmDelete", true)) {
    return true;
  }
  const choice = await window.showWarningMessage(
    message,
    { modal: true },
    "删除",
    "删除并不再询问"
  );
  if (choice === "删除并不再询问") {
    await cfg.update("confirmDelete", false, ConfigurationTarget.Global);
    return true;
  }
  return choice === "删除";
}

// Short "x 分钟前 / x 小时前 / x 天前" relative label for the recycle bin.
function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时前`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day} 天前`;
  return new Date(iso).toLocaleDateString();
}

// Open a workspace-relative file and reveal the (possibly relocated) line.
// No tour start, no comment thread (bubble).
export async function gotoLocation(
  file: string,
  line: number,
  pattern?: string
): Promise<void> {
  const root = workspace.workspaceFolders![0].uri;
  const uri = Uri.joinPath(root, file);
  const doc = await workspace.openTextDocument(uri);
  const text = doc.getText();
  const tag = findTagByLocation(getStore(), file, line);
  const resolved = resolveTagLine(text, line, tag?.original, tag?.text, pattern);
  const zero = Math.max(0, resolved - 1);
  runtime.revealedTag = { file, line };
  runtime.jumpedTagId = tag?.id ?? null;
  const editor = await window.showTextDocument(doc, { preview: false });
  const pos = new Position(zero, 0);
  editor.selection = new Selection(pos, pos);
  editor.revealRange(new Range(pos, pos), TextEditorRevealType.InCenter);
}

// Turn the comment "+" gutter on/off globally, with no tour-creation prompt.
//
// NOTE: the gutter "+" is produced by the player's CommentController, whose
// `commentingRangeProvider` only returns ranges when `store.isRecording` is
// true. But that controller is created lazily inside `startPlayer()`, which is
// only called from `startCodeTour()`. So flipping `isRecording` alone is a
// no-op visually — there would be no controller registered to show the "+".
//
// To make the affordance actually appear with NO tour prompt/title/git-ref
// pick, we spin up a lightweight in-memory "ambient" tour (empty steps, never
// written to disk) via `startCodeTour(..., startInEditMode=true)`. That both
// instantiates the controller and sets `isRecording`/`isEditing` plus the
// `codeJumpTags:recording` / `codeJumpTags:isEditing` context keys. Toggling off tears
// the ambient tour down again.
//
// AMBIENT_TOUR_ID lives in ../constants (a leaf module) so that the player's
// tree and status-bar code can import it to hide the ambient tour, without
// pulling in this file's heavier dependency chain.

function isAmbientEditMode(): boolean {
  return (
    runtime.isRecording &&
    !!runtime.activeTour &&
    runtime.activeTour.tour.id === AMBIENT_TOUR_ID
  );
}

export async function toggleEditMode(): Promise<void> {
  if (isAmbientEditMode()) {
    // Turn the gutter "+" off: tear down the ambient tour. Pass fireEvent=false
    // since there's no real tour to notify listeners about.
    await endCurrentCodeTour(false);
    window.setStatusBarMessage("Code Jump Tags: 注释编辑模式已关闭", 2000);
    return;
  }

  // Turn the gutter "+" on. Create an ambient, in-memory tour that is never
  // persisted; startInEditMode=true flips isRecording/isEditing and sets the
  // recording/isEditing context keys, which makes the comment controller
  // expose the per-line "+" affordance across the workspace.
  const workspaceRoot = workspace.workspaceFolders![0].uri;
  const ambientTour = {
    id: AMBIENT_TOUR_ID,
    title: "",
    steps: []
  };

  startCodeTour(
    ambientTour,
    -1,
    workspaceRoot,
    /* startInEditMode */ true,
    /* canEditTag */ true
  );

  window.setStatusBarMessage("Code Jump Tags: 注释编辑模式已开启", 2000);
}

// `[note](vscode://patrick1099.code-jump-tags/goto?file=..&line=..&pattern=..)`
// The URI authority MUST be the extension id (publisher.name), NOT EXTENSION_NAME
// (the command prefix). It is filled in from the running extension at
// registration (see registerLodestarCommands) so it always matches however the
// extension is published; the literal is only a fallback for older VS Code
// (< 1.74, where context.extension is unavailable) and must stay in sync with
// package.json's publisher.name.
let EXTENSION_ID = "patrick1099.code-jump-tags";
function tagLinkMarkdown(args: {
  note?: string;
  file: string;
  line: number | string;
  pattern?: string;
}): string {
  const params = new URLSearchParams();
  params.set("file", args.file);
  params.set("line", String(args.line));
  if (args.pattern) params.set("pattern", args.pattern);
  const label = (args.note || args.file).trim().split(/\r?\n/)[0];
  return `[${label}](vscode://${EXTENSION_ID}/goto?${params.toString()})`;
}

// Copy a single tag as a clickable markdown link. VS Code passes the tree node
// as the first arg; the node carries the tag fields on `tagLink`.
export async function copyTagLink(node: any) {
  const args = node?.tagLink ?? node;
  if (!args || !args.file || args.line === undefined || args.line === null) {
    window.showInformationMessage(
      "Code Jump Tags: 请在某个标签(步骤)上右键使用「复制为链接」"
    );
    return;
  }
  await env.clipboard.writeText(tagLinkMarkdown(args));
  window.setStatusBarMessage("Code Jump Tags: 链接已复制", 2000);
}

// Copy every tag under a folder (or the (未分组) group) as markdown links, one
// per line. Reads the folder's derived tour steps, so it works for both.
export async function copyFolderLinks(node: any, additionalNodes?: any[]) {
  const store = getStore();
  const idOf = (n: any): string | undefined =>
    n?.tagLink?.id ?? n?.tagId ?? n?.step?.id ??
    (n?.tour?.id ? n.tour.id.split("::").pop() : undefined);
  const selected =
    additionalNodes && additionalNodes.length > 0 ? additionalNodes : [node];
  const ids = selected.map(idOf).filter((x): x is string => !!x);

  const { collectTagsUnder } = await import("./selection");
  const tags = collectTagsUnder(store, ids);
  if (tags.length === 0) {
    window.showInformationMessage("Code Jump Tags: 没有可复制的标签");
    return;
  }
  const links = tags.map(t =>
    tagLinkMarkdown({ note: t.note, file: t.file, line: t.line, pattern: t.pattern })
  );
  await env.clipboard.writeText(links.join("\n"));
  window.setStatusBarMessage(`Code Jump Tags: 已复制 ${links.length} 条链接`, 2000);
}

// Rename a folder. The inbox is a real folder and can be renamed (graduation).
export async function renameFolder(node: any) {
  const tourId: string | undefined = node?.tour?.id;
  const folderId = tourId ? tourId.split("::")[1] : undefined;
  const store = getStore();
  const found = folderId ? findNode(store, folderId) : undefined;
  if (!found || found.node.type !== "folder") {
    window.showInformationMessage("Code Jump Tags: 找不到该文件夹");
    return;
  }
  const title = await window.showInputBox({
    prompt: "文件夹名称",
    value: found.node.title
  });
  if (title === undefined || title.trim() === "") return;
  renameFolderNode(store, folderId!, title.trim());
  await saveStore();
}

// 文件夹行上的眼睛:隐藏/显示该文件夹(连同子文件夹)在编辑器里的标记。
async function setFolderMarkersHidden(node: any, hidden: boolean) {
  const tourId: string | undefined = node?.tour?.id;
  const folderId = tourId ? tourId.split("::").pop() : undefined;
  const store = getStore();
  if (!folderId || !setFolderHidden(store, folderId, hidden)) {
    window.showInformationMessage("Code Jump Tags: 找不到该文件夹");
    return;
  }
  await saveStore();
}

async function setAllMarkersHidden(hidden: boolean) {
  setAllFoldersHidden(getStore(), hidden);
  await saveStore();
}

// 0.9.5 之前顶上的眼睛是一个总闸(设置 codeJumpTags.showMarkers)。关着的升级上来,
// 换算成「所有文件夹隐藏」再把总闸复位,升级那一刻不会突然冒出一堆标记。
export async function migrateGlobalMarkerSwitch() {
  const config = workspace.getConfiguration("codeJumpTags");
  if (config.get("showMarkers", true)) return;
  if (!getStore().tree.some(n => n.type === "folder")) return;
  await setAllMarkersHidden(true);
  await config.update("showMarkers", undefined, ConfigurationTarget.Global);
}

// Rename a tag from the tree, the same way folders are renamed: a quick input
// box (NOT the inline comment editor) pre-filled with the current note. A tag's
// "name" is its note; the tree label is the note's first line. saveStore()
// rebuilds the derived tours and decorator.ts's reaction re-renders the in-editor
// annotation, so the marker text updates too.
export async function renameTag(node: any) {
  const tagId: string | undefined = node?.tagLink?.id ?? node?.tagId;
  if (!tagId) {
    window.showInformationMessage(
      "Code Jump Tags: 请在某个标签上右键使用「重命名标签」"
    );
    return;
  }
  const found = findNode(getStore(), tagId);
  if (!found || found.node.type !== "tag") {
    window.showInformationMessage("Code Jump Tags: 找不到该标签");
    return;
  }
  const note = await window.showInputBox({
    prompt: "标签注释",
    value: found.node.note
  });
  if (note === undefined || note.trim() === "") return;
  found.node.note = note;
  await saveStore();
  // If this tag's inline edit bubble happens to be open, drop it so it doesn't
  // linger showing the old text.
  closeTagEditor(tagId);
}

// Re-edit a tag's note. Invoked by clicking the above-line CodeLens or the
// "编辑注释" link in a marked line's hover. Opens the same inline comment box
// used when creating, prefilled with the current note (unified editing).
export async function editNote(tagId?: string) {
  if (!tagId) return;
  await openTagEditor(tagId);
}

// ── 0.6.0 移动 / 剪切粘贴标签 ────────────────────────────────────────────────
// 正被「剪切」、等待粘贴目标的标签 id。movingTag 上下文键据此决定编辑器右键是否
// 显示「粘贴标签到此行」。
let s_movingTagId: string | undefined;

function setMovingTag(id: string | undefined) {
  s_movingTagId = id;
  commands.executeCommand(
    "setContext",
    "codeJumpTags:movingTag",
    id !== undefined
  );
}

// 读当前光标作为重锚目标:工作区相对路径、1-based 行号、该行内容锚(与 addTag 同源)。
function cursorTarget():
  | { file: string; line: number; text?: string; pattern?: string }
  | undefined {
  const editor = window.activeTextEditor;
  if (!editor) {
    window.showInformationMessage("Code Jump Tags: 请把光标放到目标代码行");
    return undefined;
  }
  if (!workspace.workspaceFolders?.length) {
    window.showInformationMessage("Code Jump Tags: 请在工作区中打开文件");
    return undefined;
  }
  const doc = editor.document;
  const workspaceRoot = workspace.workspaceFolders![0].uri;
  const file = getRelativePath(workspaceRoot.path, doc.uri.path);
  const lineIndex = editor.selection.active.line;
  const line = lineIndex + 1;
  const lineText = doc.lineAt(lineIndex).text.trim();
  const text = lineText ? lineAnchorText(lineText) : undefined;
  const pattern = lineText ? linePattern(lineText) : undefined;
  return { file, line, text, pattern };
}

// 把 tagId 重锚到当前光标行(允许落在已有标签的行)。
async function placeTagAtCursor(tagId: string): Promise<boolean> {
  const target = cursorTarget();
  if (!target) return false;
  const store = getStore();
  // 记录「移动前」的锚供撤回用:必须在 retargetTag 原地改写之前拷出字段值。
  const before = findNode(store, tagId);
  const fromAnchor: Anchor | undefined =
    before && before.node.type === "tag"
      ? {
          file: before.node.file,
          line: before.node.line,
          text: before.node.text,
          pattern: before.node.pattern
        }
      : undefined;
  if (
    !retargetTag(store, tagId, target.file, target.line, target.text, target.pattern)
  ) {
    window.showInformationMessage("Code Jump Tags: 找不到该标签");
    return false;
  }
  await saveStore();
  // 只有真正换了位置才进撤回栈(同文件同行原地不记)。
  if (
    fromAnchor &&
    (fromAnchor.file !== target.file || fromAnchor.line !== target.line)
  ) {
    recordMove(s_moveJournal, {
      tagId,
      from: fromAnchor,
      to: {
        file: target.file,
        line: target.line,
        text: target.text,
        pattern: target.pattern
      }
    });
    refreshMoveContextKeys();
  }
  window.setStatusBarMessage(
    `Code Jump Tags: 已移动到 ${target.file}:${target.line}`,
    2000
  );
  return true;
}

// 剪切标签:记下要移动的标签,等待编辑器里右键「粘贴标签到此行」。
export async function cutTag(node: any) {
  const tagId: string | undefined = node?.tagLink?.id ?? node?.tagId;
  if (!tagId) {
    window.showInformationMessage(
      "Code Jump Tags: 请在某个标签上右键使用「剪切标签」"
    );
    return;
  }
  setMovingTag(tagId);
  window.setStatusBarMessage(
    "Code Jump Tags: 标签移动中——把光标放到目标行,右键「粘贴标签到此行」",
    4000
  );
}

// 粘贴到此行:把剪切中的标签钉到当前光标行(可跨文件)。
export async function pasteTagHere() {
  if (!s_movingTagId) return;
  const ok = await placeTagAtCursor(s_movingTagId);
  if (ok) setMovingTag(undefined);
}

// 移到光标行:一步到位,把树里选中的标签钉到当前光标行。
export async function moveTagToCursor(node: any) {
  const tagId: string | undefined = node?.tagLink?.id ?? node?.tagId;
  if (!tagId) {
    window.showInformationMessage(
      "Code Jump Tags: 请在某个标签上右键使用「移到光标行」"
    );
    return;
  }
  await placeTagAtCursor(tagId);
}

// 取消移动:清掉剪切中的标签。
export async function cancelMoveTag() {
  setMovingTag(undefined);
  window.setStatusBarMessage("Code Jump Tags: 已取消标签移动", 2000);
}

// ── 0.6.1 撤回 / 恢复标签移动 ────────────────────────────────────────────────
// 会话级内存撤回栈;记录显式移动(粘贴到此行 / 移到光标行),撤回放回上一处并跳转。
// 纯内存,随插件生命周期,不持久化。
const s_moveJournal = createJournal();

function refreshMoveContextKeys() {
  commands.executeCommand(
    "setContext",
    "codeJumpTags:canUndoMove",
    s_moveJournal.undo.length > 0
  );
  commands.executeCommand(
    "setContext",
    "codeJumpTags:canRedoMove",
    s_moveJournal.redo.length > 0
  );
}

// 把标签放到一个明确的锚点(撤回/恢复用):retargetTag → 存盘 → 跳转。
// 返回 ok | missing(标签已删/找不到)。
type ApplyResult = "ok" | "missing";
async function applyMove(tagId: string, target: Anchor): Promise<ApplyResult> {
  const store = getStore();
  if (
    !retargetTag(store, tagId, target.file, target.line, target.text, target.pattern)
  ) {
    window.showInformationMessage("Code Jump Tags: 该标签已删除,无法定位");
    return "missing";
  }
  await saveStore();
  await gotoLocation(target.file, target.line, target.pattern);
  return "ok";
}

// 全局撤回:退回最近一次移动并跳转。
export async function undoMove() {
  const entry = popUndo(s_moveJournal);
  if (!entry) {
    window.showInformationMessage("Code Jump Tags: 没有可撤回的移动");
    return;
  }
  const r = await applyMove(entry.tagId, entry.from);
  if (r === "ok") {
    pushRedo(s_moveJournal, entry);
  }
  // r === "missing": 丢弃(标签已删,永远 apply 不了)
  refreshMoveContextKeys();
}

// 全局恢复(redo):重做刚撤掉的那次移动并跳转。
export async function redoMove() {
  const entry = popRedo(s_moveJournal);
  if (!entry) {
    window.showInformationMessage("Code Jump Tags: 没有可恢复的移动");
    return;
  }
  const r = await applyMove(entry.tagId, entry.to);
  if (r === "ok") {
    pushUndo(s_moveJournal, entry);
  }
  refreshMoveContextKeys();
}

// 针对某标签撤回它自己的上一次移动(树右键)。
export async function undoTagMove(node: any) {
  const tagId: string | undefined = node?.tagLink?.id ?? node?.tagId;
  if (!tagId) {
    window.showInformationMessage(
      "Code Jump Tags: 请在某个标签上右键使用「撤回此标签的移动」"
    );
    return;
  }
  const entry = removeUndoForTag(s_moveJournal, tagId);
  if (!entry) {
    window.showInformationMessage("Code Jump Tags: 该标签没有可撤回的移动");
    return;
  }
  const r = await applyMove(entry.tagId, entry.from);
  if (r === "ok") {
    pushRedo(s_moveJournal, entry);
  }
  refreshMoveContextKeys();
}

// ── 0.7.0 可疑态动作 ─────────────────────────────────────────────────────────
// Extract tagId from either a string or a tree node object.
function tagIdOf(arg: string | any): string | undefined {
  if (typeof arg === "string") return arg;
  return arg?.tagLink?.id ?? arg?.tagId;
}

// 读某文件某行(1-based)的内容锚(与 addTag 同源)。
async function lineAnchorsAt(
  file: string,
  line: number
): Promise<{ text?: string; pattern?: string } | undefined> {
  const root = workspace.workspaceFolders![0].uri;
  const doc = await workspace.openTextDocument(Uri.joinPath(root, file));
  const raw = doc.lineAt(Math.max(0, line - 1)).text.trim();
  if (!raw) return { text: undefined, pattern: undefined };
  return { text: lineAnchorText(raw), pattern: linePattern(raw) };
}

// 「采纳新位置」: 把标签身份(original)升级为目标行的内容。line 缺省时用光标行。
export async function promoteToOriginal(arg: string | any, line?: number) {
  const tagId = tagIdOf(arg);
  if (!tagId) {
    window.showInformationMessage("Code Jump Tags: 找不到该标签");
    return;
  }
  const store = getStore();
  const found = findNode(store, tagId);
  if (!found || found.node.type !== "tag") {
    window.showInformationMessage("Code Jump Tags: 找不到该标签");
    return;
  }
  const file = found.node.file;
  const candidate = line ?? getSuspect(tagId)?.line;
  const targetLine =
    candidate ?? (window.activeTextEditor?.selection.active.line ?? found.node.line - 1) + 1;
  const anchors = await lineAnchorsAt(file, targetLine);
  if (!anchors) return;
  retargetTag(store, tagId, file, targetLine, anchors.text, anchors.pattern);
  await saveStore();
  const { recheckFile } = await import("../player/recheck");
  await recheckFile(file);
  await gotoLocation(file, targetLine, anchors.pattern);
  window.setStatusBarMessage("Code Jump Tags: 已采纳为新身份", 2000);
}

// 「重新校验当前文件」: 手动触发, 不受 recheckOn.* 设置影响。
export async function recheckCurrentFile() {
  const editor = window.activeTextEditor;
  if (!editor || !workspace.workspaceFolders?.length) {
    window.showInformationMessage("Code Jump Tags: 请先打开一个工作区文件");
    return;
  }
  const file = getRelativePath(
    workspace.workspaceFolders![0].uri.path,
    editor.document.uri.path
  );
  const { recheckFile } = await import("../player/recheck");
  await recheckFile(file);
  window.setStatusBarMessage("Code Jump Tags: 已重新校验当前文件", 2000);
}

// Shared batch-delete helper: count tags vs folders among `ids`, build a
// confirmation summary (with named single-item wording for both a single tag
// and a single folder), prompt via confirmDelete, and on confirmation loop
// removeToTrash + close affected editors. Returns true if the items were
// deleted, false if the user cancelled.
//
// closeTagEditor semantics: for each removed tag id we call closeTagEditor(id)
// so only that tag's bubble is closed. If any folder was removed we
// additionally call closeTagEditor() with no arg once, matching the old
// deleteFolder behavior (close whatever bubble is open, since we don't track
// which individual tag id the user was editing inside the folder).
export async function batchDeleteByIds(
  store: import("./types").LodestarStore,
  ids: string[]
): Promise<boolean> {
  if (ids.length === 0) return false;

  let tagCount = 0;
  let folderCount = 0;
  let singleTagNote = "";
  let singleFolderTitle = "";
  for (const id of ids) {
    const f = findNode(store, id);
    if (f?.node.type === "folder") {
      folderCount++;
      if (ids.length === 1) singleFolderTitle = f.node.title;
    } else {
      tagCount++;
      if (ids.length === 1 && f?.node.type === "tag") {
        singleTagNote = f.node.note;
      }
    }
  }

  let summary: string;
  if (ids.length === 1 && tagCount === 1) {
    const label = singleTagNote.split(/\r?\n/)[0].trim() || "(空注释)";
    summary = `删除标签「${label}」?`;
  } else if (ids.length === 1 && folderCount === 1) {
    summary = `删除文件夹「${singleFolderTitle}」?`;
  } else {
    const parts: string[] = [];
    if (tagCount) parts.push(`${tagCount} 个标签`);
    if (folderCount) parts.push(`${folderCount} 个文件夹(及其中的标签)`);
    summary = `删除${parts.join("、")}?`;
  }

  if (!(await confirmDelete(summary))) return false;

  // 删除前（节点还在树上）收集所有被删标签 id，含文件夹后代，
  // 用于删除后从运行时可疑注册表里清掉它们。
  const { collectTagsUnder } = await import("./selection");
  const removedTagIds = collectTagsUnder(store, ids).map(t => t.id);

  let anyFolder = false;
  for (const id of ids) {
    const f = findNode(store, id);
    const isFolder = f?.node.type === "folder";
    removeToTrash(store, id);
    if (isFolder) {
      anyFolder = true;
    } else {
      closeTagEditor(id);
    }
  }
  if (anyFolder) closeTagEditor();
  await saveStore();

  // 被删标签若在可疑注册表里有残留，清掉并刷新树，避免「待处理」分组残留空壳。
  const { removeSuspects } = await import("./suspect");
  if (removeSuspects(removedTagIds)) {
    const { refreshTagsTree } = await import("../player/tree");
    refreshTagsTree();
  }
  return true;
}

// Delete a folder (and the tags inside it) from the store. Invoked from the
// tree's folder node. Supports multi-selection: additionalNodes is the VS Code
// selected-items array forwarded as the second command argument.
export async function deleteFolder(node: any, additionalNodes?: any[]) {
  const store = getStore();
  const { pruneCovered } = await import("./selection");
  const idOf = (n: any): string | undefined =>
    n?.tour?.id ? n.tour.id.split("::").pop() : n?.step?.id;
  const selected =
    additionalNodes && additionalNodes.length > 0 ? additionalNodes : [node];
  const ids = pruneCovered(
    store,
    selected.map(idOf).filter((x): x is string => !!x)
  );
  if (ids.length === 0) {
    window.showInformationMessage("Code Jump Tags: 找不到该文件夹");
    return;
  }
  await batchDeleteByIds(store, ids);
}

// Restore deleted tags/folders from the recycle bin back to the tree root. The
// bin is a tree-shaped multi-select QuickPick: each trashed folder lists its
// whole subtree (sub-folders + tags, any depth) as indented rows. Checkboxes
// cascade like a file tree — checking a folder checks everything under it, and a
// folder stays checked only while all its children are checked (uncheck them all
// and the folder unchecks itself).
export async function restoreFromTrash() {
  const store = getStore();
  const trash = store.trash ?? [];
  if (trash.length === 0) {
    window.showInformationMessage("Code Jump Tags: 回收站是空的");
    return;
  }

  interface TrashRow extends QuickPickItem {
    node: TreeNode;
    entry: TrashedEntry; // the top-level trash entry this row belongs to
    isEntry: boolean; // true => this row IS the top-level entry
    parentRow?: TrashRow; // the row one level up (undefined for entries)
    depth: number; // 0 for an entry row, increasing downward
  }

  const tagLabel = (note: string) =>
    note.split(/\r?\n/)[0].trim() || "(空注释)";
  const countTags = (node: TreeNode): number =>
    node.type === "tag"
      ? 1
      : node.children.reduce((n, c) => n + countTags(c), 0);

  // Build one row per node (entries + every nested descendant), keeping the
  // parent-row link so the checkbox cascade can walk the hierarchy.
  const rows: TrashRow[] = [];
  const addRow = (
    node: TreeNode,
    entry: TrashedEntry,
    isEntry: boolean,
    parentRow: TrashRow | undefined,
    depth: number
  ) => {
    const prefix = isEntry ? "" : `${"   ".repeat(depth)}↳ `;
    const glyph = node.type === "folder" ? "$(folder)" : "$(bookmark)";
    const title =
      node.type === "folder" ? node.title : tagLabel(node.note);
    let description: string;
    if (node.type === "folder") {
      description = isEntry
        ? `文件夹 · ${countTags(node)} 个标签 · ${relativeTime(entry.deletedAt)}`
        : `子文件夹 · ${countTags(node)} 个标签`;
    } else {
      description = isEntry
        ? `${node.file}:${node.line} · ${relativeTime(entry.deletedAt)}`
        : `${node.file}:${node.line}`;
    }
    const row: TrashRow = {
      node, entry, isEntry, parentRow, depth,
      label: `${prefix}${glyph} ${title}`,
      description
    };
    rows.push(row);
    if (node.type === "folder") {
      for (const child of node.children) {
        addRow(child, entry, false, row, depth + 1);
      }
    }
  };
  for (const entry of trash) addRow(entry.node, entry, true, undefined, 0);

  const childrenOf = (row: TrashRow) => rows.filter(r => r.parentRow === row);
  const descendantsOf = (row: TrashRow): TrashRow[] => {
    const out: TrashRow[] = [];
    const stack = childrenOf(row);
    while (stack.length) {
      const r = stack.pop()!;
      out.push(r);
      stack.push(...childrenOf(r));
    }
    return out;
  };
  // Deepest first so a child folder's state is settled before its parent reads it.
  const folderRowsDeepestFirst = rows
    .filter(r => r.node.type === "folder")
    .sort((a, b) => b.depth - a.depth);

  const qp = window.createQuickPick<TrashRow>();
  qp.items = rows;
  qp.canSelectMany = true;
  qp.placeholder =
    "勾选要恢复的项(恢复到根目录):勾文件夹会连同里面的子文件夹/标签一起勾选";

  let current = new Set<TrashRow>();
  let updating = false;
  qp.onDidChangeSelection(selected => {
    if (updating) return;
    const next = new Set(selected);
    const added = [...next].filter(r => !current.has(r));
    const removed = [...current].filter(r => !next.has(r));

    // Checking/unchecking a folder cascades to its whole subtree.
    const result = new Set(next);
    for (const r of added) descendantsOf(r).forEach(d => result.add(d));
    for (const r of removed) descendantsOf(r).forEach(d => result.delete(d));

    // A folder is checked iff it has children and they're ALL checked.
    for (const folder of folderRowsDeepestFirst) {
      const kids = childrenOf(folder);
      if (kids.length > 0 && kids.every(k => result.has(k))) result.add(folder);
      else result.delete(folder);
    }

    current = result;
    const sameSet =
      result.size === next.size && [...result].every(r => next.has(r));
    if (!sameSet) {
      // Re-writing the selection re-fires this event; the flag + sameSet guard
      // keep it from looping.
      updating = true;
      qp.selectedItems = [...result];
      updating = false;
    }
  });

  const picked = await new Promise<TrashRow[] | undefined>(resolve => {
    qp.onDidAccept(() => resolve([...qp.selectedItems]));
    qp.onDidHide(() => resolve(undefined));
    qp.show();
  });
  qp.dispose();
  if (!picked || picked.length === 0) return;

  // Whole top-level entries restore wholesale; nested picks pull a node out to
  // the root. Sort nested by depth ascending so an ancestor is extracted before
  // its own descendants (the descendant then comes along and is skipped).
  const entries = picked.filter(r => r.isEntry).map(r => r.entry);
  const children = picked
    .filter(r => !r.isEntry)
    .sort((a, b) => a.depth - b.depth)
    .map(r => ({ parent: r.entry, child: r.node }));

  restoreSelection(store, entries, children);
  await saveStore();
  window.setStatusBarMessage("Code Jump Tags: 已从回收站恢复所选项", 2000);
}

const folderIdGen = () =>
  `f_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

export async function newFolder() {
  const title = await window.showInputBox({ prompt: "文件夹名称" });
  if (!title) return;
  createFolder(getStore(), title, folderIdGen);
  await saveStore();
}

// Create a sub-folder inside the right-clicked folder. Folders nest to any
// depth; the tree renders the nesting and findNode/moveNode already recurse.
export async function newSubfolder(node: any) {
  const tourId: string | undefined = node?.tour?.id;
  const folderId = tourId ? tourId.split("::").pop() : undefined;
  const found = folderId ? findNode(getStore(), folderId) : undefined;
  if (!found || found.node.type !== "folder") {
    window.showInformationMessage("Code Jump Tags: 找不到该文件夹");
    return;
  }
  const title = await window.showInputBox({ prompt: "子文件夹名称" });
  if (!title || !title.trim()) return;
  createFolder(getStore(), title.trim(), folderIdGen, folderId);
  await saveStore();
}

// 顺读一个文件夹:深度优先把它整棵子树(含所有子文件夹)的正式标签合成一条 tour,
// 从第一步开始播放。不能编辑(canEditTag=false)。合成分组(待处理/随手)没有真实
// 文件夹,findNode 拿不到,按「找不到」提示返回。
export async function readFolder(node: any) {
  const tourId: string | undefined = node?.tour?.id;
  const folderId = tourId ? tourId.split("::").pop() : undefined;
  const found = folderId ? findNode(getStore(), folderId) : undefined;

  // 合成分组(待处理 / 随手)没有真实文件夹节点,findNode 必然落空 —— 但它们本身
  // 就是一条现成的合成 tour,顺读它们(逐个过一遍失配标签)本来就有意义,所以回退
  // 到 node.tour 而不是报错。
  const tour =
    found && found.node.type === "folder"
      ? folderToDeepTour(found.node, getWorkspaceId())
      : node?.tour;

  if (!tour) {
    window.showInformationMessage(
      "Code Jump Tags: 请在标签树的文件夹上右键使用「顺读此文件夹」"
    );
    return;
  }
  if (tour.steps.length === 0) {
    window.showInformationMessage("Code Jump Tags: 该文件夹下没有标签");
    return;
  }
  // 先收掉当前的 tour。编辑模式开着时 isRecording/isEditing 仍为真,startCodeTour
  // 的非编辑分支不会清它们,于是第一步气泡以 Editing 态渲染(弹出输入框)、而且
  // renderCurrentStep 在 isEditing 下不拼「上一步/下一步」链接。
  if (runtime.activeTour) {
    await endCurrentCodeTour(!isAmbientEditMode());
  }
  const workspaceRoot = workspace.workspaceFolders![0].uri;
  runtime.jumpedTagId = null;
  startCodeTour(tour, 0, workspaceRoot, false, false);
}

// 手动重载 store.json(命令行工具在外部改写标签后的兜底)。loadStore 末尾自带
// rebuildTours,树和装饰层随之刷新。
export async function reloadStore() {
  await loadStore();
  window.setStatusBarMessage("Code Jump Tags: 标签已重新载入", 2000);
}

export function registerLodestarCommands(context: ExtensionContext) {
  // Use the real published id (publisher.name) for tag links, so they keep
  // working through any publisher rename. context.extension exists since VS Code
  // 1.74; on older hosts we keep the literal fallback above.
  const extId = (context as any).extension?.id;
  if (typeof extId === "string" && extId.length > 0) {
    EXTENSION_ID = extId;
  }
  context.subscriptions.push(
    commands.registerCommand(
      `${EXTENSION_NAME}.goto`,
      (file: string, line: number, pattern?: string) =>
        gotoLocation(file, line, pattern)
    ),
    commands.registerCommand(
      `${EXTENSION_NAME}.toggleEditMode`,
      toggleEditMode
    ),
    // Same toggle, separate command id so the view title can show a distinct
    // "exit" icon while editing (a command's icon is fixed, so two ids are the
    // only way to swap the glyph by state).
    commands.registerCommand(
      `${EXTENSION_NAME}.exitEditMode`,
      toggleEditMode
    ),
    commands.registerCommand(`${EXTENSION_NAME}.copyTagLink`, copyTagLink),
    commands.registerCommand(
      `${EXTENSION_NAME}.copyFolderLinks`,
      copyFolderLinks
    ),
    commands.registerCommand(`${EXTENSION_NAME}.renameFolder`, renameFolder),
    commands.registerCommand(`${EXTENSION_NAME}.hideFolderMarkers`, (node: any) =>
      setFolderMarkersHidden(node, true)
    ),
    commands.registerCommand(`${EXTENSION_NAME}.showFolderMarkers`, (node: any) =>
      setFolderMarkersHidden(node, false)
    ),
    commands.registerCommand(`${EXTENSION_NAME}.hideMarkers`, () =>
      setAllMarkersHidden(true)
    ),
    commands.registerCommand(`${EXTENSION_NAME}.showMarkers`, () =>
      setAllMarkersHidden(false)
    ),
    commands.registerCommand(`${EXTENSION_NAME}.renameTag`, renameTag),
    commands.registerCommand(`${EXTENSION_NAME}.editNote`, editNote),
    commands.registerCommand(`${EXTENSION_NAME}.saveTagEdit`, saveTagEdit),
    commands.registerCommand(`${EXTENSION_NAME}.cancelTagEdit`, cancelTagEdit),
    commands.registerCommand(
      `${EXTENSION_NAME}.deleteFromEditor`,
      deleteFromEditor
    ),
    commands.registerCommand(
      `${EXTENSION_NAME}.notePositionAbove`,
      toggleNotePosition
    ),
    commands.registerCommand(
      `${EXTENSION_NAME}.notePositionEnd`,
      toggleNotePosition
    ),
    commands.registerCommand(`${EXTENSION_NAME}.deleteFolder`, deleteFolder),
    commands.registerCommand(
      `${EXTENSION_NAME}.restoreFromTrash`,
      restoreFromTrash
    ),
    commands.registerCommand(`${EXTENSION_NAME}.newFolder`, newFolder),
    commands.registerCommand(`${EXTENSION_NAME}.newSubfolder`, newSubfolder),
    commands.registerCommand(`${EXTENSION_NAME}.cutTag`, cutTag),
    commands.registerCommand(`${EXTENSION_NAME}.pasteTagHere`, pasteTagHere),
    commands.registerCommand(
      `${EXTENSION_NAME}.moveTagToCursor`,
      moveTagToCursor
    ),
    commands.registerCommand(`${EXTENSION_NAME}.cancelMoveTag`, cancelMoveTag),
    commands.registerCommand(`${EXTENSION_NAME}.undoMove`, undoMove),
    commands.registerCommand(`${EXTENSION_NAME}.redoMove`, redoMove),
    commands.registerCommand(`${EXTENSION_NAME}.undoTagMove`, undoTagMove),
    commands.registerCommand(`${EXTENSION_NAME}.promoteToOriginal`, promoteToOriginal),
    commands.registerCommand(`${EXTENSION_NAME}.recheckCurrentFile`, recheckCurrentFile),
    commands.registerCommand(`${EXTENSION_NAME}.readFolder`, readFolder),
    commands.registerCommand(`${EXTENSION_NAME}.reloadStore`, reloadStore)
  );
}
