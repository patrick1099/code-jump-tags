import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fullMarkers, inlineNoteSpans, inlineNoteDisplay, stripInlineNotesFromText, toInlineText, followInlineNoteRows, inlineTagsAt, inlineNoteAnchor } from "../../src/lodestar/inlineNote";
import { TagNode, TreeNode } from "../../src/lodestar/types";

const M = [...fullMarkers("//", ["me:", "?:"]), ...fullMarkers("/*", ["me:", "?:"])];
function collapse(text: string, languageId?: string) {
  for (const initial of inlineNoteSpans(text, M, false, undefined, languageId).reverse()) {
    const s = inlineNoteSpans(text, M, false, undefined, languageId).find(s => s.start === initial.start)!;
    text = text.slice(0, s.removeStart) + text.slice(s.removeEnd);
  }
  return text;
}

describe.each(["\n", "\r\n"])("block parsing and exact removal EOL %j", eol => {
  it.each(["", "  ", "\t", " \t  "])("cleans only separator %j", sep => {
    const original = `  f();${eol}g();${eol}`;
    for (const note of ["//me: memo", "/*me: memo */", `/*me:${eol} * first * p${eol} * **bold**${eol} */`, `/*?:first${eol}second*/`]) {
      expect(collapse(`  f();${sep}${note}${eol}g();${eol}`)).toBe(original);
    }
  });
  it("removes exclusive block rows, preserving original blank rows", () => {
    const original = `f();${eol}${eol}  g();${eol}`;
    const edited = `f();${eol}${eol}  /*me:${eol} * note${eol} */${eol}  g();${eol}`;
    const span = inlineNoteSpans(edited, M)[0];
    expect(span.standalone).toBe(true);
    expect(span.note).toBe(`${eol} * note${eol} `);
    expect(collapse(edited)).toBe(original);
  });
  it("preserves code after the closing delimiter", () => {
    expect(collapse(`  f();  /*me: first${eol}second */ g();${eol}`)).toBe(`  f(); g();${eol}`);
    expect(collapse(`  /*me: note */g();${eol}`)).toBe(`  g();${eol}`);
  });
  it("exclusive EOF block preserves preceding EOL without provenance", () => {
    expect(collapse(`f();${eol}/*me:${eol}note*/`)).toBe(`f();${eol}`);
    expect(collapse(`f();${eol}${eol}/*me:note*/`)).toBe(`f();${eol}${eol}`);
    expect(inlineNoteSpans(`f();${eol}/*me:note*/`, M)[0].placement).toBe("after");
  });
  it("preserves body and stars through repeated expansion/collapse", () => {
    const code = "  f();";
    const note = `${eol} * a * b${eol} * **bold** and *ptr${eol} `;
    for (const experimental of [false, true]) {
      let clean = code;
      for (let i = 0; i < 6; i++) {
        const expanded = toInlineText(clean, note, "/*?:");
        const span = inlineNoteSpans(expanded, M)[0];
        expect(span.note).toBe(note);
        inlineNoteDisplay(span.note, experimental);
        clean = collapse(expanded);
        expect(clean).toBe(code);
      }
    }
  });
  it("canonical text hides all private rows but keeps coordinates", () => {
    const raw = `f();  /*me:${eol} * secret${eol} */${eol}g();`;
    expect(stripInlineNotesFromText(raw, M)).toBe(`f();${eol}${eol}${eol}g();`);
    expect(stripInlineNotesFromText(`  /*me:secret*/g();`, M)).toBe("  g();");
  });
  it("existing trailing whitespace is deliberately cleaned, expanded save differs", () => {
    const original = `f();  ${eol}`;
    const expanded = `f();  //me: memo${eol}`;
    expect(collapse(expanded)).toBe(`f();${eol}`);
    expect(collapse(expanded)).not.toBe(original);
    expect(expanded).not.toBe(collapse(expanded));
  });
});

