import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { commentRanges, clearCommentSnapshots } from "../../src/lodestar/commentRanges";
import { inlineNoteSpans, inlineNoteDisplay } from "../../src/lodestar/inlineNote";
const bodies=[
 'RUN <<EOF\n#me: literal 😀\necho "#me: string"\nEOF',
 "RUN <<'EOF'\n#me: literal\nEOF",
 'RUN <<-EOF\n\t#me: literal\n\tEOF',
 'COPY <<EOF /target\n#me: literal\nEOF',
 'RUN <<FIRST <<SECOND\n#me: first\nFIRST\n#me: second\nSECOND',
 "RUN <<'HEALTHCHECK NONE'\n#me: literal\nHEALTHCHECK NONE",
 'RUN <<"HEALTHCHECK NONE"\n#me: literal\nHEALTHCHECK NONE'
];
describe.each(["\n","\r\n"])("Docker heredoc raw boundary %j",eol=>{
 it.each(bodies)("only outside private comments convert: %s",body=>{
  const prefix=('FROM alpine\n#me: before\n'+body+'\n').replace(/\n/g,eol);
  const text=prefix+'#me: after'+eol+'RUN echo done'+eol;
  const spans=inlineNoteSpans(text,['#me:'],false,undefined,'dockerfile');
  expect(spans.map(s=>s.note)).toEqual(['before','after']);
  for(const span of spans)expect(text.slice(span.start,span.end)).toBe('#me: '+span.note);
  let clean=text;for(const span of [...spans].reverse())clean=clean.slice(0,span.removeStart)+clean.slice(span.removeEnd);
  expect(clean).toBe(('FROM alpine\n'+body+'\nRUN echo done\n').replace(/\n/g,eol));
 });
 it("unfinished terminator never exposes literal note-looking content",()=>{
  const text=('FROM alpine\nRUN <<EOF\n#me: literal\n#me: another literal\n').replace(/\n/g,eol);
  let blocked:number|undefined;
  expect(inlineNoteSpans(text,['#me:'],true,at=>{blocked=at},'dockerfile')).toEqual([]);
  expect(blocked).toBe(0);
 });
});
it("mixed physical LF/CRLF, style-only edits and heredoc fixes equal independent parses",()=>{
 const sources=[
  'FROM alpine\r\nRUN <<EOF\n#me: literal 😀\r\nEOF\n#me: outside\r\n',
  'FROM alpine\nRUN <<EOF\n#me: literal 😀\nEOF\n#me: outside\n',
  'FROM alpine\r\nRUN <<EOF\r\n#me: literal 😁\r\nEOF\r\n#me: changed\r\n',
  'FROM alpine\r\nRUN <<EOF\r\n#me: literal\r\n',
  'FROM alpine\r\nRUN <<EOF\r\n#me: literal\r\nEOF\r\n#me: fixed\r\n'
 ];
 clearCommentSnapshots();for(const source of sources){const incremental=commentRanges(source,'dockerfile');clearCommentSnapshots();expect(incremental).toEqual(commentRanges(source,'dockerfile'));}
});
it("heredoc content and EOL bytes survive real Git diff in both display states",()=>{
 const dir=mkdtempSync(join(tmpdir(),'cjt-docker-heredoc-'));const file=join(dir,'Dockerfile');
 const git=(...args:string[])=>execFileSync('git',['-C',dir,...args],{encoding:'utf8'});
 try{
  git('init','-q');writeFileSync(join(dir,'.gitattributes'),'* -text\n');
  for(const eol of ['\n','\r\n'])for(const appearance of [false,true])for(const body of bodies){
   const original=('FROM alpine\n'+body+'\nRUN echo done\n').replace(/\n/g,eol);writeFileSync(file,original);git('add','.');
   const edited=original.replace('RUN echo done','#me: real'+eol+'RUN echo done');
   const spans=inlineNoteSpans(edited,['#me:'],false,undefined,'dockerfile');expect(spans).toHaveLength(1);
   inlineNoteDisplay(spans[0].note,appearance);
   const span=spans[0],clean=edited.slice(0,span.removeStart)+edited.slice(span.removeEnd);writeFileSync(file,clean);
   expect(readFileSync(file)).toEqual(Buffer.from(original));expect(git('diff','--exit-code','--','Dockerfile')).toBe('');
  }
 }finally{rmSync(dir,{recursive:true,force:true})}
});

it.each(["\n","\r\n"])("complete delimiter lines are independently required despite a clean grammar tree %j",eol=>{
 const source=["FROM alpine","RUN <<'HEALTHCHECK NONE'","HEALTHCHECK NONE ","#me: payload","HEALTHCHECK NONE","#me: outside",""] .join(eol);
 const parsed=commentRanges(source,'dockerfile');
 expect(parsed.ok).toBe(false);expect(parsed.reason).toBe('docker-heredoc-boundary-unproven');
 expect(inlineNoteSpans(source,['#me:'],false,undefined,'dockerfile')).toEqual([]);
});
it.each(["\n","\r\n"])("plain heredoc preserves leading-tab near-terminator and body %j",eol=>{
 const source=['FROM alpine','RUN <<EOF','\tEOF','#me: payload','EOF','#me: outside',''].join(eol);
 const spans=inlineNoteSpans(source,['#me:'],false,undefined,'dockerfile');
 expect(spans.map(s=>s.note)).toEqual(['outside']);
 expect(source.slice(0,spans[0].removeStart)).toContain('\tEOF'+eol+'#me: payload');
});
