import { expect, it } from "vitest";
import { commentRanges, ensureCommentLanguage } from "../../src/lodestar/commentRanges";
import { inlineNoteSpans } from "../../src/lodestar/inlineNote";

it.each(["\n", "\r\n"])("Make assignment comments retain exact source offsets (%j)", async eol => {
  expect(await ensureCommentLanguage("makefile")).toBe(true);
  const source = `NAME := 😀  #me: actual${eol}all:${eol}\t@echo '#me: shell string'${eol}`;
  const spans = inlineNoteSpans(source, ["#me:"], false, undefined, "makefile");
  expect(spans.map(s => s.note)).toEqual(["actual"]);
  expect(source.slice(spans[0].start, spans[0].end)).toBe("#me: actual");
  expect(source.slice(0, spans[0].removeStart) + source.slice(spans[0].removeEnd)).toBe(source.replace("  #me: actual", ""));
});

it.each([
  [String.raw`A = escaped\#me: literal #me: real`, ["real"]],
  [String.raw`A = backslash\\#me: real`, ["real"]],
  ["A = $(subst #me: literal,other,$(VALUE)) #me: real", ["real"]],
  ["A = ${value#me: literal} #me: real", ["real"]],
  [String.raw`A = \$(value#me: literal) #me: real`, ["real"]],
  ["A = $#me: literal #me: real", ["real"]],
  ["A = '$$#me: real'", ["real'"]],
  ["define BODY\n#me: literal\ndefine INNER\n#me: inner\nendef\nendef\nA=1 #me: real", ["real"]],
  ["all:; @echo '#me: shell string'\nA=1 #me: real", ["real"]],
  ["A := value; #me: real", ["real"]],
  [".RECIPEPREFIX := >\nall:\n>echo '#me: literal'\nA=1 #me: real", ["real"]],
  ["all:\n\tprintf text \\\n#me: shell continuation\nA=1 #me: real", ["real"]],
  ["#me: continued \\\nnot executable\nA=1 #me: real", ["real"]],
  ["A=one \\\n two #me: real", ["real"]]
  ,["define BODY\n#me: literal\nendef\n.RECIPEPREFIX := d\nall:\ndecho '#me: recipe'\nA=1 #me: real", ["real"]]
] as [string, string[]][])("Make lexical contexts: %s", (source, notes) => {
  expect(inlineNoteSpans(source, ["#me:"], false, undefined, "makefile").map(s => s.note)).toEqual(notes);
});

it.each([
  "A=$(unclosed #me: literal",
  "define BODY\n#me: literal",
  ".RECIPEPREFIX := $(DYNAMIC)\n#me: uncertain",
  "$(eval .RECIPEPREFIX := >)\n#me: uncertain"
  ,"define .RECIPEPREFIX\n>\nendef\n#me: uncertain"
  ,"include external.mk\n#me: uncertain"
  ,"ifdef CUSTOM\n.RECIPEPREFIX := >\nendif\n#me: uncertain"
  ,"$(NAME) = >\n#me: uncertain"
  ,"$(NAME) := >\n#me: uncertain"
  ,"$N := >\n#me: uncertain"
  ,".RECIPEPREFIX := >\nundefine .RECIPEPREFIX\nall:\n\techo '#me: literal'"
  ,"override .RECIPEPREFIX := >\n.RECIPEPREFIX := d\nall:\n>echo '#me: literal'"
])("uncertain Make contexts preserve source: %s", source => {
  expect(commentRanges(source, "makefile").ok).toBe(false);
});

it.each(["\n", "\r\n"])("eval mentioned only inside Make comments is not executed (%j)", eol => {
  for (const source of [
    `# Documentation: $(eval .RECIPEPREFIX := >)${eol}A := 1 #me: real${eol}`,
    `A := 1 #me: explain $(eval variable) and \${eval other}${eol}`,
  ]) {
    const spans = inlineNoteSpans(source, ["#me:"], false, undefined, "makefile");
    expect(commentRanges(source, "makefile").ok).toBe(true);
    expect(spans.length).toBe(1);
    expect(source.slice(spans[0].start, spans[0].end)).toContain("#me:");
  }
});
it.each([
  "A := $(eval .RECIPEPREFIX := >)\n#me: uncertain",
  "A := $(if $(X),$(eval .RECIPEPREFIX := >))\n#me: uncertain",
  "A := ${eval .RECIPEPREFIX := >}\n#me: uncertain",
])("real Make eval must still preserve source: %s", source => {
  expect(commentRanges(source, "makefile").ok).toBe(false);
});
