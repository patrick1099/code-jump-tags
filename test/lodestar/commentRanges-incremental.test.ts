import { expect, it } from "vitest";
import { clearCommentSnapshots, commentRanges } from "../../src/lodestar/commentRanges";
const cases: [string,string[]][]=[
 ["javascript",['f(); /*me: body*/','const s="😀"; f(); /*me: body*/','const s="😁"; f(); /*me: changed*/','const s="/*me: literal*/";','const s="unterminated /*me: body*/','f(); /*me: fixed*/']],
 ["csharp",['f(); /*me: body*/','var s=$"{Foo("/*me: literal*/")}"; f(); /*me: body*/','var s="unterminated','f(); /*me: fixed*/']],
 ["cpp",['void f(){g(); /*me: body*/}','#include <vector>\nvoid f(){g(); /*me: body*/}','void f(){g("/*me: literal*/"); /*me: changed*/}']],
 ["python",['f() #me: body\n','x="😀"\nf() #me: body\n','x="😁"\nf() #me: changed\n','x="unterminated','f() #me: fixed\n']],
 ["java",['class E {void f(){g(); /*me: body*/}}','class E {String s="/*me: literal*/"; void f(){g(); /*me: changed*/}}']],
 ["perl",['f(); #me: body\n','my $s=<<\'END\';\n#me: literal\nEND\nf(); #me: body\n','my $s="unterminated','f(); #me: fixed\n']],
 ["r",['f() #me: body\n','x <- r"(raw " #me: literal)"\nf() #me: changed\n','x <- "unterminated','f() #me: fixed\n']],
 ["dockerfile",['FROM alpine\n#me: body\n','FROM alpine\nRUN <<EOF\n#me: literal\nEOF\n#me: changed\n','FROM alpine\n#me: fixed\n']],
 ["rust",['fn f(){ /*me: body*/ }','/* outer /*me: literal*/ */\nfn f(){ /*me: changed*/ }']]
];
it.each(cases)("incremental %s equals independent full parses, including syntax errors and fixes",(language,sources)=>{
 for(const eol of ["\n","\r\n"]){
  clearCommentSnapshots();
  for(const source of sources){
   const text=source.replace(/\n/g,eol);
   const incremental=commentRanges(text,language);
   clearCommentSnapshots();
   const independent=commentRanges(text,language);
   expect(incremental).toEqual(independent);
  }
 }
});
it("many localized edits keep exact UTF-16 ranges and never reuse old note content",()=>{
 for(const eol of ["\n","\r\n"]){
  clearCommentSnapshots();
  for(let i=0;i<50;i++){
   const literal=i%2?'😀':'😁';
   const text=Array.from({length:30},(_,n)=>`const s${n}="${literal}"; f(); /*me: body ${n===i%30?i:n}*/`).join(eol);
   const result=commentRanges(text,"javascript");
   expect(result.ok).toBe(true);expect(result.comments).toHaveLength(30);
   for(const c of result.comments)expect(text.slice(c.start,c.end)).toBe(c.text);
   clearCommentSnapshots();expect(result).toEqual(commentRanges(text,"javascript"));
  }
 }
});
