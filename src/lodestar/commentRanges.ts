// Grammar-backed comment authority. No editor/filesystem APIs belong here.
import { createScanner, SyntaxKind, ScanError } from "jsonc-parser";
import { makeComments } from "./makeComments";
import { sqliteComments } from "./sqliteComments";
// The runtime is bundled; keep its newer declaration syntax outside TS 4.9.
const { Parser, Language, Query } = require("web-tree-sitter");
type Reader = (name: string) => Promise<Uint8Array>;
export const grammarNames: Record<string, string> = {
  javascript: "javascript", javascriptreact: "tsx", typescript: "typescript", typescriptreact: "tsx",
  c: "c", cpp: "cpp", csharp: "c-sharp", python: "python", java: "java", rust: "rust", go: "go",
  shellscript: "bash", bash: "bash", ruby: "ruby", powershell: "powershell", css: "css", php: "php",
  dart: "dart", kotlin: "kotlin", scala: "scala", swift: "swift", lua: "lua", toml: "toml", yaml: "yaml", haskell: "haskell", perl: "perl", r: "r", dockerfile: "dockerfile"
};
export const lumisGrammars = ["perl", "r", "dockerfile", "lua"];
export const supplementalGrammars = ["dart", "kotlin", "scala", "swift", "toml"];
export interface CommentRange { start: number; end: number; text: string; requiresLeadingSeparator?: boolean; }
export interface CommentResult { ok: boolean; comments: CommentRange[]; reason?: string; }

