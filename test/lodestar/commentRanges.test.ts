import { expect, it } from "vitest";
import { commentRanges, ensureCommentLanguage } from "../../src/lodestar/commentRanges";
import { inlineNoteSpans } from "../../src/lodestar/inlineNote";
const markers = ["/*me:", "//me:", "#me:", "--me:"];
it("error snapshots cannot reuse a previous valid comment range", () => {
  const source = 'f(); /*me: real*/';
  expect(commentRanges(source, "javascript").ok).toBe(true);
  const incomplete = 'const x = "unterminated; /*me: real*/';
  expect(commentRanges(incomplete, "javascript").ok).toBe(false);
  expect(inlineNoteSpans(incomplete, markers, true)).toEqual([]);
  expect(inlineNoteSpans(source, markers).map(s => s.note)).toEqual([" real"]);
});
it("unavailable grammar never falls back to a different language", async () => {
  expect(await ensureCommentLanguage("unregistered-language")).toBe(false);
  expect(commentRanges('f(); /*me: real*/', "unregistered-language").ok).toBe(false);
});
it.each(["\n", "\r\n"])("UTF-16 exact ranges after astral characters %j", eol => {
  const source = `const value="😀";${eol}f(); /*me: raw 😀*/`;
  const span = inlineNoteSpans(source, markers)[0];
  expect(source.slice(span.start, span.end)).toBe("/*me: raw 😀*/");
  expect(span.start).toBe(source.indexOf("/*me:"));
});
it.each(["javascript", "typescript", "csharp"])("normative terminator guard bounds %s deletion authority", language => {
  for (const terminator of ["\u0085", "\u2028", "\u2029", "\r"]) {
    const result=commentRanges(`//me: note${terminator}runProduction();\nnext();`, language);
    expect(result.ok).toBe(false); expect(result.comments).toEqual([]);
  }
});
it("ordinary C preprocessing remains usable, translation-phase changes refuse", () => {
  const ordinary='#include <stdio.h>\nint main(void){ puts("ordinary"); /*me: real*/ return 0; }';
  expect(inlineNoteSpans(ordinary,markers,false,undefined,"c").map(s=>s.note)).toEqual([" real"]);
  expect(commentRanges(ordinary.replace('ordinary','??/'),"c").ok).toBe(false);
});
it("valid literal ancestors never authorize comment deletion", () => {
  for (const [language,source] of [
    ["swift", 'let s="/*me: literal */"\nf() //me: real'],
    ["javascript", 'const s=`${foo(/*me: expression comment*/ "x")}`; f(); /*me: real*/'],
    ["csharp", 'var s=$"{Foo("/*me: literal */")}"; f(); /*me: real*/']
  ]) expect(inlineNoteSpans(source,markers,false,undefined,language).map(s=>s.note.trim())).toEqual(["real"]);
});
