import { commentRanges } from "./commentRanges";
import { InlineGap, TreeNode, TagNode } from "./types";
import { LineEdit, shiftedLine } from "./tree";
import { reanchorTag } from "./relocate";

// Pure text parsing. Offsets use UTF-16, as do VS Code document positions.
export function fullMarkers(comment: string, tokens: string[]): string[] {
  return [...new Set(tokens.filter(Boolean).map(t => comment + t))];
}

export function findMarker(text: string, markers: string[]): { start: number; marker: string } | null {
  let best: { start: number; marker: string } | null = null;
  for (const marker of markers) {
    const start = marker ? text.lastIndexOf(marker) : -1;
    if (start >= 0 && (!best || start > best.start || (start === best.start && marker.length > best.marker.length))) best = { start, marker };
  }
  return best;
}

export interface InlineNoteSpan {
  start: number;
  end: number;
  startLine: number;
  endLine: number;
  marker: string;
  note: string;
  // Delete this range on collapse; exclusive lines include their newline.
  removeStart: number;
  removeEnd: number;
  standalone: boolean;
  placement: "before" | "after";
  indent: string;
}

// Only grammar-proven comments may become deletion ranges. Incomplete or
// unavailable parses leave both source and stored notes intact.
export function inlineNoteSpans(
  text: string, markers: string[], _includeUnfinished = false,
  onBlocked?: (offset: number) => void, languageId?: string
): InlineNoteSpan[] {
  if (!markers.length) { onBlocked?.(0); return []; }
  if (!onBlocked && !markers.some(marker => text.includes(marker))) return [];
  const parsed = commentRanges(text, languageId);
  if (!parsed.ok) { onBlocked?.(0); return []; }
  const out: InlineNoteSpan[] = [];
  let unsafeRemoval = false;
  // Providers return disjoint comment ranges in source order.
  let row = 0;
  let nextLF = text.indexOf("\n");
  function rowAt(offset: number): number {
    while (nextLF !== -1 && nextLF < offset) {
      row++;
      nextLF = text.indexOf("\n", nextLF + 1);
    }
    return row;
  }
  const add = (start: number, end: number, marker: string, note: string, requiresLeadingSeparator = false) => {
    const rowStart = text.lastIndexOf("\n", start - 1) + 1;
    let rowEnd = text.indexOf("\n", end);
    if (rowEnd < 0) rowEnd = text.length;
    const contentEnd = rowEnd > 0 && text[rowEnd - 1] === "\r" ? rowEnd - 1 : rowEnd;
    const prefix = text.slice(rowStart, start);
    if ((languageId === "c" || languageId === "cpp") && marker.startsWith("/*")) {
      const tokenBefore = prefix.trimEnd().slice(-1);
      const tokenAfter = text[end] ?? "";
      const identifier = /[\\\\\w$\u0080-\uFFFF]/;
      const joined = tokenBefore + tokenAfter;
      requiresLeadingSeparator ||= identifier.test(tokenBefore) && identifier.test(tokenAfter)
        || /^(?:\+\+|--|->|<<|>>|&&|\|\||::|##|\/[*\/]|[!%&*+\-/<=>^|]=|<[:%]|:>|%[>:])$/.test(joined)
        || /^\d[.'"]|[.]\d|[uUL]["']$/.test(joined);
    }
    if (requiresLeadingSeparator && !/[\t ]$/.test(prefix)) {
      unsafeRemoval = true;
      onBlocked?.(0);
      return;
    }
    const standalone = /^[\t ]*$/.test(prefix) && /^[\t ]*$/.test(text.slice(end, contentEnd));
    let removeStart = start;
    // Preserve indentation; clean only the separator following nonblank code.
    if (/\S/.test(prefix) && !requiresLeadingSeparator) removeStart -= prefix.match(/[\t ]*$/)![0].length;
    let removeEnd = end;
    let placement: "before" | "after" = "before";
    if (standalone) {
      removeStart = rowStart;
      removeEnd = rowEnd < text.length ? rowEnd + 1 : rowEnd;
      if (rowEnd === text.length && rowStart > 0) {
        placement = "after";
        // The preceding EOL may predate this note. Without provenance, keep it.
        removeStart = rowStart;
      }
    }
    out.push({ start, end, marker, note, removeStart, removeEnd, standalone, placement, indent: prefix.match(/^[\t ]*/)![0], startLine: rowAt(start), endLine: rowAt(end) });
  };
  for (const comment of parsed.comments) {
    if (comment.text.startsWith("/*")) {
      if (!comment.text.endsWith("*/")) { onBlocked?.(comment.start); return []; }
      const marker = markers.filter(m => m.startsWith("/*") && comment.text.startsWith(m)).sort((a, b) => b.length - a.length)[0];
      if (marker) add(comment.start, comment.end, marker, comment.text.slice(marker.length, -2), comment.requiresLeadingSeparator);
    } else {
      // Long comments/heredocs and shebangs are not line-note containers.
      if (!/^(?:\/\/|#|--)/.test(comment.text) || /[\r\n]/.test(comment.text) || /^--\[=*[\[]/.test(comment.text) || (comment.start <= 1 && comment.text.startsWith("#!"))) continue;
      // One grammar line-comment contains one private body. Once its first
      // private marker starts that body, later marker spellings are literal
      // note text, not a new identity (nor ordinary source to leave behind).
      const hit = markers.filter(m => m && !m.startsWith("/*"))
        .map(marker => ({ start: comment.text.indexOf(marker), marker }))
        .filter(hit => hit.start >= 0)
        .sort((a, b) => a.start - b.start || b.marker.length - a.marker.length)[0];
      if (hit) add(comment.start + hit.start, comment.end, hit.marker, comment.text.slice(hit.start + hit.marker.length).trim());
    }
  }
  return unsafeRemoval ? [] : out;
}

// Capture the two sides of the block in the row left after folding.
export function inlineGapForSpan(text: string, spans: InlineNoteSpan[], span: InlineNoteSpan): InlineGap | undefined {
  if (span.standalone || !span.marker.startsWith("/*")) return;
  let start = text.lastIndexOf("\n", span.start - 1) + 1;
  const endOfRow = (offset: number) => {
    const newline = text.indexOf("\n", offset);
    return newline < 0 ? text.length : newline - Number(text[newline - 1] === "\r");
  };
  let end = endOfRow(span.end);
  if (!text.slice(span.end, end).trim()) return;
  for (let i = spans.length - 1; i >= 0; i--) {
    const other = spans[i];
    if (!other.standalone && other.removeStart < start && other.removeEnd >= start) {
      start = text.lastIndexOf("\n", other.removeStart - 1) + 1;
    }
  }
  for (const other of spans) {
    if (!other.standalone && other.removeStart <= end && other.removeEnd > end) end = endOfRow(other.removeEnd);
  }
  const clean = (from: number, to: number) => {
    const pieces: string[] = [];
    let cursor = from;
    for (const other of spans) {
      if (other.removeEnd <= cursor) continue;
      if (other.removeStart >= to) break;
      pieces.push(text.slice(cursor, Math.max(cursor, other.removeStart)));
      cursor = Math.min(to, other.removeEnd);
    }
    pieces.push(text.slice(cursor, to));
    return pieces.join("");
  };
  const right = clean(span.removeEnd, end);
  if (!right.trim()) return;
  return { left: clean(start, span.removeStart), right };
}

export function inlineGapColumn(line: string, gap?: InlineGap): number | undefined {
  return gap && typeof gap.left === "string" && typeof gap.right === "string" && line === gap.left + gap.right
    ? gap.left.length : undefined;
}

export function parseInlineNote(lineText: string, markers: string[], languageId?: string): { code: string; note: string; marker: string } | null {
  const span = inlineNoteSpans(lineText, markers, false, undefined, languageId)[0];
  if (!span) return null;
  return { code: lineText.slice(0, span.standalone ? span.start : span.removeStart) + lineText.slice(span.end), note: span.note, marker: span.marker };
}
export function stripInlineNote(text: string, markers: string[], languageId?: string): string {
  return parseInlineNote(text, markers, languageId)?.code ?? text;
}
export function toInlineText(code: string, note: string, marker: string): string {
  return marker.startsWith("/*") ? `${code}  ${marker}${note}*/` : `${code}  ${marker} ${note}`;
}

// Preserve row coordinates while hiding private text from anchor matching.
export function stripInlineNotesFromText(text: string, markers: string[], languageId?: string): string {
  const spans = inlineNoteSpans(text, markers, false, undefined, languageId);
  if (!spans.length) return text;
  const pieces: string[] = [];
  let cursor = 0;
  for (const span of spans) {
    const start = span.standalone ? span.start : span.removeStart;
    pieces.push(text.slice(cursor, start), text.slice(start, span.end).replace(/[^\r\n]/g, ""));
    cursor = span.end;
  }
  pieces.push(text.slice(cursor));
  return pieces.join("");
}

// Decoration-only formatting; never feed this back to storage or expansion.
export function inlineNoteDisplay(note: string, experimental: boolean, block = false): { text: string; hover: string } {
  if (!experimental) return { text: note.trim().split(/\r?\n/)[0], hover: note };
  const rawRows = note.trim().split(/\r?\n/);
  const rows = rawRows.map(row => (rawRows.length > 1 ? row.replace(/^[\t ]*\*(?:[\t ]|$)/, "") : row).trim());
  if (block && rows.length === 1) {
    const text = "/* " + rows[0] + " */";
    return { text, hover: text };
  }
  return rows.length > 1
    ? { text: `/* ${rows.filter(Boolean).join(" · ")} */`, hover: `/*\n${rows.map(r => ` * ${r}`).join("\n")}\n */` }
    : { text: `// ${rows[0]}`, hover: `// ${rows[0]}` };
}

// Private buffer changes affect all tags, including hidden folders. Original is
// deliberately absent from every update; only explicit retargeting owns identity.
export function followInlineNoteRows(nodes: TreeNode[], file: string, text: string, edits: LineEdit[]): void {
  if (!edits.some(edit => edit.delta)) return;
  for (const node of nodes) {
    if (node.type === "folder") followInlineNoteRows(node.children, file, text, edits);
    else if (node.file === file) {
      if (node.inline) node.line = Math.max(1, shiftedLine(node.line - 1, edits) + 1);
      else Object.assign(node, reanchorTag(text, { line: node.line, text: node.text, pattern: node.pattern }, edits));
    }
  }
}

export function inlineTagsAt(nodes: TreeNode[], file: string, line: number): TagNode[] {
  const result: TagNode[] = [];
  for (const node of nodes) {
    if (node.type === "folder") result.push(...inlineTagsAt(node.children, file, line));
    else if (node.inline && node.file === file && node.line === line) result.push(node);
  }
  return result.sort((a, b) => (a.inlineOrder ?? 0) - (b.inlineOrder ?? 0) || a.createdAt.localeCompare(b.createdAt));
}

// Choose actual code, not another private block or a blank EOF row, as identity.
export function inlineNoteAnchor(canonical: string, span: InlineNoteSpan): { line: number; placement?: "before" | "after" } {
  const rows = canonical.split(/\r?\n/);
  for (let row = span.startLine; row <= span.endLine; row++) if (rows[row]?.trim()) return { line: row };
  for (let row = span.endLine + 1; row < rows.length; row++) if (rows[row].trim()) return { line: row, placement: "before" };
  for (let row = span.startLine - 1; row >= 0; row--) if (rows[row].trim()) return { line: row, placement: "after" };
  return { line: Math.min(rows.length - 1, span.endLine + 1), placement: "before" };
}
