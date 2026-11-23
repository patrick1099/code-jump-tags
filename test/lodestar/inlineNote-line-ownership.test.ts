import { describe, expect, it } from "vitest";
import { inlineNoteSpans, stripInlineNotesFromText, findMarker } from "../../src/lodestar/inlineNote";

const markers = ["//me:", "//private:", "/*me:"];
describe("one grammar line-comment owns its private body", () => {
  it.each(["\n", "\r\n"])("keeps subsequent markers in the body and preserves ordinary prefix %j", eol => {
    const source = `f(); // public prefix //me: old //me: new${eol}g();`;
    const spans = inlineNoteSpans(source, markers, false, undefined, "javascript");
    expect(spans).toHaveLength(1);
    expect(spans[0].note).toBe("old //me: new");
    expect(stripInlineNotesFromText(source, markers, "javascript")).toBe(`f(); // public prefix${eol}g();`);
  });
  it("takes the first registered marker, not a later alternate token", () => {
    const spans = inlineNoteSpans("f(); //private: first //me: second", markers, false, undefined, "javascript");
    expect(spans[0].marker).toBe("//private:");
    expect(spans[0].note).toBe("first //me: second");
  });
  it("does not merge separate grammar block comments", () => {
    const spans = inlineNoteSpans("f(); /*me: same*/ /*me: same*/", markers, false, undefined, "javascript");
    expect(spans).toHaveLength(2);
    expect(spans.map(s => s.note)).toEqual([" same", " same"]);
  });
  it("retains the public rightmost-marker helper contract", () => {
    expect(findMarker("//me: first //me: last", ["//me:"])?.start).toBe(12);
  });
});