describe("lexical guards and editing bounds", () => {
  it.each([
    'const s = "/*me: not a note */";',
    "const s = '//me: not a note';",
    'const s = `/*me: not a note */`;',
    'const s = "escaped \\" //me: still string";',
    'const s = R"tag(raw " /*me: private */ )tag";',
    'const s = r#"raw " /*me: private */"#;',
    'const s = """raw " /*me: private */""";',
    "const s = '''raw ' /*me: private */''';",
    'const re = /[/*]me: text [*/]/;',
    'if (x) /[/*me: regex content */]/.test(x);',
    '/* outer /* inner */ /*me: ordinary Rust comment */ tail */',
    '/* outer /*me: nested private-looking */ tail */',
    'else /[/*me: regex content */]/.test(x);',
    "/* ordinary /*me: ignored */",
    "// ordinary /*me: ignored */",
    "/* ordinary\n//me: ignored\n*/",
    "/*me: unfinished\n * still editing",
    "/* ordinary unfinished\n//me: ignored"
  ])("leaves protected text %j", text => {
    expect(inlineNoteSpans(text, M)).toEqual([]);
    expect(collapse(text)).toBe(text);
  });
  it("tracks complete and unfinished blocks across interior newline/moves", () => {
    const text = "code(); /*me:\n * first\n * second\n */";
    const active = inlineNoteSpans(text, M, true)[0];
    expect([active.startLine, active.endLine]).toEqual([0, 3]);
    let blocked: number | undefined;
    expect(inlineNoteSpans(text.slice(0, -3), M, true, at => { blocked = at; })).toEqual([]);
    expect(blocked).toBe(0); // Incomplete parses never authorize source deletion.
  });

  it("retains ordinary comment before the private line marker", () => {
    expect(collapse("f(); // original  //me: memo")).toBe("f(); // original");
  });
  it("only recognizes configured markers and retains literal body stars", () => {
    expect(inlineNoteSpans("/*me: note*/", ["/*?"])).toEqual([]);
    expect(inlineNoteSpans("/*?: * ** *ptr */", M)[0].note).toBe(" * ** *ptr ");
  });
  it("same-start longer marker wins", () => {
    expect(inlineNoteSpans("/*ab note*/", ["/*a", "/*ab"])[0].marker).toBe("/*ab");
  });
  it("row shifts apply equally to hidden formal tags and private tags", () => {
    const tag = (id: string, inline = false): TagNode => ({ type: "tag", id, file: "a.js", line: 3, note: "raw note", original: "code();", text: "code();", createdAt: "2026-11-17", inline });
    const formal = tag("formal");
    const privateTag = tag("private", true);
    const other = { ...tag("other"), file: "other.js" };
    const nodes: TreeNode[] = [{ type: "folder", id: "hidden", title: "hidden", hidden: true, children: [formal, privateTag, other] }];
    followInlineNoteRows(nodes, "a.js", "a();\n\n\n\nb();\ncode();", [{ start: 1, end: 1, endChar: 0, delta: 3 }]);
    expect([formal.line, privateTag.line, other.line]).toEqual([6, 6, 3]);
    followInlineNoteRows(nodes, "a.js", "a();\nb();\ncode();", [{ start: 1, end: 4, endChar: 0, delta: -3 }]);
    expect([formal.line, privateTag.line, other.line]).toEqual([3, 3, 3]);
    for (const node of [formal, privateTag, other]) {
      expect(node.original).toBe("code();");
      expect(node.note).toBe("raw note");
    }
  });
});

describe("decoration-only comment appearance", () => {
  it("defaults are ordinary display; experiment strips one decorative star only", () => {
    const raw = "\n * a * b\n * **bold** and *ptr\n ";
    expect(inlineNoteDisplay(raw, false)).toEqual({ text: "* a * b", hover: raw });
    expect(inlineNoteDisplay(raw, true)).toEqual({ text: "/* a * b · **bold** and *ptr */", hover: "/*\n * a * b\n * **bold** and *ptr\n */" });
    expect(inlineNoteDisplay("* ptr", true).text).toBe("// * ptr");
    expect(raw).toBe("\n * a * b\n * **bold** and *ptr\n ");
  });
  it("adds exactly one decorative star to unadorned multiline display", () => {
    expect(inlineNoteDisplay("first\nsecond", true).hover).toBe("/*\n * first\n * second\n */");
  });
});

