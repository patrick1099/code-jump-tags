import { expect, it } from "vitest";
import { commentRanges } from "../../src/lodestar/commentRanges";
import { inlineNoteSpans } from "../../src/lodestar/inlineNote";
const markers = ["//me:", "/*me:"];
function notes(text: string, lang = "c") { return inlineNoteSpans(text, markers, false, undefined, lang); }
it.each(["\n", "\r\n"])("independent comments survive legal macros and unrelated parse errors %j", eol => {
  for (const prefix of ['#define ADD(a,b) \\\n ((a)+(b))', 'void broken(void) { x = ; }', '__root const unsigned char x=0;']) {
    const before = prefix.replace(/\n/g, eol) + eol + 'void f(void) {' + eol + '  int x=0;' + eol + '}';
    const source = before.replace('int x=0;', 'int x=0; //me: memo');
    const spans = notes(source);
    expect(spans.map(s => s.note)).toEqual(['memo']);
    let clean = source;
    for (const s of spans.reverse()) clean = clean.slice(0, s.removeStart) + clean.slice(s.removeEnd);
    expect(clean).toBe(before);
  }
});
it.each(["c", "cpp"])("spliced literal/comment delimiters are not editable %s", lang => {
  for (const prefix of [
    'const char *s="first\\\n//me: literal";',
    '/\\\n/me: continued comment',
    '//me: continued \\\nrun();',
    '/*me: continued \\\nbody */',
    'const char *s="/*me: literal*/";'
  ]) {
    const source=prefix+'\nint safe; //me: real';
    expect(notes(source,lang).map(s=>s.note)).toEqual(prefix.startsWith('/') ? [] : ['real']);
  }
});
it("raw strings protect source even when phase 2 would invent a terminator", () => {
  for (const prefix of [
    'auto s=R"tag(/*me: fake*/ //me: fake)tag";',
    'auto s=R"x(body )\\\nx"; //me: fake\n)x";',
    'auto s=u8R"(//me: fake\n/*me: fake*/)";',
  ]) expect(notes(prefix+'\nint safe; //me: real', 'cpp').map(s=>s.note)).toEqual(['real']);
});
it("numbers, include paths and quoted escapes do not cause lexical confusion", () => {
  for (const prefix of ['auto n=1\'000;', '#include <folder//me:file.h>', 'char c=\'\\\'\';', 'const char *s="\\\"//me: fake";']) {
    expect(notes(prefix+'\nint safe; //me: real', 'cpp').map(s=>s.note)).toEqual(['real']);
  }
});
it("unfinished literal or block never gives recovery comment deletion authority", () => {
  for (const tail of ['char *s="oops\n//me: fake', '/* unfinished\n//me: fake', 'auto s=R"(unfinished\n//me: fake']) {
    expect(commentRanges('int safe; //me: real\n'+tail,'cpp').ok).toBe(false);
  }
});
it("translation handling never returns stale ranges after editing", () => {
  const valid='#define F \\\n1\nint safe; //me: real';
  expect(notes(valid)).toHaveLength(1);
  expect(notes('"'+valid)).toHaveLength(0);
  expect(notes(valid)).toHaveLength(1);
  expect(commentRanges('??/\n//me: fake','c').ok).toBe(false);
});

it("spliced comment snapshots block document reconciliation to preserve bindings", () => {
  const source = '#define F \\\n  //me: macro note\nint safe; //me: real';
  expect(commentRanges(source, 'c').ok).toBe(false);
});
it.each(['c', 'cpp'])("header-name operators never expose embedded markers %s", language => {
  for (const prefix of [
    '#if __has_include(<foo//me: fake.h>)\n#endif',
    '#if __has_include_next(<foo/*me: fake*/.h>)\n#endif',
    '#if __has_embed(<foo//me: fake.bin>)\n#endif',
    '#if __has_include /* gap */ ( /* gap */ <foo//me: fake.h>)\n#endif',
    '%:include <foo//me: fake.h>',
    '#include /* gap */ <foo//me: fake.h>',
    '/* gap */ #include <foo//me: fake.h>',
    '/* gap\n continued */ #include <foo//me: fake.h>',
    '#include_next <foo/*me: fake*/.h>',
    '#embed <foo//me: fake.bin>',
    '#import <foo//me: fake.h>',
    'import <foo//me: fake.h>;'
  ]) {
    if (language === 'c' && prefix.startsWith('import')) continue;
    for (const eol of ['\n','\r\n']) {
      const source = prefix.replace(/\n/g,eol) + eol + 'int safe; //me: real';
      const found = notes(source,language);
      expect(found.every(s=>s.note === 'real'), prefix).toBe(true);
      expect(found.every(s=>s.start > prefix.length), prefix).toBe(true);
    }
  }
});
it("simple include probe preserves unrelated real note", () => {
  const source='#if __has_include(<foo//me: fake.h>)\n#endif\nint safe; //me: real';
  expect(notes(source,'cpp').map(s=>s.note)).toEqual(['real']);
});
