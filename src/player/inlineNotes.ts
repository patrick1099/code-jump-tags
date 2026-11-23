// 私记编辑器胶水层：光标进出整条行注释或完整块注释。把事件翻译成：
//   折叠 = 创建/归并一条 inline TagNode + 把 buffer 剥回干净代码 + 存盘；
//   展开 = 把 note 文本按 marker 注回 buffer（不动 sidecar）。
//
// 这是本特性里唯一 import `vscode` 的地方。所有纯逻辑（解析/剥离/展开/marker 拼装）
// 都住在 `lodestar/inlineNote.ts`（Task 1），这里只做「事件 -> 纯函数 -> 编辑器/存储」的
// 编排，绝不在此重新实现解析。
//
// 身份锚永不含 marker：写进 `original`/`text`/`pattern` 的一律是剥净后的代码
// （`parsed.code`），marker 只落在 `inlineMarker`（仅供回展）。

import * as vscode from "vscode";
import { ensureCommentLanguage } from "../lodestar/commentRanges";
export async function ensureDocumentComments(doc: vscode.TextDocument): Promise<boolean> {
  if (!inlineConfig().enabled) return true;
  const raw = doc.getText();
  const candidate = markersForDocument(doc).some(marker => raw.includes(marker));
  const root = vscode.workspace.workspaceFolders?.[0];
  const file = root ? getRelativePath(root.uri.path, doc.uri.path) : undefined;
  const hasStored = (nodes: TreeNode[]): boolean => nodes.some(node => node.type === "folder" ? hasStored(node.children) : node.file === file && !!node.inline);
  // Ordinary files without private content need no WASM or parser allocation.
  if (!candidate && !hasStored(getStore().tree)) return true;
  return ensureCommentLanguage(commentLanguageForDocument(doc));
}
import { EXTENSION_NAME } from "../constants";
import { getStore, saveStore } from "../lodestar/persistence";
import {
  addTag,
  findInlineTagByLocation,
  findNode,
  getOrCreateInbox,
  newFolderId,
  removeToTrash,
  setInline,
  LineEdit
} from "../lodestar/tree";
import { lineAnchorText, linePattern } from "../lodestar/relocate";
import {
  inlineNoteSpans,
  InlineNoteSpan,
  inlineTagsAt,
  inlineGapColumn,
  inlineGapForSpan,
  inlineNoteAnchor,
  followInlineNoteRows,
  fullMarkers,
  stripInlineNotesFromText,
  toInlineText
} from "../lodestar/inlineNote";
import { removeSuspects } from "../lodestar/suspect";
import { DEFAULT_EXCLUDE, isExcluded } from "../lodestar/exclude";

// 排除名单也现读，跟着用户设置走（同 inlineConfig）。
export function excludePatterns(): string[] {
  return vscode.workspace
    .getConfiguration("codeJumpTags")
    .get<string[]>("exclude", DEFAULT_EXCLUDE);
}
import { TagNode, TreeNode } from "../lodestar/types";
import { getRelativePath } from "../utils";

// ── 配置 ────────────────────────────────────────────────────────────────────

interface InlineConfig {
  enabled: boolean;
  markers: string[];
}

// 每次现读，跟着用户设置走（与 decorator 读 getConfiguration 的做法一致）。
function inlineConfig(): InlineConfig {
  const cfg = vscode.workspace.getConfiguration("codeJumpTags");
  return {
    enabled: cfg.get<boolean>("inlineNote.enabled", true),
    markers: cfg.get<string[]>("inlineNote.markers", ["me:"])
  };
}

function commentLanguageForDocument(doc: vscode.TextDocument): string {
  if (doc.languageId !== "sql") return doc.languageId;
  return vscode.workspace.getConfiguration("codeJumpTags").get<string>("inlineNote.sqlDialect", "off") === "sqlite"
    ? "sqlite" : "sql";
}

// ── 要点 1：完整 marker 来源 ─────────────────────────────────────────────────
//
// VS Code 没有同步公开 API 直接取语言的 `comments.lineComment`，一张小表足够覆盖
// 主流语言，查不到退回 "//"，后续可扩展。
const LINE_COMMENTS: Record<string, string> = {
  // // 家族
  javascript: "//",
  javascriptreact: "//",
  typescript: "//",
  typescriptreact: "//",
  c: "//",
  cpp: "//",
  csharp: "//",
  java: "//",
  go: "//",
  rust: "//",
  php: "//",
  swift: "//",
  kotlin: "//",
  scala: "//",
  dart: "//",
  json: "//",
  jsonc: "//",
  // # 家族
  python: "#",
  shellscript: "#",
  bash: "#",
  ruby: "#",
  perl: "#",
  yaml: "#",
  toml: "#",
  makefile: "#",
  dockerfile: "#",
  r: "#",
  coffeescript: "#",
  powershell: "#",
  // -- 家族
  lua: "--",
  sql: "--",
  haskell: "--"
};

export function lineCommentFor(languageId: string): string {
  return LINE_COMMENTS[languageId] ?? "//";
}

