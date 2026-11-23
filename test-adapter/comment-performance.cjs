// Synthetic provider measurements only; no GUI or user-workspace acceptance.
const fs=require('fs'),path=require('path'),assert=require('assert'),{performance}=require('perf_hooks');
const api=require(process.argv[2]),assets=process.argv[3],output=process.argv[4];
api.configureCommentAssets(async name=>fs.promises.readFile(path.join(assets,name)));
const units={
 javascript:'function f_INDEX(){ call("normal"); /*me: note*/ }\n',
 cpp:'void f_INDEX(){ call("normal"); /*me: note*/ }\n',
 csharp:'void f_INDEX(){ call("normal"); /*me: note*/ }\n',
 python:'def f_INDEX():\n    value="normal"\n    return value #me: note\n',
 java:'class F_INDEX { String value="normal"; void f(){ g(); /*me: note*/ } }\n',
 perl:'sub f_INDEX { my $value="normal"; return $value; #me: note\n}\n',
 r:'f_INDEX <- function(){ value <- "normal"; value #me: note\n}\n',
 dockerfile:'RUN echo "normal"\n#me: note\n',
 coffeescript:'f_INDEX = ->\n  value = "normal"\n  value #me: note\n'
};
const round=n=>Math.round(n*1000)/1000;
(async()=>{const results=[];for(const [language,unit]of Object.entries(units)){
 const loadStart=performance.now();assert.equal(await api.ensureCommentLanguage(language),true,language);
 const loadMs=performance.now()-loadStart;
 for(const notes of [1000,5000]){
  const source=(language==='dockerfile'?'FROM alpine\n':'')+Array.from({length:notes},(_,i)=>unit.replace(/INDEX/g,String(i))).join('');
  const times=[];
  for(let sample=0;sample<5;sample++){
   const changed=source+'\n'.repeat(sample+1),start=performance.now(),result=api.commentRanges(changed,language);times.push(performance.now()-start);
   assert.equal(result.ok,true,JSON.stringify({language,reason:result.reason}));assert.equal(result.comments.length,notes,language);
  }
  api.commentRanges(source,language);
  const at=source.indexOf('note',Math.floor(source.length/2)),localized=[];
  assert.ok(at>=0,language+' localized note fixture');
  for(let sample=0;sample<4;sample++){
   const changed=source.slice(0,at)+'note v'+sample+source.slice(at+4),start=performance.now(),result=api.commentRanges(changed,language);localized.push(performance.now()-start);
   assert.equal(result.ok,true,language);assert.equal(result.comments.length,notes,language);
   assert.ok(result.comments.some(c=>c.text.includes('note v'+sample)),language+' changed body');
  }
  const cachedSource=source+'\n'.repeat(5);api.commentRanges(cachedSource,language);
  const cacheStart=performance.now();for(let i=0;i<1000;i++)assert.equal(api.commentRanges(cachedSource,language).ok,true);
  results.push({language,notes,chars:source.length,grammarLoadMs:round(loadMs),changedMs:times.map(round),maxChangedMs:round(Math.max(...times)),localizedMs:localized.map(round),maxLocalizedMs:round(Math.max(...localized)),cacheMeanMs:round((performance.now()-cacheStart)/1000),rssMiB:round(process.memoryUsage().rss/1048576)});
 }
}
const report={kind:'synthetic pure provider; five size/tail snapshots, four localized middle-note edits, 1000 exact-cache reads per case',node:process.versions.node,v8:process.versions.v8,results};
fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({performanceReport:output,node:report.node,cases:results.length,maxChangedMs:Math.max(...results.map(r=>r.maxChangedMs)),peakRssMiB:Math.max(...results.map(r=>r.rssMiB))}));
})().catch(e=>{console.error(e);process.exitCode=1});
