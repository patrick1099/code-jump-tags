import type { CommentRange, CommentResult } from "./commentRanges";

// GNU Make comments belong to Make syntax, not to shell recipes or define
// bodies. Offsets always refer to the original UTF-16 source.
export function makeComments(text: string): CommentResult {
  const comments: CommentRange[] = [];
  const lines: { start: number; end: number; text: string }[] = [];
  for (let start = 0; start < text.length;) {
    let end = start;
    do {
      const newline = text.indexOf("\n", end);
      end = newline < 0 ? text.length : newline + 1;
      const physical = text.slice(start, end).replace(/\r?\n$/, "");
      if ((physical.match(/\\+$/)?.[0].length ?? 0) % 2 === 0 || newline < 0) break;
    } while (end < text.length);
    lines.push({ start, end, text: text.slice(start, end).replace(/\r?\n$/, "") });
    start = end;
  }
  const blocked = (): CommentResult => ({ ok: false, comments: [], reason: "make-context-unproven" });
  // Prefix changes take effect in source order. Computed/conditional prefixes,
  // included makefiles and eval need an evaluator and cannot grant authority.
  let prefix = "\t", depth = 0, conditionalDepth = 0;
  for (const line of lines) {
    if (line.text[0] === prefix) continue;
    const trimmed = line.text.trimStart();
    if (/^(?:(?:override|export|private)\s+)*define(?:\s|$)/.test(trimmed)) {
      if (/\.RECIPEPREFIX|\$/.test(trimmed)) return blocked();
      depth++; continue;
    }
    if (/^endef(?:\s|$)/.test(trimmed)) { if (depth) depth--; continue; }
    if (depth) continue;
    if (/^(?:override\s+)?undefine\s+/.test(trimmed) && /\.RECIPEPREFIX|\$/.test(trimmed)) return blocked();
    if (/^(?:ifeq|ifneq|ifdef|ifndef)(?:\s|\(|$)/.test(trimmed)) conditionalDepth++;
    if (/^endif(?:\s|$)/.test(trimmed)) conditionalDepth--;
    if (conditionalDepth < 0 || /^-?(?:include|sinclude)(?:\s|$)/.test(trimmed)) return blocked();
    let commentStart = line.text.length;
    const stack: string[] = [];
    let rule = false, assignment = false, computedName = false;
    for (let i = 0; i < line.text.length; i++) {
      const ch = line.text[i];
      if (ch === "$" && (line.text[i + 1] === "(" || line.text[i + 1] === "{")) {
        if (!assignment && !rule) computedName = true;
        stack.push(line.text[++i] === "(" ? ")" : "}"); continue;
      }
      if (stack.length) {
        const close = stack[stack.length - 1];
        if (ch === (close === ")" ? "(" : "{")) stack.push(close);
        else if (ch === close) stack.pop();
        continue;
      }
      if (ch === "$") {
        if (!assignment && !rule) computedName = true;
        i++; continue;
      }
      if (ch === "\\" && /[\\#\r\n]/.test(line.text[i + 1] || "")) { i++; continue; }
      const immediate = ch === ":" && /^:{1,3}=/.exec(line.text.slice(i));
      if (immediate) {
        if (computedName && !rule) return blocked();
        assignment = true; i += immediate[0].length - 1; continue;
      }
      if (ch === "=") {
        if (computedName && !rule) return blocked();
        assignment = true;
      }
      if (ch === ":") rule = true;
      // An inline recipe starts after the rule's semicolon; its shell chooses
      // what # means. An assignment's semicolon is an ordinary value character.
      if (ch === ";" && rule && !assignment) break;
      if (ch === "#") {
        commentStart = i;
        const start = line.start + i, end = line.start + line.text.length;
        comments.push({ start, end, text: text.slice(start, end) });
        break;
      }
    }
    if (stack.length) return blocked();
    // A real Make comment cannot execute eval. Scan only the code prefix;
    // keep refusing eval in unresolved expressions and inline recipes.
    if (/\$[({]\s*eval\b/.test(line.text.slice(0, commentStart))) return blocked();
    if (/^(?:(?:override|export|private)\s+)*\.RECIPEPREFIX\b/.test(trimmed)) {
      const value = line.text.slice(0, commentStart).trimStart();
      const match = /^(?:(?:override|export|private)\s+)*\.RECIPEPREFIX\s*(?::?=)\s*([^\r\n]*)$/.exec(value);
      if (conditionalDepth || /^override\s/.test(trimmed) || !match || /[$\\]/.test(match[1])) return blocked();
      prefix = match[1][0] || "\t";
    }
  }
  if (depth || conditionalDepth) return blocked();
  return { ok: true, comments };
}