export function markersForDocument(doc: vscode.TextDocument): string[] {
  const tokens = inlineConfig().markers;
  const line = fullMarkers(lineCommentFor(doc.languageId), tokens);
  const blocks = commentLanguageForDocument(doc) === "sqlite" || /^(javascript|javascriptreact|typescript|typescriptreact|c|cpp|csharp|java|go|rust|php|swift|kotlin|scala|dart|json|jsonc|css|scss|less)$/.test(doc.languageId);
  const markers = blocks ? line.concat(fullMarkers("/*", tokens)) : line;
  // Stored markers remain parseable after a configuration change, so expanding an
  // existing note cannot strand its raw text in the source buffer.
  const root = vscode.workspace.workspaceFolders?.[0];
  const file = root ? getRelativePath(root.uri.path, doc.uri.path) : undefined;
  const collect = (nodes: TreeNode[]) => {
    for (const node of nodes) {
      if (node.type === "folder") collect(node.children);
      else if (node.file === file && node.inline && node.inlineMarker) markers.push(node.inlineMarker);
    }
  };
  collect(getStore().tree);
  return [...new Set(markers)];
}

// Every editor path must carry the document language; unknown grammar cannot
// inherit C/JS literal assumptions just because its marker spelling is the same.
function documentSpans(
  doc: vscode.TextDocument, text: string, markers: string[], includeUnfinished = false,
  onBlocked?: (offset: number) => void
) {
  return inlineNoteSpans(text, markers, includeUnfinished, onBlocked, commentLanguageForDocument(doc));
}

// 「归一化文本」：把文档里所有展开态的 marker 尾巴剥掉后的全文，行数不变。
//
// 任何要拿去做锚匹配的文件文本都必须走这里，否则一条正在展开的行会让该行上的所有
// 标签（含同行并存的正式标签）被判成失配 —— 身份锚存的是剥净的代码，而 buffer 此刻
// 带着 `//me: 私记`。功能关闭时原样返回：没人会注入 marker，也就无需剥。
export function canonicalText(doc: vscode.TextDocument, text?: string): string {
  const raw = text ?? doc.getText();
  if (!inlineConfig().enabled) return raw;
  return stripInlineNotesFromText(raw, markersForDocument(doc), commentLanguageForDocument(doc));
}

// Anchor refresh must not copy unclassified private text into formal metadata.
export function reliableCanonicalText(doc: vscode.TextDocument, raw = doc.getText()): boolean {
  const markers = markersForDocument(doc);
  if (!inlineConfig().enabled || !markers.some(marker => raw.includes(marker))) return true;
  let reliable = true;
  documentSpans(doc, raw, markers, false, () => { reliable = false; });
  return reliable;
}

// 删除一条随手私记：连同它在可疑注册表里的残留一起清掉。走回收站（与树上的删除
// 同一条路），所以误删可从「回收站」里捞回来。
async function deleteInlineTag(tagId: string): Promise<void> {
  removeToTrash(getStore(), tagId);
  removeSuspects([tagId]);
  await saveStore();
}

// ── 要点 5：re-entrancy 防抖 ─────────────────────────────────────────────────
//
// `collapseLine`/`expandLine` 里的 `editor.edit` 会回头触发 `onDidChangeTextDocument`
// （decorator.ts 的 trackLineShifts）与可能的 selection 事件。模块级 `busy` 在进入
// edit 前置位、`finally` 复位；所有事件回调开头 `if (busy) return;`，避免自触发递归。
// 计数而非布尔：折叠/展开会嵌套在 handleCursor 的临界区里，布尔的 finally 会在内层
// 提前把闸放掉。
let busyDepth = 0;
let bufferEditDepth = 0;
const isBusy = (): boolean => busyDepth > 0;

// ── 串行闸 ───────────────────────────────────────────────────────────────────
//
// selection / active-editor 回调都是 fire-and-forget 的，VS Code 不会等上一个跑完再
// 投递下一个。而 `collapseLine` 末尾的 `await saveStore()` 是个 busy 已复位的窗口——
// 第二个事件能在此挤进来，对同一行再折叠/再展开一次：marker 被重新注回刚剥净的行，
// 或刚建好的标签被当成「用户删了」删掉。所有会改 buffer / store 的路径统一排队。
let queue: Promise<unknown> = Promise.resolve();
function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

// per-editor 的「当前展开行」，键用 document uri（editor 对象本身是易变的）。
// 它同时是「这一行的 marker 是我们注进去的」这一事实的唯一记录——删除手势要靠它
// 区分「用户把私记删了」和「这行本来就没 marker」。
interface NoteBinding { start: number; tagId: string; deleted?: boolean; }
const noteBindings = new Map<string, NoteBinding[]>();
// An inserted marker may precede the old marker inside the SAME grammar line
// comment. Only a unique live binding whose original marker still exists in
// that span can retain identity. Never recover by anchor/body, across blocks,
// or by combining multiple existing bindings.
function bindingsForSpan(doc: vscode.TextDocument, span: InlineNoteSpan, bindings: NoteBinding[]): NoteBinding[] {
  const raw = doc.getText();
  return bindings.filter(binding => {
    if (binding.deleted) return false;
    if (binding.start === span.start) return true;
    if (span.marker.startsWith("/*") || binding.start <= span.start || binding.start >= span.end) return false;
    const found = findNode(getStore(), binding.tagId);
    const marker = found?.node.type === "tag" && found.node.inline ? found.node.inlineMarker : undefined;
    return !!marker && !marker.startsWith("/*") && raw.startsWith(marker, binding.start);
  });
}
function uniqueSpanBinding(doc: vscode.TextDocument, span: InlineNoteSpan, bindings: NoteBinding[]): NoteBinding | undefined {
  const candidates = bindingsForSpan(doc, span, bindings);
  return candidates.length === 1 ? candidates[0] : undefined;
}