const lexicalProviders: Record<string, (text: string) => CommentResult> = Object.assign(Object.create(null), {
  makefile: makeComments,
  sqlite: sqliteComments,
  coffeescript: (text: string) => {
    try {
      const comments: CommentRange[] = [], seen = new Set<object>();
      const { Lexer: CoffeeLexer } = require("coffeescript/lib/coffeescript/lexer");
      const tokens = new CoffeeLexer().tokenize(text, { rewrite: false });
      for (const token of tokens) for (const comment of token.comments ?? []) {
        if (seen.has(comment)) continue;
        seen.add(comment);
        // CoffeeScript's own lexer identifies ordinary ### blocks and heregex
        // comments. Neither is a line-note container, even if it contains #me:.
        if (comment.here || comment.heregex) continue;
        const [start, end] = comment.locationData.range;
        if (text.slice(start, end) !== "#" + comment.content) throw Error("range mismatch");
        comments.push({ start, end, text: text.slice(start, end) });
      }
      return { ok: true, comments: comments.sort((a, b) => a.start - b.start) };
    } catch { return blocked("coffeescript-lexical-error"); }
  },
  json: jsonComments,
  jsonc: jsonComments
});
function jsonComments(text: string): CommentResult {
    const scanner = createScanner(text, false), comments: CommentRange[] = [];
    let error = false, token: SyntaxKind;
    while ((token = scanner.scan()) !== SyntaxKind.EOF) {
      if (scanner.getTokenError() !== ScanError.None) error = true;
      if (token === SyntaxKind.LineCommentTrivia || token === SyntaxKind.BlockCommentTrivia) {
        const start = scanner.getTokenOffset(), end = start + scanner.getTokenLength();
        comments.push({ start, end, text: text.slice(start, end) });
      }
    }
    return error ? blocked("lexical-error") : { ok: true, comments };
}
let reader: Reader | undefined;
let initialized: Promise<void> | undefined;
const loading = new Map<string, Promise<boolean>>();
const engines = new Map<string, { parser: any; query: any }>();
const cache = new Map<string, { text: string; result: CommentResult }>();
// Keep at most four current trees. Results never contain live SyntaxNodes.
const trees = new Map<string, { tree: any; text: string }>();
export function clearCommentSnapshots(): void {
  for (const snapshot of trees.values()) snapshot.tree.delete();
  trees.clear(); cache.clear();
}
function editBetween(before: string, after: string) {
  let start = 0, suffix = 0;
  while (start < before.length && start < after.length && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  if (start > 0 && /[\uD800-\uDBFF]/.test(before[start - 1])) start--;
  while (suffix < before.length - start && suffix < after.length - start && before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)) suffix++;
  if (suffix > 0 && /[\uDC00-\uDFFF]/.test(before[before.length - suffix])) suffix--;
  const oldEndIndex = before.length - suffix, newEndIndex = after.length - suffix;
  const point = (text: string, offset: number) => {
    let row = 0, rowStart = 0, next = text.indexOf("\n");
    while (next >= 0 && next < offset) { row++; rowStart = next + 1; next = text.indexOf("\n", rowStart); }
    return { row, column: offset - rowStart };
  };
  return { startIndex: start, oldEndIndex, newEndIndex, startPosition: point(before, start), oldEndPosition: point(before, oldEndIndex), newEndPosition: point(after, newEndIndex) };
}
// Docker/BuildKit removes CRLF at instruction/terminator boundaries. Feed the
// grammar LF while retaining a reversible UTF-16 boundary map; raw source and
// heredoc content are never rewritten. A boundary at LF maps before its CR.
function dockerProjection(raw: string) {
  const removed: number[] = [];
  const text = raw.replace(/\r\n/g, (_match, offset: number) => {
    removed.push(offset - removed.length); return "\n";
  });
  const rawOffset = (offset: number) => {
    let low = 0, high = removed.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (removed[middle] < offset) low = middle + 1; else high = middle;
    }
    return offset + low;
  };
  return { text, rawOffset };
}
function boundedDockerHeredocs(captures: any[], text: string): boolean {
  const ordered = (name: string) => captures.filter(c => c.name === name).map(c => c.node).sort((a, b) => a.startIndex - b.startIndex);
  const markers = ordered("heredoc_marker"), ends = ordered("heredoc_end");
  if (markers.length !== ends.length) return false;
  for (let i = 0; i < markers.length; i++) {
    const match = /^<<(-?)(.+)$/.exec(markers[i].text);
    if (!match || ends[i].startIndex <= markers[i].endIndex) return false;
    const word = match[2];
    let delimiter: string;
    if (word.startsWith("'") && word.endsWith("'") && !word.slice(1, -1).includes("'")) delimiter = word.slice(1, -1);
    else if (word.startsWith('"') && word.endsWith('"') && !/["\\$`]/.test(word.slice(1, -1))) delimiter = word.slice(1, -1);
    else if (!/[\s'"\\$`<>|;&()]/.test(word)) delimiter = word;
    else return false; // Opaque shell-word construction is not deletion authority.
    if (!delimiter || /[\r\n]/.test(delimiter)) return false;
    const start = text.lastIndexOf("\n", ends[i].startIndex - 1) + 1;
    const newline = text.indexOf("\n", ends[i].startIndex);
    const line = text.slice(start, newline < 0 ? text.length : newline);
    // BuildKit compares the complete terminator line, removing only its EOL
    // and (for <<-) leading Tabs. Trailing spaces do not terminate a heredoc.
    if ((match[1] ? line.replace(/^\t+/, "") : line) !== delimiter) return false;
  }
  return true;
}
// C translation phase 2 removes escaped physical newlines before tokenization.
// Keep both boundary directions: a comment that itself contains a splice is
// deliberately not editable (its raw body/line ownership is not one-to-one).
function cProjection(raw: string) {
  let text = "";
  const starts: number[] = [], ends: number[] = [];
  for (let i = 0; i < raw.length;) {
    const splice = /^\\\r?\n/.exec(raw.slice(i, i + 3));
    if (splice) { i += splice[0].length; continue; }
    starts.push(i); ends.push(i + 1); text += raw[i++];
  }
  return { text, starts, ends };
}
// Independent lexical *veto*, not a replacement parser. Grammar comments must
// match a complete lexical comment exactly. This allows unrelated parser errors
// (an unfinished expression or compiler-specific keyword) without trusting error
// recovery to decide whether source inside a string is a deletable comment.
function cLexicalComments(raw: string, projection: ReturnType<typeof cProjection>, cpp: boolean): { comments: Set<string>; uncertain: boolean } {
  const { text, starts, ends } = projection, comments = new Set<string>();
  const trivia = "(?:[ \\t\\v\\f]|/\\*[^]*?\\*/)*";
  const directivePattern = new RegExp("^(?:#|%:)" + trivia + "(?:include_next|include|import|embed)\\b" + trivia + "([<\"])");
  const probePattern = new RegExp("^(?:__has_include_next|__has_include|__has_embed)\\b" + trivia + "\\(" + trivia + "([<\"])");
  const importPattern = new RegExp("^import\\b" + trivia + "([<\"])");
  let i = 0, uncertain = false, directiveEligible = true;
  while (i < text.length) {
    if (text[i] === "\n") { directiveEligible = true; i++; continue; }
    if (/[ \t\r\v\f]/.test(text[i])) { i++; continue; }
    // Header-name contexts are lexical tokens, not string/comment contents.
    // Include probes permit preprocessing trivia between the operator, parens
    // and header; the compiler does not apply C string escapes inside a quoted
    // header name. Also cover include_next/import/embed and the # digraph.
    const directiveStart = directiveEligible && (text[i] === "#" || text.startsWith("%:", i));
    const directiveHeader = directiveStart && directivePattern.exec(text.slice(i));
    const probeHeader = text[i] === "_" && probePattern.exec(text.slice(i));
    const importHeader = cpp && text[i] === "i" && importPattern.exec(text.slice(i));
    const header = directiveHeader || probeHeader || importHeader;
    if (header) {
      if (header[0].includes("/*")) uncertain = true; // Preserve any bound note in preprocessing trivia.
      const end = text.indexOf(header[1] === "<" ? ">" : '"', i + header[0].length);
      const newline = text.indexOf("\n", i + header[0].length);
      if (end < 0 || (newline >= 0 && newline < end)) { uncertain = true; break; }
      i = end + 1; directiveEligible = false; continue;
    }
    // Raw strings undo phase-2 splicing in the raw body. Find their terminator
    // in the original bytes, not the translated parser view. If the two disagree
    // the grammar intersection below cannot grant deletion authority.
    const rawStart = cpp && /^(?:u8|u|U|L)?R"([^ ()\\\t\r\n]{0,16})\(/.exec(text.slice(i));
    if (rawStart) {
      const start = starts[i], close = ')' + rawStart[1] + '"';
      const end = raw.indexOf(close, start + rawStart[0].length);
      if (end < 0) { uncertain = true; break; }
      const rawEnd = end + close.length;
      while (i < text.length && starts[i] < rawEnd) i++;
      directiveEligible = false;
      continue;
    }
    if (text.startsWith('//', i) || text.startsWith('/*', i)) {
      const start = i, block = text[i + 1] === '*';
      const close = block ? text.indexOf('*/', i + 2) : text.indexOf('\n', i + 2);
      if (block && close < 0) { uncertain = true; break; }
      i = close < 0 ? text.length : close + (block ? 2 : 0);
      const rawText = raw.slice(starts[start], ends[i - 1]);
      // Removing a physical comment line in a spliced logical line could
      // move the preceding backslash onto subsequent executable code. Keep
      // such comments raw until the editor has logical-line ownership support.
      const logicalStart = text.lastIndexOf("\n", start - 1) + 1;
      const rawPrefix = raw.slice(logicalStart === 0 ? 0 : ends[logicalStart - 1], starts[start]);
      if (rawText === text.slice(start, i) && !/\\\r?\n/.test(rawPrefix)) comments.add(`${start}:${i}`);
      else uncertain = true;
      if (text.slice(start, i).includes("\n")) directiveEligible = true;
      continue;
    }
    directiveEligible = false;
    // A preprocessing number includes C++ digit separators. Do not interpret
    // 1'000 as the beginning of an unterminated character literal.
    if (/[0-9]/.test(text[i]) || (text[i] === '.' && /[0-9]/.test(text[i + 1] || ''))) {
      i++;
      while (i < text.length) {
        if (/[a-zA-Z0-9_.]/.test(text[i])) { i++; continue; }
        if (cpp && text[i] === "'" && /[a-zA-Z0-9_]/.test(text[i + 1] || '')) { i += 2; continue; }
        if (/[+-]/.test(text[i]) && /[eEpP]/.test(text[i - 1])) { i++; continue; }
        break;
      }
      continue;
    }
    if (text[i] === '"' || text[i] === "'") {
      const quote = text[i++]; let closed = false;
      while (i < text.length) {
        if (text[i] === '\n' || text[i] === '\r') break;
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i++] === quote) { closed = true; break; }
      }
      if (!closed) { uncertain = true; break; } // No recovery guessing after an unfinished literal.
      continue;
    }
    // Consume identifiers as a token, so R inside an identifier cannot start
    // a raw literal. Prefixes at token start were handled above.
    if (/[a-zA-Z_]/.test(text[i])) { do { i++; } while (/[a-zA-Z0-9_]/.test(text[i] || '')); continue; }
    i++;
  }
  return { comments, uncertain };
}
export function configureCommentAssets(read: Reader): void { reader = read; }
export async function ensureCommentLanguage(languageId: string): Promise<boolean> {
  if (lexicalProviders[languageId]) return true;
  const name = grammarNames[languageId];
  if (!name || !reader) return false;
  if (!loading.has(name)) loading.set(name, (async () => {
    try {
      initialized ??= reader!("tree-sitter.wasm").then(wasmBinary => Parser.init({ wasmBinary }));
      await initialized;
      const language = await Language.load(await reader!(`tree-sitter-${name}.wasm`));
      const parser = new Parser(); parser.setLanguage(language);
      const types = new Set<string>();
      for (let i = 0; i < language.nodeTypeCount; i++) types.add(language.nodeTypeForId(i));
      const patterns = ["comment", "line_comment", "block_comment", "multiline_comment", "documentation_comment"].filter(t => types.has(t)).map(t => `(${t}) @comment`);
      if (name === "dockerfile") for (const type of ["heredoc_marker", "heredoc_end"]) {
        if (!types.has(type)) throw Error("Missing Docker heredoc boundary type");
        patterns.push(`(${type}) @${type}`);
      }
      const query = new Query(language, patterns.join("\n"));
      engines.set(name, { parser, query }); return true;
    } catch { return false; } // Loading failure never authorizes a fallback edit.
  })());
  return loading.get(name)!;
}
const blocked = (reason: string): CommentResult => ({ ok: false, comments: [], reason });
export function commentRanges(text: string, languageId = "javascript"): CommentResult {
  const previous = cache.get(languageId);
  if (previous?.text === text) return previous.result;
  let result: CommentResult;
  // Current row/anchor machinery models LF/CRLF. Refuse uncommon physical EOLs
  // instead of extending a line comment over executable code (including C# NEL).
  if (/[\u0085\u2028\u2029]|\r(?!\n)/.test(text)) result = blocked("unsupported-physical-line-terminator");
  // Translation before lexing can change comment delimiters. Ordinary includes,
  // strings, and directives are parsed normally; only these rare forms refuse.
  else if ((languageId === "java" && /\\u+[0-9a-fA-F]{4}/.test(text)) ||
      (["c", "cpp"].includes(languageId) && /\?\?[=/'()!<>-]/.test(text))) result = blocked("source-translation-required");
  else if (lexicalProviders[languageId]) result = lexicalProviders[languageId](text);
  else {
    const engine = engines.get(grammarNames[languageId]);
    if (!engine) return blocked("grammar-unavailable");
    const isC = languageId === "c" || languageId === "cpp";
    const cView = isC ? cProjection(text) : undefined;
    const cLexical = cView ? cLexicalComments(text, cView, languageId === "cpp") : undefined;
    // The player currently has document-wide binding reconciliation. Do not
    // report partial success for a risky comment/literal snapshot: that could
    // mistake a temporarily unrecognized bound note for a deleted marker.
    if (cLexical?.uncertain) return blocked("c-lexical-region-unproven");
    const cAllowed = cLexical?.comments;
    const projection = cView ? { text: cView.text, rawOffset: (offset: number) => cView.starts[offset] ?? text.length } : languageId === "dockerfile" ? dockerProjection(text) : { text, rawOffset: (offset: number) => offset };
    const parseText = projection.text;
    let tree: any;
    const name = grammarNames[languageId], previousTree = trees.get(name);
    trees.delete(name);
    try {
      if (previousTree) previousTree.tree.edit(editBetween(previousTree.text, parseText));
      tree = engine.parser.parse(parseText, previousTree?.tree);
      if (!tree || (!isC && tree.rootNode.hasError)) result = blocked("parse-error");
      else {
        const comments: CommentRange[] = [];
        let coveredEnd = -1;
        const matchedC = new Set<string>();
        const captures = engine.query.captures(tree.rootNode);
        if (languageId === "dockerfile" && !boundedDockerHeredocs(captures, parseText)) throw Error("docker-heredoc-boundary-unproven");
        const nodes = captures.filter((capture: any) => capture.name === "comment").map((capture: any) => capture.node).sort((a: any, b: any) => a.startIndex - b.startIndex || b.endIndex - a.endIndex);
        for (const node of nodes) {
          // Some grammars expose comment-shaped nodes inside literal tokens.
          // Literal ancestors are never deletion authority, including nested
          // interpolation, regex, heredocs, and YAML scalar contents.
          let literal = false;
          for (let parent = node.parent; parent; parent = parent.parent) {
            if (/string|heredoc|regex|quoted|character_literal|char_literal|raw_text|scalar|^literal$|^template_literal$|^pod$|^data_section$|replacement|transliteration/.test(parent.type)) { literal = true; break; }
          }
          if (literal) continue;
          if (cAllowed && !cAllowed.has(`${node.startIndex}:${node.endIndex}`)) continue;
          if (node.isMissing || parseText.slice(node.startIndex, node.endIndex) !== node.text) throw Error("range mismatch");
          if (node.startIndex < coveredEnd) continue;
          // Some grammars (Python) include CR in a CRLF line-comment node.
          // Preserve that physical EOL; validated offsets remain UTF-16.
          const start = projection.rawOffset(node.startIndex), rawEnd = cView ? cView.ends[node.endIndex - 1] : projection.rawOffset(node.endIndex);
          const rawComment = text.slice(start, rawEnd);
          if (languageId === "dockerfile" && rawComment.replace(/\r\n/g, "\n") !== node.text) throw Error("projection mismatch");
          const trailingCR = !rawComment.startsWith("/*") && rawComment.endsWith("\r") && text[rawEnd] === "\n";
          const end = rawEnd - (trailingCR ? 1 : 0);
          comments.push({ start, end, text: text.slice(start, end) });
          coveredEnd = node.endIndex;
          if (cAllowed) matchedC.add(`${node.startIndex}:${node.endIndex}`);
        }
        result = cAllowed && matchedC.size !== cAllowed.size
          ? blocked("c-comment-boundary-disagreement") : { ok: true, comments };
      }
    } catch (error) { result = blocked(error instanceof Error && error.message === "docker-heredoc-boundary-unproven" ? error.message : "parser-failure"); }
    finally {
      previousTree?.tree.delete();
      if (tree) {
        trees.set(name, { tree, text: parseText });
        if (trees.size > 4) {
          const oldest = trees.keys().next().value!;
          trees.get(oldest)!.tree.delete(); trees.delete(oldest);
        }
      }
    }
  }
  // Bound retained source snapshots. Error results replace the prior good parse.
  cache.delete(languageId); cache.set(languageId, { text, result });
  if (cache.size > 8) cache.delete(cache.keys().next().value!);
  return result;
}
