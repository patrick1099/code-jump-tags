// Controlled workspace.fs/watcher integration. Real persistence/tree code;
// deterministic I/O interleavings, not an Extension Host test.
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const root = process.cwd(), ts = require('typescript');
require.extensions['.ts'] = (m, file) => m._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,file);
const tree = require(path.join(root, 'src/lodestar/tree.ts'));
const relocate = require(path.join(root, 'src/lodestar/relocate.ts'));
const tick = () => new Promise(resolve=>setImmediate(resolve));
const deferred = () => { let resolve; const promise=new Promise(r=>resolve=r); return {promise,resolve}; };
const snapshot = note => ({version:1,tree:[{type:'folder',id:'f',title:'notes',children:[{type:'tag',id:'t',note,file:'a.js',line:1,original:'const a=1;',text:'const a=1;',createdAt:'2026-11-18T00:00:00Z'}]}]});
function setup() {
  const state={disk:JSON.stringify(snapshot('original')), reads:0, writeHook:null, readHook:null, change:null, active:0,maxActive:0};
  const api={commands:{executeCommand:()=>Promise.resolve()},RelativePattern:class{},Uri:{joinPath:(base,...parts)=>({path:path.posix.join(base.path,...parts),toString(){return this.path;}})},workspace:{workspaceFolders:[{uri:{path:'/fixture',toString(){return this.path;}}}],fs:{
    createDirectory:async()=>{},
    readFile:async uri=>{ if(uri.path.includes('/.lodestar/'))throw Error('missing legacy'); state.reads++; if(state.readHook)return state.readHook(); if(state.disk===undefined)throw Error('missing'); return Buffer.from(state.disk); },
    writeFile:async(_uri,bytes)=>{state.active++;state.maxActive=Math.max(state.maxActive,state.active);try{if(state.writeHook)await state.writeHook(Buffer.from(bytes).toString());else state.disk=Buffer.from(bytes).toString();}finally{state.active--;}}
  },createFileSystemWatcher:()=>({onDidCreate:fn=>{state.change=fn;},onDidChange:fn=>{state.change=fn;}})}};
  const sourceFile=process.env.PERSISTENCE_SOURCE ? path.resolve(process.env.PERSISTENCE_SOURCE):path.join(root,'src/lodestar/persistence.ts');
  const source=ts.transpileModule(fs.readFileSync(sourceFile,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
  const exports={};
  const req=id=>{ if(id==='vscode')return api;if(id==='mobx')return {runInAction:fn=>fn()};if(id==='../constants')return {STORE_DIRECTORY:'.code-jump-tags',STORE_FILE:'store.json'};if(id==='../store')return {store:{}};if(id==='./adapter')return {treeToTours:()=>[],treeToAllTours:()=>[]};if(id==='./tree')return tree;if(id==='./relocate')return relocate;throw Error('unexpected import '+id);};
  vm.runInNewContext('(function(require,exports){'+source+'\n})',{TextEncoder,TextDecoder,console})(req,exports);
  exports.registerStoreWatcher({subscriptions:[]});
  return {state,p:exports,note:()=>exports.getStore().tree[0]?.children[0]?.note};
}
const tests=[];
const test=(name,fn)=>tests.push([name,fn]);
test('own truncated write cannot clear live notes',async()=>{
  const {state,p,note}=setup();await p.loadStore();
  state.writeHook=async text=>{state.disk='';await state.change();state.disk=text;};
  await p.saveStore();assert.strictEqual(note(),'original');
});
test('invalid external JSON/schema and explicit reload retain existing cache',async()=>{
  const {state,p,note}=setup();await p.loadStore();
  for(const invalid of ['', '{"version":', '{}', 'null', '{"version":2,"tree":[]}']){state.disk=invalid;await state.change();assert.strictEqual(note(),'original');await p.loadStore();assert.strictEqual(note(),'original');}
});
test('watcher validates and applies the exact single read snapshot',async()=>{
  const {state,p,note}=setup();await p.loadStore();let calls=0;
  state.readHook=async()=>Buffer.from(++calls===1?JSON.stringify(snapshot('external')):'{');
  await state.change();assert.strictEqual(note(),'external');assert.strictEqual(calls,1);
});
test('watcher read started before own write cannot overwrite newer notes',async()=>{
  const {state,p,note}=setup();await p.loadStore();const gate=deferred();
  state.readHook=async()=>{await gate.promise;return Buffer.from(JSON.stringify(snapshot('stale')));};
  const reload=state.change();await tick();state.readHook=null;
  p.getStore().tree[0].children[0].note='newer';await p.saveStore();gate.resolve();await reload;
  assert.strictEqual(note(),'newer');
});
test('external restore of previously saved bytes restores live notes',async()=>{
  const {state,p,note}=setup();
  await p.loadStore();
  await p.saveStore();
  const saved=state.disk;
  state.disk=JSON.stringify(snapshot('external'));
  await state.change();
  assert.strictEqual(note(),'external');
  state.disk=saved;
  await state.change();
  assert.strictEqual(note(),'original');
});
test('concurrent saves serialize and persist newest cache',async()=>{
  const {state,p,note}=setup();await p.loadStore();const gate=deferred();let writes=0;
  state.writeHook=async text=>{if(++writes===1)await gate.promise;state.disk=text;};
  p.getStore().tree[0].children[0].note='first';const first=p.saveStore();await tick();
  p.getStore().tree[0].children[0].note='second';const second=p.saveStore();await tick();gate.resolve();await Promise.all([first,second]);
  assert.strictEqual(state.maxActive,1);assert.strictEqual(JSON.parse(state.disk).tree[0].children[0].note,'second');assert.strictEqual(note(),'second');
});
test('legitimate external update including empty store remains supported',async()=>{
  const {state,p,note}=setup();await p.loadStore();state.disk=JSON.stringify(snapshot('external'));await state.change();assert.strictEqual(note(),'external');state.disk='{"version":1,"tree":[]}';await state.change();assert.strictEqual(p.getStore().tree.length,0);
});
test('external final snapshot during own-write window is checked after write',async()=>{
  const {state,p,note}=setup();await p.loadStore();
  state.writeHook=async text=>{state.disk=text;state.disk=JSON.stringify(snapshot('external-final'));await state.change();};
  await p.saveStore();assert.strictEqual(note(),'external-final');
});
test('failed save releases guard and subsequent saves/reloads work',async()=>{
  const {state,p,note}=setup();await p.loadStore();state.writeHook=async()=>{throw Error('disk full');};
  await assert.rejects(p.saveStore(),/disk full/);assert.strictEqual(note(),'original');
  state.writeHook=null;p.getStore().tree[0].children[0].note='recovered';await p.saveStore();assert.strictEqual(note(),'recovered');state.disk=JSON.stringify(snapshot('external'));await state.change();assert.strictEqual(note(),'external');
});
(async()=>{let failed=0;for(const[name,fn]of tests){try{await fn();console.log('PASS',name);}catch(e){failed++;console.error('FAIL',name,e.message);}}console.log(`${tests.length-failed} passing, ${failed} failing (controlled persistence adapter, not GUI)`);if(failed)process.exitCode=1;})();
