// Required compatibility: real comments after ordinary syntax must keep working.
// These regressions previously failed under the withdrawn handwritten policy.
import { expect, it } from "vitest";
import { inlineNoteSpans } from "../../src/lodestar/inlineNote";

it.each([
  ["cpp", '#include <stdio.h>\nint main(){ puts("text"); /*me: real*/ return 0; }', ["//me:", "/*me:"]],
  ["csharp", 'var text = "ordinary";\nf(); /*me: real*/', ["//me:", "/*me:"]],
  ["python", 'text = "ordinary"\nf() #me: real', ["#me:"]],
  ["java", 'class Example { String s="ordinary"; void f(){ g(); /*me: real*/ } }', ["//me:", "/*me:"]],
  ["javascript", 'const text="ordinary";\nf(); /*me: real*/', ["//me:", "/*me:"]]
])("required compatibility: %s still accepts real notes after ordinary syntax", (languageId, text, markers) => {
  expect(inlineNoteSpans(text as string, markers as string[], false, undefined, languageId as string).map(s => s.note.trim())).toEqual(["real"]);
});
