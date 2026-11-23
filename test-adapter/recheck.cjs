// Public VS Code event wiring; this does not simulate editor rendering.
const fs = require('fs'), path = require('path'), Module = require('module'), assert = require('assert');
const root = path.resolve(__dirname, '..'), ts = require(path.join(root, 'node_modules/typescript'));
require.extensions['.ts'] = (m, file) => m._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, file);
const events = {}, uri = { path: '/fixture/sample.js', toString: () => 'file:///fixture/sample.js' };
let text = 'edited', disk = text, clock = 10000, encoding = 'utf8';
const tag = {type:'tag', id:'t', file:'sample.js', line:1, text, original:'original', witnessed:true};
Date.now = () => clock;
const register = key => callback => { events[key] = callback; return {dispose(){}}; };
const api = {
  Uri:{joinPath:()=>uri}, window:{onDidChangeActiveTextEditor:register('active'),onDidChangeWindowState:register('focus')},
  workspace:{workspaceFolders:[{uri:{path:'/fixture'}}], textDocuments:[],
    getConfiguration:()=>({get:(key,fallback)=>key==='encoding'?encoding:fallback}),
    onWillSaveTextDocument:register('willSave'),onDidSaveTextDocument:register('save'),onDidChangeTextDocument:register('edit'),onDidCloseTextDocument:register('close'),
    openTextDocument:async()=>({uri,getText:()=>disk}), fs:{readFile:async()=>Buffer.from(disk)},
    createFileSystemWatcher:()=>({onDidChange:register('watch'),dispose(){}})}
};
const real = Module._load;
Module._load = function(id,parent,...args){
  if(id==='vscode') return api;
  if(parent?.filename===path.join(root,'src/player/recheck.ts')){
    if(id==='../lodestar/persistence') return {getStore:()=>({tree:[tag]}),saveStore:async()=>{}};
    if(id==='../lodestar/selection') return {collectTagsInFile:()=>[tag]};
    if(id==='../lodestar/suspect') return {classifyFileTags:()=>[],setFileSuspects:()=>false};
    if(id==='./decorator') return {updateDecorations(){}};
    if(id==='../utils') return {getRelativePath:(_base,file)=>path.posix.basename(file)};
    if(id==='../lodestar/exclude') return {isExcluded:()=>false};
    if(id==='./inlineNotes') return {excludePatterns:()=>[],ensureDocumentComments:async()=>{},reliableCanonicalText:()=>true,canonicalText:doc=>doc.getText()};
  }
  return real.call(this,id,parent,...args);
};
require(path.join(root,'src/player/recheck.ts')).registerRecheckTriggers({subscriptions:[]});
const doc={uri,getText:()=>text,isDirty:false};
api.workspace.textDocuments=[doc];
const flush=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));};
(async()=>{
  events.willSave?.({document:doc}); events.save(doc);
  await events.watch(uri); await flush();
  assert.strictEqual(tag.witnessed,true,'own save must retain witnessed');
  await events.watch(uri); await flush();
  assert.strictEqual(tag.witnessed,true,'duplicate own-save notification must retain witnessed');
  clock+=5000;
  await events.watch(uri); await flush();
  assert.strictEqual(tag.witnessed,true,'delayed own-save notification must retain witnessed');
  text='formatted by a save participant';
  events.willSave({document:doc});
  events.watch(uri);
  await flush();
  disk=text;
  events.save(doc);
  await flush();
  assert.strictEqual(tag.witnessed,true,'notification before didSave must wait for final saved text');
  disk='external replacement';
  await events.watch(uri);await flush();
  assert.notStrictEqual(tag.witnessed,true,'external bytes must revoke witnessed even immediately after own save');
  encoding='utf8'; text=disk='fast save before async edit tracking finishes';
  delete tag.witnessed;
  events.willSave({document:doc}); events.save(doc);
  tag.witnessed=true;
  await events.watch(uri);await flush();
  assert.strictEqual(tag.witnessed,true,'save before asynchronous witness update must retain its saved snapshot');
  for (const sample of [
    ['utf8bom','BOM text',Buffer.from('\uFEFFBOM text')],
    ['utf16le','UTF16 text',Buffer.from('\uFEFFUTF16 text','utf16le')],
    ['gbk','\u4e2d\u6587',Buffer.from([0xd6,0xd0,0xce,0xc4])],
    ['windows1252','caf\u00e9',Buffer.from([0x63,0x61,0x66,0xe9])]
  ]) {
    [encoding,text,disk]=sample;
    tag.witnessed=true;
    events.save(doc);
    await events.watch(uri);await flush();
    assert.strictEqual(tag.witnessed,true,'saved encoding: '+encoding);
  }
  for (const latest of ['latest editor save', 'before']) {
    encoding='utf8'; text=disk='before'; tag.witnessed=true; events.save(doc);
    const originalRead=api.workspace.fs.readFile;
    let finishRead;
    api.workspace.fs.readFile=()=>new Promise(resolve=>{finishRead=resolve;});
    events.watch(uri);
    finishRead(Buffer.from('external'));
    queueMicrotask(()=>{
      api.workspace.fs.readFile=originalRead;
      text=disk=latest;
      events.save(doc);
      tag.witnessed=true;
    });
    await flush();
    assert.strictEqual(tag.witnessed,true,'stale watcher must not revoke newer save, including identical-text ABA');
    disk='genuine external content after latest save';
    events.watch(uri); await flush();
    assert.notStrictEqual(tag.witnessed,true,'genuine later external content must still revoke trust');
  }
  console.log('14 recheck event regressions passed');
})().catch(error=>{console.error(error);process.exitCode=1});
