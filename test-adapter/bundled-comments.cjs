// Tests packaged runtime/asset loading in Node and a worker-like VM. No VS Code.
const webpack=require('webpack'),fs=require('fs'),path=require('path'),os=require('os'),vm=require('vm'),assert=require('assert');
const root=process.cwd(),out=fs.mkdtempSync(path.join(os.tmpdir(),'cjt-bundled-comments-'));
const configurations=['node','webworker'].map(target=>({mode:'production',target,entry:path.join(root,'src/lodestar/commentRanges.ts'),output:{path:out,filename:target+'.cjs',libraryTarget:'commonjs2'},resolve:{extensions:['.ts','.js'],fallback:{fs:false,module:false,path:require.resolve("path-browserify")}},module:{rules:[{test:/\.ts$/,exclude:/node_modules/,use:[{loader:'ts-loader',options:{transpileOnly:true}}]}]}}));
const fixtures=[
 ['javascript','const x=`prefix ${`/*me: literal*/`}`; f(); /*me: real*/',['/*me: real*/']],
 ['csharp','var x=$"{Foo("/*me: literal*/")}"; f(); /*me: real*/',['/*me: real*/']],
 ['cpp','#include <vector>\nvoid f(){g("/*me: literal*/"); /*me: real*/}',['/*me: real*/']],
 ['python','x="ordinary"\r\nf() #me: real\r\n',['#me: real']],
 ['java','class E { String s="ordinary"; void f(){g(); /*me: real*/} }',['/*me: real*/']],
 ['yaml','s: "#me: literal"\nn: 1 #me: real',['#me: real']],
 ['perl','my $s=qr{#me: literal}; f(); #me: real\n',['#me: real']],
 ['r','x <- r"(raw " #me: literal)"\nf() #me: real\n',['#me: real']],
 ['dockerfile','FROM alpine\r\nRUN <<EOF\r\n#me: literal 😀\r\nEOF\r\n#me: real\r\n',['#me: real']],
 ['coffeescript','x = "#me: literal"\nf() #me: real\n',['#me: real']]
];
const compile=()=>new Promise((resolve,reject)=>webpack(configurations,(err,stats)=>err?reject(err):stats.hasErrors()?reject(Error(stats.toString({all:false,errors:true}))):resolve()));
(async()=>{try{
 await compile();
 let checks=0;
 for(const target of ['node','webworker']){
  let api;
  if(target==='node')api=require(path.join(out,target+'.cjs'));
  else {
   const context={module:{exports:{}},console,WebAssembly,TextDecoder,TextEncoder,Uint8Array,Int8Array,Uint16Array,Int16Array,Uint32Array,Int32Array,Float32Array,Float64Array,BigInt64Array,BigUint64Array,ArrayBuffer,DataView,setTimeout,clearTimeout,performance,URL};
   context.self=context;context.importScripts=()=>{};
   vm.runInNewContext(fs.readFileSync(path.join(out,target+'.cjs'),'utf8'),context,{filename:target+'.cjs'});
   api=context.module.exports;
  }
  api.configureCommentAssets(async name=>fs.promises.readFile(path.join(root,'dist/grammars',name)));
  for(const [language,source,expected]of fixtures){
   assert.equal(await api.ensureCommentLanguage(language),true,target+':'+language);
   const parsed=api.commentRanges(source,language);assert.equal(parsed.ok,true,JSON.stringify({target,language,parsed}));
   assert.deepStrictEqual(Array.from(parsed.comments,c=>c.text),expected,target+':'+language);checks++;
  }
 }
 if(process.env.CJT_MIN_NODE){
  const fixtureFile=path.join(out,'fixtures.json');fs.writeFileSync(fixtureFile,JSON.stringify(fixtures));
  const result=require('child_process').execFileSync(process.env.CJT_MIN_NODE,[path.join(root,'test-adapter/minimum-runtime.cjs'),path.join(out,'node.cjs'),path.join(root,'dist/grammars'),fixtureFile],{encoding:'utf8'});
  process.stdout.write(result);
 }
 if(process.env.CJT_BENCHMARK_OUT){
  const reportDir=path.resolve(process.env.CJT_BENCHMARK_OUT);fs.mkdirSync(reportDir,{recursive:true});
  for(const [label,node]of [['current',process.execPath],...(process.env.CJT_MIN_NODE?[['minimum',process.env.CJT_MIN_NODE]]:[])]){
   const result=require('child_process').execFileSync(node,[path.join(root,'test-adapter/comment-performance.cjs'),path.join(out,'node.cjs'),path.join(root,'dist/grammars'),path.join(reportDir,label+'.json')],{encoding:'utf8'});
   process.stdout.write(result);
  }
 }
 console.log(`PASS: ${checks} bundled grammar/asset checks (Node and worker-like VM; not Extension Host/browser GUI)`);
}finally{fs.rmSync(out,{recursive:true,force:true})}})().catch(e=>{console.error(e);process.exitCode=1});