it("byte equality plus real git diff, LF/CRLF and both appearance states", () => {
  const dir = mkdtempSync(join(tmpdir(), "cjt-byte-check-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  try {
    git("init", "-q");
    // Repository-local attributes fix the expected EOL for this fixture only.
    // No whitespace-ignore Git options/configuration are involved.
    writeFileSync(join(dir, ".gitattributes"), "*.js -text\n");
    for (const eol of ["\n", "\r\n"]) for (const experimental of [false, true]) {
      const original = Buffer.from(`  f();${eol}${eol}g();${eol}`);
      writeFileSync(join(dir, "sample.js"), original);
      git("add", ".");
      for (const note of ["//me: memo", "/*me: memo */", `/*me:${eol} * a * b${eol} * **bold**${eol} */`, `/*me:first${eol}second*/`]) {
        const edited = `  f(); \t ${note}${eol}${eol}g();${eol}`;
        inlineNoteDisplay(inlineNoteSpans(edited, M)[0].note, experimental);
        writeFileSync(join(dir, "sample.js"), collapse(edited));
        expect(readFileSync(join(dir, "sample.js"))).toEqual(original);
        expect(git("diff", "--exit-code", "--", "sample.js")).toBe("");
      }
      const protectedSource = Buffer.from(`/*me: Explain /* token */ runProduction(); // */${eol}next();${eol}`);
      // C-style blocks end at the first closer; executable suffix must survive.
      const protectedExpected = Buffer.from(` runProduction(); // */${eol}next();${eol}`);
      writeFileSync(join(dir, "protected.js"), protectedExpected);
      git("add", "protected.js");
      writeFileSync(join(dir, "protected.js"), collapse(protectedSource.toString("utf8")));
      expect(readFileSync(join(dir, "protected.js"))).toEqual(protectedExpected);
      expect(git("diff", "--exit-code", "--", "protected.js")).toBe("");
      for (const source of [
        'const text = `prefix ${`/*me: not note */`}`;',
        'const text = `prefix ${`//me: not note`}`;'
      ]) {
        const originalTemplate = Buffer.from(source + eol + 'next();' + eol);
        writeFileSync(join(dir, "template.js"), originalTemplate);
        git("add", "template.js");
        writeFileSync(join(dir, "template.js"), collapse(originalTemplate.toString("utf8")));
        expect(readFileSync(join(dir, "template.js"))).toEqual(originalTemplate);
        expect(git("diff", "--exit-code", "--", "template.js")).toBe("");
      }
      const eofOriginal = Buffer.from(`f();${eol}`);
      writeFileSync(join(dir, "eof.js"), eofOriginal);
      git("add", "eof.js");
      writeFileSync(join(dir, "eof.js"), collapse(`f();${eol}/*me: note*/`));
      expect(readFileSync(join(dir, "eof.js"))).toEqual(eofOriginal);
      expect(git("diff", "--exit-code", "--", "eof.js")).toBe("");
      // With a previously unterminated EOF, the same visible buffer has no EOL
      // provenance: preserving it intentionally reports a real Git difference.
      writeFileSync(join(dir, "no-final-eol.js"), "f();");
      git("add", "no-final-eol.js");
      writeFileSync(join(dir, "no-final-eol.js"), collapse(`f();${eol}/*me: note*/`));
      expect(readFileSync(join(dir, "no-final-eol.js"))).toEqual(Buffer.from(`f();${eol}`));
      expect(git("diff", "--", "no-final-eol.js")).not.toBe("");
      const exclusive = `  f();${eol}${eol}/*me:${eol} * memo${eol} */${eol}g();${eol}`;
      writeFileSync(join(dir, "sample.js"), collapse(exclusive));
      expect(readFileSync(join(dir, "sample.js"))).toEqual(original);
      expect(git("diff", "--exit-code", "--", "sample.js")).toBe("");
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

describe("separate notes sharing a code anchor", () => {
  it.each(["/*me:first*/\n/*me:second*/\nf();\ng();", "f(); /*me:first*/ /*me:second*/\ng();", "/*me:first*/ /*me:second*/\nf();\ng();"])("keeps every body and finds code identity %j", text => {
    const spans = inlineNoteSpans(text, M);
    expect(spans.map(s => s.note)).toEqual(["first", "second"]);
    const canonical = stripInlineNotesFromText(text, M);
    for (const span of spans) {
      const anchor = inlineNoteAnchor(canonical, span);
      expect(canonical.split("\n")[anchor.line]).toContain("f();");
    }
    expect(collapse(text)).toBe("f();\ng();");
  });
});

describe.each(["\n", "\r\n"])("grammar-proven nested boundaries %j", eol => {
  it.each(["/*me:", "/*?:"])("C/JS ends %s at first closer", marker => {
    const text = `${marker} Explain /* token */ runProduction(); // */${eol}next();`;
    const spans = inlineNoteSpans(text, M);
    expect(spans.map(s => s.note)).toEqual([" Explain /* token "]);
    expect(collapse(text)).toBe(` runProduction(); // */${eol}next();`);
  });
  it("ordinary nested Rust comments protect every inner marker", () => {
    const text = `/* outer /* inner */ /*me: ordinary Rust comment */ tail */${eol}fn f() { /*me: real*/ }`;
    expect(inlineNoteSpans(text, M, false, undefined, "rust").map(s => s.note)).toEqual([" real"]);
    expect(collapse(text, "rust")).toContain("/*me: ordinary Rust comment */");
  });
});

describe.each(["\n", "\r\n"])("template grammar protects nested literals %j", eol => {
  it.each([
    'const text = `prefix ${`/*me: not note */`}`;',
    'const text = `prefix ${`//me: not note`}`;',
    'const text = `prefix ${`inner ${`/*me: nested */`}`}`;',
    'const text = `prefix ${fn("/*me: not note */")}`;',
    'const text = tag`prefix ${`/*?: not note */`}`;',
    'const text = `escaped \\${/*me: literal */}`;',
    'const text = `escaped \\` /*me: literal */`;'
  ])("preserves literal bytes and still handles later notes: %s", source => {
    const text = source + eol + 'next(); /*me: later*/';
    expect(inlineNoteSpans(text, M).map(s => s.note)).toEqual([" later"]);
    expect(collapse(text)).toBe(source + eol + "next();");
  });
  it.each(['const text = `prefix ${unfinished', 'const text = `unfinished /*me: not note */'])
  ("incomplete parse protects complete snapshot: %s", source => {
    const text = source + eol + 'next(); /*me: later*/';
    let blocked: number | undefined;
    expect(inlineNoteSpans(text, M, true, at => { blocked = at; })).toEqual([]);
    expect(blocked).toBe(0);
    expect(collapse(text)).toBe(text);
  });
});
