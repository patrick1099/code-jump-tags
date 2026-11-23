// Executes only the compiled pure provider; does not claim Extension Host/GUI.
const fs=require('fs'),path=require('path'),assert=require('assert');
const api=require(process.argv[2]),assets=process.argv[3],fixtures=JSON.parse(fs.readFileSync(process.argv[4],'utf8'));
api.configureCommentAssets(async name=>fs.promises.readFile(path.join(assets,name)));
(async()=>{
const minimal={
 javascript:'f();',javascriptreact:'f();',typescript:'f();',typescriptreact:'f();',c:'int x;',cpp:'int x;',csharp:'f();',python:'pass\n',java:'class E {}',rust:'fn f() {}',go:'package main\nfunc f(){}\n',shellscript:':\n',bash:':\n',ruby:'nil\n',powershell:'Write-Output ok\n',css:'a {}\n',php:'<?php f();',dart:'void main() {}',kotlin:'fun f() {}',scala:'object E {}',swift:'let x=1\n',lua:'return 1\n',toml:'x=1\n',yaml:'x: 1\n',haskell:'f = 1\n',perl:'f();\n',sql:'select 1;\n',r:'x <- 1\n',dockerfile:'FROM alpine\n',json:'{}',jsonc:'{}',coffeescript:'x = 1\n'
};
const languageIds=[...Object.keys(api.grammarNames),"json","jsonc","coffeescript"];
const failures=[];
for(const language of languageIds){
 const loaded=await api.ensureCommentLanguage(language);
 const parsed=api.commentRanges(minimal[language],language);
 if(!loaded||!parsed.ok)failures.push({language,loaded,parsed});
}
for(const [language,source,expected]of fixtures){
 assert.equal(await api.ensureCommentLanguage(language),true,language+' load');
 const parsed=api.commentRanges(source,language);assert.equal(parsed.ok,true,JSON.stringify({language,parsed}));
 assert.deepStrictEqual(parsed.comments.map(c=>c.text),expected,language);
}console.log(JSON.stringify({minimumRuntimeOnly:true,node:process.versions.node,v8:process.versions.v8,checks:fixtures.length,grammarLoads:languageIds.length,rssMiB:+(process.memoryUsage().rss/1048576).toFixed(3),failures}));if(failures.length)process.exitCode=1;})().catch(e=>{console.error(e);process.exitCode=1});
