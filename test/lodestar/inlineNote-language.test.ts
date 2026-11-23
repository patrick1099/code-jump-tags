import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { inlineNoteSpans, stripInlineNotesFromText } from "../../src/lodestar/inlineNote";
const markers = ["//me:", "/*me:", "//?:", "/*?:", "#me:", "--me:"];
function collapse(text: string, languageId: string): string {
  for (const initial of inlineNoteSpans(text, markers, false, undefined, languageId).reverse()) {
    const span = inlineNoteSpans(text, markers, false, undefined, languageId).find(s => s.start === initial.start)!;
    text = text.slice(0, span.removeStart) + text.slice(span.removeEnd);
  }
  return text;
}
const csharp = [
  'var text = "TOKEN";',
  'var text = $"{Foo("TOKEN")}";',
  'var text = @"TOKEN ""quote""";',
  'var text = $@"{Foo("TOKEN")}";',
  'var text = @$"{Foo("TOKEN")}";',
  'var text = """prefix " TOKEN """;',
  'var text = """"prefix """ TOKEN """";',
  'var text = $$"""prefix {{Foo("TOKEN")}}""";',
  'var text = "TOKEN"u8;'
];
describe.each(["\n", "\r\n"])("grammar literals %j", eol => {
  it.each(csharp)("C# literal bytes survive while real following note folds: %s", source => {
    for (const token of ["/*me: not a note */", "//me: not a note", "/*?: custom */"]) {
      const prefix = source.replace("TOKEN", token);
      const text = prefix + eol + "f(); /*me: later*/";
      expect(inlineNoteSpans(text, markers, false, undefined, "csharp").map(s => s.note)).toEqual([" later"]);
      expect(collapse(text, "csharp")).toBe(prefix + eol + "f();");
    }
  });
  it("C# variable raw delimiters and interpolation dollar counts", () => {
    for (let quotes = 3; quotes <= 8; quotes++) for (let dollars = 0; dollars <= 4; dollars++) {
      const q = '"'.repeat(quotes);
      const prefix = `var text = ${"$".repeat(dollars)}${q}${eol} raw " /*me: literal */ //me: literal${eol}${q};`;
      expect(collapse(prefix + eol + "f(); /*me: real*/", "csharp")).toBe(prefix + eol + "f();");
    }
  });
});
it.each([
  ["c", '#include <stdio.h>\nint main(void){ puts("/*me: literal*/"); /*me: real*/ return 0; }'],
  ["cpp", '#include <vector>\nvoid f(){ auto x=R"tag(/*me: literal*/)tag"; /*me: real*/ }'],
  ["python", 'text=f"prefix {foo("#me: literal")} tail"\nf() #me: real'],
  ["java", 'class E { String s="/*me: literal*/"; void f(){ g(); /*me: real*/ } }'],
  ["go", 'package main\nfunc f(){ value:=`/*me: literal */`; println(value) //me: real\n}'],
  ["ruby", 'value=<<END\n#me: literal\nEND\nputs(value) #me: real'],
  ["shellscript", 'cat <<END\n#me: literal\nEND\necho ready #me: real'],
  ["css", 'a { content: "/*me: literal */"; /*me: real*/ }'],
  ["php", '<?php $value="/*me: literal */"; f(); /*me: real*/'],
  ["typescript", 'const value: string="/*me: literal */"; f(); /*me: real*/'],
  ["typescriptreact", 'const el=<p>/*me: literal */</p>; f(); /*me: real*/'],
  ["javascript", 'if (x) /[/*me: regex content */]/.test(x); f(); /*me: real*/'],
  ["jsonc", '{"s":"/*me: literal*/"} /*me: real*/']
])("language positive and literal regression: %s", (languageId, text) => {
  for (const eol of ["\n", "\r\n"]) expect(inlineNoteSpans(text.replace(/\n/g, eol), markers, false, undefined, languageId).map(s => s.note.trim())).toEqual(["real"]);
});
it("C# actual files keep string bytes and real Git diff, LF/CRLF", () => {
  const dir = mkdtempSync(join(tmpdir(), "cjt-csharp-literals-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  try {
    git("init", "-q"); writeFileSync(join(dir, ".gitattributes"), "*.cs -text\n");
    for (const eol of ["\n", "\r\n"]) for (const source of csharp) for (const token of ["/*me: not a note */", "//me: not a note"]) {
      const original = Buffer.from(source.replace("TOKEN", token) + eol + "next();" + eol);
      writeFileSync(join(dir, "sample.cs"), original); git("add", ".");
      writeFileSync(join(dir, "sample.cs"), collapse(original.toString("utf8"), "csharp"));
      expect(readFileSync(join(dir, "sample.cs"))).toEqual(original);
      expect(git("diff", "--exit-code", "--", "sample.cs")).toBe("");
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it.each(["plaintext", "unregistered-language"])("unavailable grammar never inherits C/JS: %s", language => {
  let blocked: number | undefined;
  expect(inlineNoteSpans("f(); /*me: body*/", markers, false, at => { blocked = at; }, language)).toEqual([]);
  expect(blocked).toBe(0);
});
it("empty vocabulary cannot imply deletion", () => {
  let blocked: number | undefined;
  expect(inlineNoteSpans("f();", [], false, at => { blocked = at; })).toEqual([]);
  expect(blocked).toBe(0);
});
it.each(["\u0085", "\u2028", "\u2029", "\r"])("unmodeled EOL %j cannot swallow production code", terminator => {
  const source = "//me: note" + terminator + "runProduction();\nnext();";
  for (const language of ["javascript", "typescript", "csharp", "cpp", "python"]) {
    let blocked: number | undefined;
    expect(inlineNoteSpans(source, markers, false, at => { blocked = at; }, language)).toEqual([]);
    expect(blocked).toBe(0);
    expect(collapse(source, language)).toBe(source);
  }
});
it.each([
  ["java", 'class E { String s=\\u0022/*me: literal */\\u0022; }'],
  ["c", 'const char *s="??/"; /*me: real*/'],
  ["cpp", '/\\\n*me: translated comment */']
])("translation phase uncertainty preserves source: %s", (language, source) => {
  expect(collapse(source, language)).toBe(source);
});

it.each([
  ["kotlin", 'val s = "/*me: literal */"\nfun f(){ call(); /*me: real*/ }'],
  ["scala", 'object E { val s="/*me: literal */"; def f()={ call(); /*me: real*/ } }'],
  ["swift", 'let s = "/*me: literal */"\nf() //me: real'],
  ["dart", 'void main(){ var s="/*me: literal */"; f(); /*me: real*/ }'],
  ["lua", 'local s=[=[--me: literal]=]\nf() --me: real'],
  ["toml", 's="""#me: literal"""\nn=1 #me: real'],
  ["powershell", '$s="ordinary #me: literal"\nWrite-Output ok #me: real']
])("supplemental grammar retains ordinary string support: %s", (language, source) => {
  for (const eol of ["\n", "\r\n"]) expect(inlineNoteSpans(source.replace(/\n/g, eol), markers, false, undefined, language).map(s => s.note.trim())).toEqual(["real"]);
});
it.each([
  ["lua", '--[[ ordinary --me: text ]]\nf()'],
  ["lua", '--[=[ ordinary\n--me: text\n]=]\nf()'],
  ["ruby", '=begin\n#me: ordinary\n=end\nputs(1)'],
  ["powershell", '<#\n#me: ordinary\n#>\nWrite-Output ok'],
  ["shellscript", '#!/bin/sh #me: interpreter argument\necho ready']
])("ordinary long comments/shebang never become line notes: %s", (language, source) => {
  expect(inlineNoteSpans(source, markers, false, undefined, language)).toEqual([]);
});

it.each([
  ["yaml", 's: "#me: literal"\nn: 1 #me: real'],
  ["yaml", 's: |\n  #me: literal\nn: 1 #me: real'],
  ["haskell", 's = "--me: literal"\nf = 1 --me: real'],
  ["haskell", '{- outer {- --me: literal -} -}\nf = 1 --me: real']
])("upstream current grammar string/long comments: %s", (language, source) => {
  for (const eol of ["\n", "\r\n"]) expect(inlineNoteSpans(source.replace(/\n/g, eol), markers, false, undefined, language).map(s => s.note.trim())).toEqual(["real"]);
});

it("dynamic Make contexts preserve the document instead of guessing comment ranges", () => {
  let blocked: number | undefined;
  expect(inlineNoteSpans(".RECIPEPREFIX := $(UNKNOWN)\nN := 1 #me: real\n", markers, false, at => { blocked = at; }, "makefile")).toEqual([]);
  expect(blocked).toBe(0);
});

it.each(['local x=1\nf() --me: real\n','return 1 --me: real\n'])("current Lua grammar handles numeric syntax after all language loads: %s",source=>{
  expect(inlineNoteSpans(source,markers,false,undefined,"lua").map(s=>s.note.trim())).toEqual(["real"]);
});
