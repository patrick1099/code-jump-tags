import { expect, it } from "vitest";
import { commentRanges, ensureCommentLanguage } from "../../src/lodestar/commentRanges";
import { inlineNoteSpans } from "../../src/lodestar/inlineNote";

const markers = ["--me:", "/*me:"];
const notes = (text: string) => inlineNoteSpans(text, markers, false, undefined, "sqlite");

it("SQLite is explicit; an unconfigured SQL document is still preserved", async () => {
  expect(await ensureCommentLanguage("sqlite")).toBe(true);
  expect(commentRanges("SELECT 1--me: note", "sql").ok).toBe(false);
});

it.each(["\n", "\r\n"])("SQLite exact UTF-16 source restoration %j", eol => {
  const clean = `SELECT 'raw --me: literal 😀';${eol}SELECT 2;${eol}`;
  for (const raw of [
    clean.replace(";" + eol, ";  --me: real" + eol),
    clean.replace(";" + eol, ";\t /*me: real*/" + eol),
    clean.replace(";" + eol, `; /*me:${eol} * real${eol} * raw *ptr${eol} */` + eol)
  ]) {
    const spans = notes(raw);
    expect(spans).toHaveLength(1);
    expect(raw.slice(spans[0].start, spans[0].end)).toContain("me:");
    expect(Buffer.from(raw.slice(0, spans[0].removeStart) + raw.slice(spans[0].removeEnd))).toEqual(Buffer.from(clean));
  }
});

it.each([
  "SELECT 'it''s --me: literal'; --me: real",
  'SELECT "id""--me: literal"; --me: real',
  'SELECT `id``/*me: literal*/`; --me: real',
  'SELECT [id--me: literal]; --me: real',
  "SELECT 'multi\n--me: literal\nline'; --me: real",
  String.raw`SELECT '\'; --me: real`,
  "SELECT X'6162'; /*me: real*/",
  "SELECT $value(--me:literal); --me: real",
  "SELECT @value(/*me:literal*/); --me: real",
  "SELECT :value(--me:literal); --me: real",
  "SELECT $value::suffix(/*me:literal*/); --me: real",
  "SELECT ?1; --me: real",
  "/* ordinary /*me: literal */ SELECT 1; --me: real"
])("SQLite literal/parameter boundaries: %s", text => {
  expect(notes(text).map(span => span.note.trim())).toEqual(["real"]);
});

it("SQLite -- does not require the MySQL whitespace rule", () => {
  expect(notes("SELECT 1--me: real").map(s => s.note)).toEqual(["real"]);
});

it("an inline SQLite block cannot join surrounding executable tokens", () => {
  const text = "SELECT /*me: real*/1;";
  const span = notes(text)[0];
  expect(text.slice(0, span.removeStart) + text.slice(span.removeEnd)).toBe("SELECT 1;");
  for (const raw of ["SELECT/*me: real*/1;", "SELECT 1-/*me: real*/-2;", "SELECT 'a'/*me: real*/'b';"]) {
    let blocked: number | undefined;
    expect(inlineNoteSpans(raw, markers, false, at => { blocked = at; }, "sqlite")).toEqual([]);
    expect(blocked).toBeDefined();
  }
});

it.each([
  "SELECT 'unclosed --me: literal",
  'SELECT "unclosed /*me: literal*/',
  "SELECT `unclosed --me: literal",
  "SELECT [unclosed --me: literal",
  "SELECT $value(unclosed--me:literal",
  "/*me: unfinished",
  "SELECT 1;\0 --me: after terminator"
])("Unproven SQLite lexical context preserves the entire snapshot: %s", text => {
  expect(commentRanges(text, "sqlite").ok).toBe(false);
  expect(notes(text)).toEqual([]);
});
