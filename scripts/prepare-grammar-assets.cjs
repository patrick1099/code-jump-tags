// Stage pinned grammar assets and original license bytes.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const canonicalize=require('./canonicalize-grammar-wasm.cjs');
(async()=>{
const root=path.resolve(__dirname,'..'),out=path.join(root,'dist/grammars');
fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(out,{recursive:true});
const manifest={packages:[],assets:[]};
function writeAsset(bytes, name) {
  fs.writeFileSync(path.join(out, name), bytes);
  manifest.assets.push({ name, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
}
function copy(source, name) {
  writeAsset(fs.readFileSync(source), name);
}
for(const pkg of ['web-tree-sitter','@vscode/tree-sitter-wasm','tree-sitter-c','tree-sitter-wasms','@tree-sitter-grammars/tree-sitter-yaml','tree-sitter-haskell','jsonc-parser','coffeescript','wabt',...['perl','r','dockerfile','lua'].map(n=>'@lumis-sh/wasm-'+n)]){
 const dir=path.join(root,'node_modules',pkg),meta=JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8'));
 manifest.packages.push({name:pkg,version:meta.version,license:meta.license,repository:meta.repository});
 copy(path.join(dir,fs.existsSync(path.join(dir,'LICENSE'))?'LICENSE':'LICENSE.md'),'LICENSE.'+pkg.replace(/[@/]/g,'_')+'.txt');
}
const microsoft=path.join(root,'node_modules/@vscode/tree-sitter-wasm/wasm');
for(const name of ['bash','c-sharp','cpp','css','go','java','javascript','php','powershell','python','ruby','rust','tsx','typescript'])copy(path.join(microsoft,`tree-sitter-${name}.wasm`),`tree-sitter-${name}.wasm`);
for(const name of ['dart','kotlin','scala','swift','toml'])copy(path.join(root,'node_modules/tree-sitter-wasms/out',`tree-sitter-${name}.wasm`),`tree-sitter-${name}.wasm`);
for(const name of ['perl','r','dockerfile','lua']){
 const input=fs.readFileSync(path.join(root,'node_modules/@lumis-sh',`wasm-${name}`,`tree-sitter-${name}.wasm`));
 const output=await canonicalize(input),filename=`tree-sitter-${name}.wasm`;
 fs.writeFileSync(path.join(out,filename),output);
 manifest.assets.push({name:filename,bytes:output.length,sha256:crypto.createHash('sha256').update(output).digest('hex'),inputSha256:crypto.createHash('sha256').update(input).digest('hex'),transform:'wabt@1.0.39 canonicalize_lebs; dylink.0 first; identical decoded WAT asserted'});
}
copy(require.resolve('web-tree-sitter/tree-sitter.wasm'),'tree-sitter.wasm');
for(const [name,pkg]of [['c','tree-sitter-c'],['yaml','@tree-sitter-grammars/tree-sitter-yaml'],['haskell','tree-sitter-haskell']])copy(path.join(root,'node_modules',pkg,`tree-sitter-${name}.wasm`),`tree-sitter-${name}.wasm`);
// Original grammar notices supplement (never replace) aggregator licenses.
const origins=JSON.parse(fs.readFileSync(path.join(root,'third_party/grammar-licenses/provenance.json'),'utf8')).filter(origin=>origin.assetNames.some(name=>manifest.assets.some(asset=>asset.name===name)));
for(const origin of origins){
  const cacheDir = path.join(root, '.vscode-test', 'grammar-license-cache');
  const source = origin.fetchLicense
    ? path.join(cacheDir, origin.licenseSha256)
    : path.join(root, 'third_party/grammar-licenses', origin.licenseFile);
  const needsFetch = origin.fetchLicense && !fs.existsSync(source);
  let bytes;
  if (needsFetch) {
    const response = await fetch(origin.licenseUrl, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw Error('Unable to fetch original license for ' + origin.name + ': ' + response.status);
    bytes = Buffer.from(await response.arrayBuffer());
  } else {
    bytes = fs.readFileSync(source);
  }
  const actual = crypto.createHash('sha256').update(bytes).digest('hex');
  if (actual !== origin.licenseSha256) throw Error('Original license checksum mismatch: ' + origin.name);
  if (needsFetch) {
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(source, bytes);
  }
  writeAsset(bytes, 'ORIGINAL.' + origin.licenseFile);
  if(origin.wasmSha256){
    const wasm=manifest.assets.find(a=>a.name===origin.name+'.wasm');
    if(!wasm||(wasm.inputSha256??wasm.sha256)!==origin.wasmSha256)throw Error('Grammar checksum mismatch: '+origin.name);
  }
}
for(const asset of manifest.assets.filter(a=>a.name.startsWith('tree-sitter-')&&a.name.endsWith('.wasm'))){
 if(!origins.some(origin=>origin.assetNames.includes(asset.name)))throw Error('Missing original grammar notice: '+asset.name);
}
manifest.grammarOrigins=origins;
copy(path.join(root,'third_party/grammar-licenses/provenance.json'),'original-grammar-provenance.json');
manifest.assets.sort((a,b)=>a.name.localeCompare(b.name));
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log(`Staged ${manifest.assets.filter(a=>a.name.endsWith('.wasm')).length} pinned WASM assets and package license texts`);

})().catch(error=>{console.error(error);process.exitCode=1});
