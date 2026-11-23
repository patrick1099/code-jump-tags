import type { CommentRange, CommentResult } from "./commentRanges";

// SQLite tokens: https://www.sqlite.org/lang_comment.html and lang_expr.html.
// This provides lexical comment boundaries, not SQL validation or execution.
export function sqliteComments(text: string): CommentResult {
  const comments: CommentRange[] = [];
  const blocked = (): CommentResult => ({ ok: false, comments: [], reason: "sqlite-lexical-region-unproven" });
  if (text.includes("\0")) return blocked();
  const identifier = (ch: string | undefined) => !!ch && /[A-Za-z0-9_$\u0080-\uFFFF]/.test(ch);
  let i = 0;
  while (i < text.length) {
    if (text[i] === "'" || text[i] === '"' || text[i] === "`") {
      const quote = text[i++];
      let closed = false;
      while (i < text.length) {
        if (text[i++] !== quote) continue;
        if (text[i] === quote) { i++; continue; }
        closed = true; break;
      }
      if (!closed) return blocked();
      continue;
    }
    if (text.startsWith("--", i)) {
      const start = i, newline = text.indexOf("\n", i + 2);
      i = newline < 0 ? text.length : newline;
      const end = i > start && text[i - 1] === "\r" ? i - 1 : i;
      comments.push({ start, end, text: text.slice(start, end) });
      continue;
    }
    if (text.startsWith("/*", i)) {
      const start = i, close = text.indexOf("*/", i + 2);
      // Keep incomplete private blocks editable until the user closes them.
      if (close < 0) return blocked();
      i = close + 2;
      const prefix = text.slice(text.lastIndexOf("\n", start - 1) + 1, start);
      const requiresLeadingSeparator = /\S/.test(prefix) && i < text.length && !/[\t \r\n]/.test(text[i]);
      comments.push({ start, end: i, text: text.slice(start, i), requiresLeadingSeparator });
      continue;
    }
    if (text[i] === "[") {
      const close = text.indexOf("]", i + 1);
      if (close < 0) return blocked();
      i = close + 1; continue;
    }
    if (/[:@$#]/.test(text[i]) && identifier(text[i + 1])) {
      i++;
      while (i < text.length) {
        if (identifier(text[i])) { i++; continue; }
        if (text.startsWith("::", i)) { i += 2; continue; }
        break;
      }
      // SQLite accepts Tcl-style parameter suffixes for all named prefixes.
      // Their contents are parameter names, not executable comment tokens.
      if (text[i] === "(") {
        i++;
        while (i < text.length && text[i] !== ")" && !/[\t\n\f\r ]/.test(text[i])) i++;
        if (text[i] !== ")") return blocked();
        i++;
      }
      continue;
    }
    if (identifier(text[i])) { do { i++; } while (identifier(text[i])); continue; }
    i++;
  }
  return { ok: true, comments };
}
