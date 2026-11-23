const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const {sleep,wsRoot} = require('./helpers');

// External-write acceptance requires a working public host watcher.
before(async function () {
  this.timeout(10000);
  const name='cjt-watcher-health-'+Date.now()+'.json';
  const file=path.join(wsRoot(),name);
  fs.writeFileSync(file,'{"value":0}');
  const watcher=vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(wsRoot(),name));
  let changes=0;
  const subscription=watcher.onDidChange(()=>changes++);
  try {
    await sleep(500);
    fs.writeFileSync(file,'{"value":1}');
    const start=Date.now();
    while(!changes&&Date.now()-start<5000)await sleep(50);
    console.log('HOST_WATCHER_HEALTH',JSON.stringify({changes,elapsedMs:Date.now()-start}));
    if(!changes)throw new Error('HOST_WATCHER_UNAVAILABLE: matrix requires actual external disk notifications');
  }finally {
    subscription.dispose();watcher.dispose();
    await vscode.workspace.fs.delete(vscode.Uri.file(file));
  }
});