// Presentation only: never infer editing identity from a shared code row or body.
// A span must still exist in the current buffer and own a unique live binding.
export function expandedInlineNoteIds(doc: vscode.TextDocument): Set<string> {
  const result = new Set<string>();
  if (doc.isClosed || !inlineConfig().enabled) return result;
  const bindings = noteBindings.get(doc.uri.toString()) ?? [];
  if (!bindings.length) return result;
  for (const span of documentSpans(doc, doc.getText(), markersForDocument(doc), true)) {
    const binding = uniqueSpanBinding(doc, span, bindings);
    if (binding) result.add(binding.tagId);
  }
  return result;
}

const presentationListeners = new Set<(doc: vscode.TextDocument) => void>();
export function onInlineNotePresentationChange(listener: (doc: vscode.TextDocument) => void): { dispose(): void } {
  presentationListeners.add(listener);
  return { dispose: () => { presentationListeners.delete(listener); } };
}
function refreshInlineNotePresentation(doc: vscode.TextDocument): void {
  if (doc.isClosed) return;
  for (const listener of presentationListeners) listener(doc);
}

const expandedLines = new Map<string, { line: number; bindings?: NoteBinding[] } | null>();
// Leaving an exclusive block can land on its code anchor. Keep it collapsed until
// the cursor actually leaves and re-enters that code row.
const collapsedAnchors = new Map<string, number>();
// Abort multi-edit scans when a user/external edit changes the snapshot.
const externalEdits = new Map<string, number>();
function cursorTouches(editor: vscode.TextEditor, start: number, end: number): boolean {
  return editor.selections.some(s => s.start.line <= end && s.end.line >= start);
}

// 工作区相对路径：取法与 recorder/commands.ts 建 tag 时完全一致
// （getRelativePath(workspaceFolders[0].uri.path, doc.uri.path)）。
function relFileFor(editor: vscode.TextEditor): string | undefined {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) return undefined;
  return getRelativePath(folders[0].uri.path, editor.document.uri.path);
}

// 只在真实磁盘文件上工作：相对路径锚只对 file scheme 有意义。并且跳过排除名单——
// 尤其是扩展自己的 `.code-jump-tags/`：store.json 里存着 note 文本，被当普通文件扫描
// 时其中的 marker 会被折叠、反过来改写 store.json。
function isLiveEditor(editor: vscode.TextEditor): boolean {
  return !editor.document.isClosed && vscode.window.visibleTextEditors.includes(editor);
}
function closedEditorRejection(editor: vscode.TextEditor, error: unknown): boolean {
  return !isLiveEditor(editor) && error instanceof Error &&
    /TextEditor#edit not possible on closed editors|Illegal argument: TextEditor/.test(error.message);
}

function isEligible(editor: vscode.TextEditor): boolean {
  if (!isLiveEditor(editor)) return false;
  if (editor.document.uri.scheme !== "file") return false;
  const file = relFileFor(editor);
  if (file === undefined) return false;
  return !isExcluded(file, excludePatterns());
}

// Structural expansion/collapse must move every tag synchronously. Otherwise the
// asynchronous generic tracker can resume after collapse has already reset a
// private tag's anchor and apply the same row delta a second time.
export function trackInlineNoteEdit(e: vscode.TextDocumentChangeEvent): boolean {
  if (!bufferEditDepth) return false;
  const root = vscode.workspace.workspaceFolders?.[0];
  if (!root) return true;
  const file = getRelativePath(root.uri.path, e.document.uri.path);
  const edits: LineEdit[] = e.contentChanges.map(c => ({
    start: c.range.start.line, end: c.range.end.line, endChar: c.range.end.character,
    delta: (c.text.match(/\n/g)?.length ?? 0) - (c.range.end.line - c.range.start.line)
  }));
  followInlineNoteRows(getStore().tree, file, canonicalText(e.document), edits);
  return true;
}

