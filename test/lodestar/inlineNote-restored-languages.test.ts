import { describe, expect, it } from "vitest";
import { commentRanges } from "../../src/lodestar/commentRanges";
import { inlineNoteSpans, inlineNoteDisplay } from "../../src/lodestar/inlineNote";
const markers=["#me:","--me:","/*me:"];
const fixtures: [string,string][]=[
 ["perl",'my $s="#me: literal";\nf(); #me: real\n'],
 ["perl",'my $s=q{#me: literal};\nf(); #me: real\n'],
 ["perl",'my $s=qq{#me: literal};\nf(); #me: real\n'],
 ["perl",'my $s=qr{#me: literal};\nf(); #me: real\n'],
 ["perl","my $s=<<'END';\n#me: literal\nEND\nf(); #me: real\n"],
 ["perl",'=pod\n#me: ordinary\n=cut\nf(); #me: real\n'],
 ["r",'x <- "#me: literal"\nf() #me: real\n'],
 ["r",'x <- r"(raw " #me: literal)"\nf() #me: real\n'],
 ["r",'x <- r"---[raw " #me: literal]---"\nf() #me: real\n'],
 ["dockerfile",'FROM alpine\nRUN echo "#me: literal"\n#me: real\n'],
 ["dockerfile",'FROM alpine\nRUN echo "#me: literal" #me: shell data\n#me: real\n'],
 ["coffeescript",'x = "😀#me: literal"\nf() #me: real\n'],
 ["coffeescript",'x = """#me: literal"""\nf() #me: real\n'],
 ["coffeescript",'x = "#{foo("#me: literal")}"\nf() #me: real\n'],
 ["coffeescript",'###\n#me: ordinary\n###\nf() #me: real\n'],
 ["coffeescript",'re = /// [#] me: literal #me: regex comment\n///\nf() #me: real\n'],
 ["coffeescript",'js = `const x="#me: literal";`\nf() #me: real\n']
];
describe.each(["\n","\r\n"])("restored provider %j",eol=>{
 it.each(fixtures)("%s protects literals/ordinary blocks and converts real note: %s",(language,source)=>{
  const text=source.replace(/\n/g,eol);
  expect(commentRanges(text,language).ok).toBe(true);
  const spans=inlineNoteSpans(text,markers,false,undefined,language);
  expect(spans.map(s=>s.note.trim())).toEqual(["real"]);
  const span=spans[0];
  for(const appearance of [false,true]){
   inlineNoteDisplay(span.note,appearance);
   const clean=text.slice(0,span.removeStart)+text.slice(span.removeEnd);
   expect(clean).not.toContain(span.marker+' real');
   // All content preceding the actual private comment remains byte-identical,
   // except its immediately adjacent separator spaces/Tabs.
   expect(clean.startsWith(text.slice(0,span.removeStart))).toBe(true);
  }
 });
});
it("Perl data sections are not executable-code comments",()=>{
 const source='f();\n__DATA__\n#me: data\n';
 expect(inlineNoteSpans(source,markers,false,undefined,"perl")).toEqual([]);
});
it.each([
 ["coffeescript",'x = "unterminated #me: literal'],
 ["r",'x <- "unterminated #me: literal'],
 ["perl",'my $s="unterminated #me: literal'],
])("incomplete %s literal protects entire snapshot",(language,text)=>{
 let blocked:number|undefined;
 expect(inlineNoteSpans(text,markers,true,at=>{blocked=at},language)).toEqual([]);
 expect(blocked).toBe(0);
});
it("computed Make recipe prefixes remain an explicit gap",()=>{
 expect(commentRanges('.RECIPEPREFIX := $(UNKNOWN)\nN := 1 #me: real\n',"makefile").ok).toBe(false);
});

it("Dockerfile LF heredoc protects literal marker and handles following note",()=>{
 const source="FROM alpine\nRUN <<EOF\n#me: literal\nEOF\n#me: real\n";
 expect(inlineNoteSpans(source,markers,false,undefined,"dockerfile").map(s=>s.note.trim())).toEqual(["real"]);
});
it("Dockerfile CRLF heredoc maps only the real outside comment to raw UTF-16",()=>{
 const source="FROM alpine\r\nRUN <<EOF\r\n#me: literal 😀\r\nEOF\r\n#me: real\r\n";
 const spans=inlineNoteSpans(source,markers,false,undefined,"dockerfile");
 expect(spans.map(s=>s.note.trim())).toEqual(["real"]);
 expect(source.slice(spans[0].start,spans[0].end)).toBe("#me: real");
 expect(spans[0].start).toBe(source.lastIndexOf("#me:"));
 expect(source.slice(0,spans[0].removeStart)+source.slice(spans[0].removeEnd)).toBe("FROM alpine\r\nRUN <<EOF\r\n#me: literal 😀\r\nEOF\r\n");
});

it("SQL dialect ambiguity never deletes valid MySQL minus/unary-minus code",()=>{
 const source="select 1--x * price from t;\n";
 let blocked:number|undefined;
 expect(inlineNoteSpans(source,["--x"],false,at=>{blocked=at},"sql")).toEqual([]);
 expect(blocked).toBe(0);expect(commentRanges(source,"sql").ok).toBe(false);
});