// ── 要点 2：折叠 ─────────────────────────────────────────────────────────────
//
// 光标离开整个私记范围时：解析完整块，upsert 一条 inline tag，
// 再把 buffer 剥回干净代码并存盘。
export async function collapseLine(editor: vscode.TextEditor, line0: number, wasExpanded = false, tagId?: string, startOffset?: number): Promise<string | undefined> {
  const doc = editor.document;
  if (!await ensureDocumentComments(doc) || !isLiveEditor(editor)) return;
  const raw = doc.getText();
  let blockedFrom: number | undefined;
  const allSpans = documentSpans(doc, raw, markersForDocument(doc), false, offset => { blockedFrom = offset; });
  const span = allSpans.find(s => startOffset === undefined ? s.startLine === line0 : s.start === startOffset);
  const file = relFileFor(editor);
  if (file === undefined) return;
  const key = doc.uri.toString();
  const liveBindings = span ? bindingsForSpan(doc, span, noteBindings.get(key) ?? []) : [];
  if (liveBindings.length > 1) return; // ambiguous joined comments: preserve all
  tagId = tagId ?? liveBindings[0]?.tagId;
  const found = tagId ? findNode(getStore(), tagId) : undefined;
  // A shared code anchor is not an editing identity. Only an explicit binding
  // created by expansion may update an existing note; new comments always add.
  const existing = found?.node.type === "tag" && found.node.inline && found.node.file === file ? found.node : undefined;
  if (!span) {
    // Unknown syntax is not a deletion gesture. Leave both source and stored
    // private notes intact until a safe parse becomes available.
    if (blockedFrom !== undefined && (startOffset === undefined ? line0 >= doc.positionAt(blockedFrom).line : startOffset >= blockedFrom)) return;
    if (documentSpans(doc, raw, markersForDocument(doc), true).some(s => s.startLine === line0)) return;
    if (wasExpanded && existing && (noteBindings.get(key) ?? []).some(binding => binding.tagId === existing.id)) {
      await deleteInlineTag(existing.id);
    }
    return;
  }
  const gap = inlineGapForSpan(raw, allSpans, span);
  const anchor = inlineNoteAnchor(canonicalText(doc, raw), span);
  const placement = anchor.placement;
  const joinedNotes = gap && span.endLine > span.startLine
    ? inlineTagsAt(getStore().tree, file, span.endLine + 1)
      .filter(tag => inlineGapColumn(gap.left + gap.right, tag.inlineGap) !== undefined)
    : [];
  const anchorOffset = doc.offsetAt(new vscode.Position(anchor.line, 0));
  const cursorOffset = doc.offsetAt(editor.selection.active);
  const afterRemoval = (offset: number) => offset >= span.removeEnd
    ? offset - (span.removeEnd - span.removeStart) : Math.min(offset, span.removeStart);
  const range = new vscode.Range(doc.positionAt(span.removeStart), doc.positionAt(span.removeEnd));
  busyDepth++;
  bufferEditDepth++;
  let ok = false;
  try {
    ok = await editor.edit(b => b.delete(range), { undoStopBefore: false, undoStopAfter: false });
  } catch (error) {
    // Closing/replacing the editor can race the edit RPC after the live check.
    // Cancel that specific lifecycle rejection, but surface unrelated errors.
    if (!closedEditorRejection(editor, error)) throw error;
    return;
  } finally { bufferEditDepth--; busyDepth--; }
  if (!ok) return;
  if (tagId) noteBindings.set(key, (noteBindings.get(key) ?? []).filter(b => b.tagId !== tagId));
  refreshInlineNotePresentation(doc);
  if (!span.note.trim()) {
    if (existing) await deleteInlineTag(existing.id);
    return;
  }
  const anchor0 = doc.positionAt(afterRemoval(anchorOffset)).line;
  for (const tag of joinedNotes) tag.line = anchor0 + 1;
  // Suppress only the landing caused by this edit, before persistence yields to user input.
  if (span.standalone && doc.positionAt(afterRemoval(cursorOffset)).line === anchor0) {
    collapsedAnchors.set(key, anchor0);
  }
  const code = gap ? gap.left + gap.right : canonicalText(doc).split(/\r?\n/)[anchor0];
  const anchorText = lineAnchorText(code);
  const pattern = linePattern(code);
  const metadata = {
    note: span.note, text: anchorText, pattern, inlineMarker: span.marker,
    inlinePlacement: placement,
    inlineGap: gap,
    inlineOrder: span.start,
    inlineIndent: placement ? span.indent : undefined,
    line: anchor0 + 1
  };
  let collapsedId = existing?.id;
  if (existing) Object.assign(existing, metadata);
  else {
    const tag: TagNode = {
      type: "tag", id: `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      file, original: anchorText, createdAt: new Date().toISOString(), inline: true,
      notePosition: "end", ...metadata
    };
    addTag(getStore(), tag, getOrCreateInbox(getStore(), newFolderId).id);
    collapsedId = tag.id;
  }
  await saveStore();
  return collapsedId;
}

export async function expandLine(editor: vscode.TextEditor, line0: number): Promise<NoteBinding[]> {
  const doc = editor.document;
  if (!await ensureDocumentComments(doc) || !isLiveEditor(editor)) return [];
  if (line0 < 0 || line0 >= doc.lineCount) return [];
  const file = relFileFor(editor);
  if (file === undefined) return [];
  const markers = markersForDocument(doc);
  const tags = inlineTagsAt(getStore().tree, file, line0 + 1);
  let blockedFrom: number | undefined;
  const editingSpans = documentSpans(doc, doc.getText(), markers, true, offset => { blockedFrom = offset; });
  // A failed parse must not inject another copy into the uncertain source either.
  if (blockedFrom !== undefined && line0 >= doc.positionAt(blockedFrom).line) return [];
  if (!tags.length || editingSpans.some(s => s.startLine <= line0 && s.endLine >= line0)) return [];
  const eol = doc.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  const lineText = doc.lineAt(line0).text;
  const items = tags.map(tag => {
    const marker = tag.inlineMarker ?? markers[0];
    const body = tag.note.replace(/\r?\n/g, eol);
    const column = marker?.startsWith("/*") ? inlineGapColumn(lineText, tag.inlineGap) : undefined;
    return { tag, marker, column, text: marker?.startsWith("/*") ? `${marker}${body}*/` : `${marker} ${body}` };
  });
  // A multi-line body cannot be encoded as a single line comment. Preserve it in
  // storage instead of injecting text that the next collapse would truncate.
  if (items.some(i => !i.marker || (!i.marker.startsWith("/*") && /[\r\n]/.test(i.tag.note)))) return [];
  let text: string;
  let prefix = "";
  const positioned = items.flatMap(item => item.column === undefined ? [] : [{ ...item, column: item.column }])
    .sort((a, b) => a.column - b.column);
  let ordered = items;
  if (positioned.length) {
    const separate = items.filter(item => item.column === undefined);
    const indent = lineText.match(/^[\t ]*/)![0];
    prefix = separate.map(item => (item.tag.inlineIndent ?? indent) + item.text + eol).join("");
    const pieces = [prefix];
    let start = 0;
    for (const item of positioned) {
      pieces.push(lineText.slice(start, item.column), item.text);
      start = item.column;
    }
    pieces.push(lineText.slice(start));
    text = pieces.join("");
    ordered = [...separate, ...positioned];
  } else if (items.length > 1) {
    // Separate comment rows avoid one line-comment swallowing a later marker.
    text = items.map(i => `${i.tag.inlineIndent ?? lineText.match(/^[\t ]*/)![0]}${i.text}${eol}`).join("") + lineText;
  } else {
    const { tag, marker } = items[0];
    if (tag.note && lineText.includes(tag.note)) return [];
    text = tag.inlinePlacement === "before" ? `${tag.inlineIndent ?? ""}${items[0].text}${eol}${lineText}`
      : tag.inlinePlacement === "after" ? `${lineText}${eol}${tag.inlineIndent ?? ""}${items[0].text}`
      : toInlineText(lineText, tag.note.replace(/\r?\n/g, eol), marker);
  }
  // Expansion must produce text the same policy can safely read back. Never
  // inject a stored body that would be rejected or truncated on the next fold.
  const replacementStart = doc.offsetAt(new vscode.Position(line0, 0));
  const replacementEnd = doc.offsetAt(doc.lineAt(line0).range.end);
  const raw = doc.getText();
  const plannedSource = raw.slice(0, replacementStart) + text + raw.slice(replacementEnd);
  const plannedSpans = documentSpans(doc, plannedSource, markers).filter(s => s.start >= replacementStart && s.end <= replacementStart + text.length);
  if (plannedSpans.length !== ordered.length || plannedSpans.some((span, index) =>
      span.marker !== ordered[index].marker || span.note !== ordered[index].tag.note.replace(/\r?\n/g, eol))) return [];
  if (positioned.length) {
    let clean = text;
    for (const span of [...plannedSpans].reverse()) {
      const start = span.removeStart - replacementStart;
      const end = span.removeEnd - replacementStart;
      if (start < 0 || end > text.length) return [];
      clean = clean.slice(0, start) + clean.slice(end);
    }
    if (clean !== lineText) return [];
  }
  busyDepth++;
  bufferEditDepth++;
  let ok = false;
  try {
    ok = await editor.edit(b => b.replace(doc.lineAt(line0).range, text), { undoStopBefore: false, undoStopAfter: false });
  } catch (error) {
    if (!closedEditorRejection(editor, error)) throw error;
    return [];
  } finally { bufferEditDepth--; busyDepth--; }
  if (!ok) return [];
  // Replacing the code row with a prefix of comment rows has endChar > 0, so
  // the generic row-delta rule cannot infer where code moved within that edit.
  if (!positioned.length && (items.length > 1 || items[0].tag.inlinePlacement === "before")) {
    prefix = text.slice(0, text.length - lineText.length);
  }
  const codeLine = line0 + (prefix.match(/\n/g)?.length ?? 0) + 1;
  for (const item of items) {
    item.tag.line = codeLine;
    if (prefix && item.column === undefined) item.tag.inlinePlacement = "before";
  }
  const bindings = plannedSpans.map((span, index) => ({ start: span.start, tagId: ordered[index].tag.id }));
  const key = doc.uri.toString();
  const ids = new Set(bindings.map(b => b.tagId));
  noteBindings.set(key, [...(noteBindings.get(key) ?? []).filter(b => !ids.has(b.tagId)), ...bindings]);
  // Document-change observers can repaint before edit() resolves and bindings exist.
  refreshInlineNotePresentation(doc);
  return bindings;
}

// ── 要点 4：触发器 onDidChangeTextEditorSelection ────────────────────────────
//
// 维护 per-editor 的「当前展开行」expandedLine：
//   - 光标离开展开行 → 折叠它，清空 expandedLine；
//   - 光标进入一条有 inline tag 且不含 marker 的行 → 展开它，记成 expandedLine；
//   - 光标在一条含 marker 但没 tag 的行（用户刚敲的）→ 不立即折叠（人还在打字），
//     只把它记成 expandedLine，等光标离开时由第一条分支折叠。
async function onSelectionChange(
  e: vscode.TextEditorSelectionChangeEvent
): Promise<void> {
  // Ignore selection shifts caused by our own buffer edit, not real cursor
  // changes while a serialized scan/collapse is awaiting persistence. Dropping
  // the latter loses the only event that says the user left a private block.
  if (bufferEditDepth > 0) return;
  if (!inlineConfig().enabled) return; // 整层短路

  const editor = e.textEditor;
  if (!isEligible(editor)) return;
  if (e.selections.length === 0) return;

  // 排队执行。事件里带的 selection 到临界区时可能已经过期（用户还在动光标），
  // 所以 handleCursor 里一律现读 editor.selection，不用事件负载。
  await serialize(() => handleCursor(editor));
}

async function handleCursor(editor: vscode.TextEditor): Promise<void> {
  if (!isEligible(editor)) return;
  if (!await ensureDocumentComments(editor.document) || !isEligible(editor)) return;
  busyDepth++;
  try {
    const doc = editor.document;
    const key = doc.uri.toString();
    let cur0 = editor.selection.active.line;
    if (collapsedAnchors.get(key) === cur0) return;
    collapsedAnchors.delete(key);
    const prev = expandedLines.get(key);
    const epoch = externalEdits.get(key);
    let blocked = false;
    let spans = documentSpans(doc, doc.getText(), markersForDocument(doc), true, () => { blocked = true; });
    // Retain runtime bindings while the user edits an incomplete construct.
    if (blocked) return;
    const boundSpans = prev?.bindings?.length ? spans.filter(s => bindingsForSpan(doc, s, prev.bindings!).length > 0) : [];
    const previousSpans = prev ? spans.filter(s => boundSpans.length
      ? boundSpans.some(bound => s.startLine <= bound.endLine && s.endLine >= bound.startLine)
      : s.startLine === prev.line) : [];
    if (prev && (previousSpans.length ? previousSpans.some(s => cursorTouches(editor, s.startLine, s.endLine)) : cur0 === prev.line)) return;
    if (prev) {
      expandedLines.set(key, null);
      if (prev.bindings?.length) {
        const tasks = previousSpans.map(span => ({ start: span.start, tagId: uniqueSpanBinding(doc, span, prev.bindings!)?.tagId }));
        for (const binding of prev.bindings.filter(b => b.deleted)) {
          await deleteInlineTag(binding.tagId);
          noteBindings.set(key, (noteBindings.get(key) ?? []).filter(b => b.tagId !== binding.tagId));
        }
        for (const task of tasks.sort((a, b) => b.start - a.start)) {
          if (!isLiveEditor(editor) || externalEdits.get(key) !== epoch) return;
          await collapseLine(editor, doc.positionAt(task.start).line, true, task.tagId, task.start);
        }
      } else {
        for (const span of previousSpans.reverse()) {
          if (!isLiveEditor(editor) || externalEdits.get(key) !== epoch) return;
          await collapseLine(editor, span.startLine, true, undefined, span.start);
        }
      }
    }
    if (!isLiveEditor(editor) || externalEdits.get(key) !== epoch) return;
    // Pasted/completed notes can sit outside the last tracked span, including
    // when another note WAS tracked. After handling that span, reconcile all
    // remaining complete off-cursor notes using their explicit bindings only.
    // The scan still protects every selection and rejects uncertain syntax.
    await scanCompletedNotes(editor, false);
    if (!isLiveEditor(editor) || externalEdits.get(key) !== epoch) return;
    cur0 = editor.selection.active.line;
    spans = documentSpans(doc, doc.getText(), markersForDocument(doc), true);
    const active = spans.find(s => cur0 >= s.startLine && cur0 <= s.endLine);
    if (active) {
      expandedLines.set(key, { line: active.startLine });
      return;
    }
    const file = relFileFor(editor);
    const tag = file === undefined ? undefined : findInlineTagByLocation(getStore(), file, cur0 + 1);
    if (!tag) { expandedLines.set(key, null); return; }
    if (collapsedAnchors.get(key) === cur0) return;
    const bindings = await expandLine(editor, cur0);
    expandedLines.set(key, bindings.length ? { line: doc.positionAt(bindings[0].start).line, bindings } : null);
  } finally { busyDepth--; }
}

// ── 要点 7：扫残留兜底 ────────────────────────────────────────────────────────
//
// 堵「光标停在展开行时被 autosave/提交」的漏：selection 触发器只在光标离开一行时
// 折叠它，若那次离开被跳过（例如切换到别的编辑器/文件，没经过同文档内的 selection
// 事件），marker 文本连同私密 note 就可能原样留在 buffer 里被存盘/提交。这里在编辑
// 器变为 active 时，把整份文档过一遍：任何命中 marker 的行都折叠掉，兜住上述漏洞。
//
// 从后往前遍历完整私记块，删除整行时不会打乱前面块的行号。跳过光标所在块——那里
// 可能是用户正在敲的 note，被吞掉会打断输入（同 onSelectionChange 的「待折叠」语义）。
export async function rescanDocument(editor: vscode.TextEditor): Promise<void> {
  if (isBusy()) return; // 有折叠/展开 edit 正在进行，避免重入
  if (!isEligible(editor)) return;
  if (!inlineConfig().enabled) return;

  if (!await ensureDocumentComments(editor.document)) return;

  await serialize(async () => {
    busyDepth++;
    try { await scanCompletedNotes(editor, true); }
    finally { busyDepth--; }
  });
}

// Caller owns the serialized critical section. Live input cannot reclaim an
// unbound note by content: identical notes on one anchor can be independent.
// Only the explicit reopen/rescan path may recover an exact saved expansion.
async function scanCompletedNotes(editor: vscode.TextEditor, recoverUnbound: boolean): Promise<string | undefined> {
  if (!isEligible(editor)) return;
  const doc = editor.document;
  const key = doc.uri.toString();
  const epoch = externalEdits.get(key);
  const markers = markersForDocument(doc);

  // A saved expanded buffer can be reopened without runtime bindings. Reclaim
  // only an exact body+marker+anchor from the pre-scan snapshot, at most once.
  // Newly created tags and tags already bound to live comments are excluded.
  const file = relFileFor(editor)!;
  const candidates = (nodes: TreeNode[]): TagNode[] => nodes.flatMap(node => node.type === "folder" ? candidates(node.children) : node.inline && node.file === file ? [node] : []);
  const snapshot = candidates(getStore().tree);
  const claimed = new Set((noteBindings.get(key) ?? []).map(b => b.tagId));
  let lastCollapsedId: string | undefined;
  const spans = documentSpans(doc, doc.getText(), markers);
  // A clean reopened document can already contain the note under the cursor.
  // Recover only a one-to-one match before the scan skips editable spans.
  if (recoverUnbound && !doc.isDirty && snapshot.length && spans.some(s => cursorTouches(editor, s.startLine, s.endLine))) {
    const canonical = canonicalText(doc);
    const rows = canonical.split(/\r?\n/);
    const recovered: NoteBinding[] = [];
    for (const span of spans) {
      if (!cursorTouches(editor, span.startLine, span.endLine)) continue;
      const line = inlineNoteAnchor(canonical, span).line;
      if (spans.some(other => other !== span && other.marker === span.marker && other.note === span.note &&
        inlineNoteAnchor(canonical, other).line === line)) continue;
      const gap = inlineGapForSpan(doc.getText(), spans, span);
      const anchorText = lineAnchorText(gap ? gap.left + gap.right : rows[line]);
      const matches = snapshot.filter(tag => tag.line === line + 1 && tag.text === anchorText &&
        (!tag.inlineGap || (gap && tag.inlineGap.left === gap.left && tag.inlineGap.right === gap.right)) &&
        tag.note === span.note && (tag.inlineMarker ?? markers[0]) === span.marker);
      if (matches.length === 1 && !claimed.has(matches[0].id)) {
        recovered.push({ start: span.start, tagId: matches[0].id });
        claimed.add(matches[0].id);
      }
    }
    if (recovered.length) {
      noteBindings.set(key, [...(noteBindings.get(key) ?? []), ...recovered]);
      const state = expandedLines.get(key);
      expandedLines.set(key, { line: doc.positionAt(recovered[0].start).line, bindings: [...(state?.bindings ?? []), ...recovered] });
      refreshInlineNotePresentation(doc);
    }
  }
  for (const span of spans.reverse()) {
    if (!isLiveEditor(editor) || externalEdits.get(key) !== epoch) return;
    const state = expandedLines.get(key);
    if (cursorTouches(editor, span.startLine, span.endLine)) {
      if (!state) expandedLines.set(key, { line: span.startLine });
      continue;
    }
    const binding = uniqueSpanBinding(doc, span, noteBindings.get(key) ?? []);
    const currentSpan = documentSpans(doc, doc.getText(), markers).find(s => s.start === span.start);
    const anchor = currentSpan && inlineNoteAnchor(canonicalText(doc), currentSpan);
    const recovered = recoverUnbound && !binding && currentSpan && anchor ? snapshot.find(tag => !claimed.has(tag.id) && tag.line === anchor.line + 1 && tag.note === currentSpan.note && (tag.inlineMarker ?? markers[0]) === currentSpan.marker) : undefined;
    const tagId = binding?.tagId ?? recovered?.id;
    if (tagId) claimed.add(tagId);
    lastCollapsedId = await collapseLine(editor, span.startLine, false, tagId, span.start) ?? lastCollapsedId;
    if (binding && state?.bindings) state.bindings = state.bindings.filter(b => b !== binding);
    if (expandedLines.get(key)?.line === span.startLine && !state?.bindings?.length) expandedLines.set(key, null);
  }
  return lastCollapsedId;
}

// ── 提权 / 降格命令 ───────────────────────────────────────────────────────────
//
// 与仓库其它树右键命令（见 lodestar/commands.ts 的 tagIdOf）同一套参数约定：命令
// 参数要么是裸 tagId 字符串，要么是带 `.tagLink.id` / `.tagId` 的树节点对象。
function tagIdOf(arg: string | any): string | undefined {
  if (typeof arg === "string") return arg;
  return arg?.tagLink?.id ?? arg?.tagId;
}

// 「提权为标签」：随手 note → 正式标签（setInline 清 inline/inlineMarker）。
// package.json 里这条命令的右键菜单挂在所有 `codeJumpTags.tag` 行上 —— 现有 when
// 词汇没法单独圈出「随手 note 行」（随手 note 只出现在 __inline__ 合成分组里，树
// 节点本身不带这个信息），因此命令内部按 inline 判空自行兜底：对本就是正式标签的
// 目标直接 no-op，不当噪音提示。
export async function promoteInlineNote(arg: string | any): Promise<void> {
  const tagId = tagIdOf(arg);
  if (!tagId) return;
  const store = getStore();
  const found = findNode(store, tagId);
  if (!found || found.node.type !== "tag" || !found.node.inline) return;
  setInline(store, tagId, false);
  await saveStore();
}

// 「降格为随手」：正式标签 → 随手 note（setInline 打 inline 标志），note 位置固定
// 挪到行尾（`notePosition = "end"`），呼应折叠时的落位约定。同 promoteInlineNote，
// 命令内部对已是随手 note 的目标 no-op。
export async function demoteToInlineNote(arg: string | any): Promise<void> {
  const tagId = tagIdOf(arg);
  if (!tagId) return;
  const store = getStore();
  const found = findNode(store, tagId);
  if (!found || found.node.type !== "tag" || found.node.inline) return;
  setInline(store, tagId, true);
  found.node.notePosition = "end";
  await saveStore();
}

// ── 注册 ─────────────────────────────────────────────────────────────────────
//
// 与 decorator.ts 的做法一致：直接挂 vscode 监听器，不 push 到 context.subscriptions
// （随扩展生命周期存活）。命令注册同样不进 subscriptions，照抄 commands.ts 的做法。
export function registerInlineNotes(): void {
  vscode.window.onDidChangeTextEditorSelection(e => {
    // fire-and-forget：selection 回调不能 await，内部自带 busy 防抖。
    void onSelectionChange(e);
  });

  // 编辑器变为 active（含切换回一个早已打开的文件）→ 扫一遍残留 marker。
  // fire-and-forget：事件回调不能 await，rescanDocument 内部自带 busy 防抖。
  vscode.window.onDidChangeActiveTextEditor(editor => {
    if (editor) {
      void rescanDocument(editor);
    }
  });

  // 手动兜底：给关掉了自动折叠触发点（或想立即清一遍当前文件）的人一个命令面板入口。
  vscode.commands.registerCommand(`${EXTENSION_NAME}.rescanInlineNotes`, () => {
    const editor = vscode.window.activeTextEditor;
    if (editor) {
      void rescanDocument(editor);
    }
  });

  // 树右键：提权/降格。均 fire-and-forget（命令回调不强制 await 亦可，但这里
  // 保持一致简单地不 await——两条命令内部自成一体，无需调用方等待）。
  vscode.commands.registerCommand(
    `${EXTENSION_NAME}.promoteInlineNote`,
    (arg: any) => void promoteInlineNote(arg)
  );
  vscode.commands.registerCommand(
    `${EXTENSION_NAME}.demoteToInlineNote`,
    (arg: any) => void demoteToInlineNote(arg)
  );

  vscode.workspace.onDidChangeTextDocument(e => {
    const key = e.document.uri.toString();
    if (!bufferEditDepth) externalEdits.set(key, (externalEdits.get(key) ?? 0) + 1);
    const state = expandedLines.get(key);
    const bindings = noteBindings.get(key) ?? [];
    if (bindings.length) {
      for (const c of [...e.contentChanges].sort((a, b) => b.rangeOffset - a.rangeOffset)) {
        for (const binding of bindings) {
          const end = c.rangeOffset + c.rangeLength;
          if (c.rangeLength > 0 && binding.start >= c.rangeOffset && binding.start < end) binding.deleted = true;
          else if (binding.start >= end) binding.start += c.text.length - c.rangeLength;
        }
      }
    }
    if (!state) return;
    if (state.bindings?.length) {
      const first = state.bindings.find(b => !b.deleted);
      if (first) state.line = e.document.positionAt(first.start).line;
      return;
    }
    if (isBusy()) return;
    for (const c of [...e.contentChanges].sort((a, b) => b.rangeOffset - a.rangeOffset)) {
      if (c.range.end.line < state.line || (c.range.end.line === state.line && c.range.end.character === 0)) {
        state.line += (c.text.match(/\n/g)?.length ?? 0) - (c.range.end.line - c.range.start.line);
      }
    }
  });

  // 编辑器关闭时清掉它的展开状态，避免 Map 无限增长。
  vscode.workspace.onDidCloseTextDocument(doc => {
    expandedLines.delete(doc.uri.toString());
    noteBindings.delete(doc.uri.toString());
    collapsedAnchors.delete(doc.uri.toString());
    externalEdits.delete(doc.uri.toString());
  });

  // 启动时已经打开的编辑器也要扫一遍（同 decorator.ts registerDecorators 的
  // "Initial paint for the editor already open on startup" 做法）。
  if (vscode.window.activeTextEditor) {
    void rescanDocument(vscode.window.activeTextEditor);
  }
}

// ── 要点 6：undo 交织（显式验收项，非自动化测试）───────────────────────────────
//
// 折叠/展开的编辑都用 undoStopBefore/After:false，并入相邻用户编辑、减少突兀。
// 已知残留：光标停在展开行时按 Ctrl+Z，可能撤出一次折叠让 marker 文本短暂复活——
// 属外观毛刺，非数据/隐私问题，靠 Task 6 的扫残留兜底堵磁盘泄漏。验收时须实测记录。
