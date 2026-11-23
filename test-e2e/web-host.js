const vscode = require('vscode');

exports.run = async () => {
  if (typeof WorkerGlobalScope === 'undefined' || !(self instanceof WorkerGlobalScope)) {
    throw new Error('This test requires the actual Web Worker extension host');
  }
  if (!vscode.workspace.isTrusted) {
    console.log('WEB_TRUST_WAIT');
    await new Promise(resolve => {
      const sub = vscode.workspace.onDidGrantWorkspaceTrust(() => { sub.dispose(); resolve(); });
    });
  }
  const ext = vscode.extensions.getExtension('patrick1099.code-jump-tags');
  await ext.activate();
  const uri = vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, 'web-probe-' + Date.now() + '.js');
  const clean = 'const n = 1;\nconsume(n);\n';
  const raw = clean.replace('1;', '1;  /*me: Web worker note*/');
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(raw));
  const doc = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(doc);
  const move = async (row, expected) => {
    editor.selection = new vscode.Selection(row, 0, row, 0);
    const until = Date.now() + 5000;
    while (doc.getText() !== expected && Date.now() < until) await new Promise(r => setTimeout(r, 50));
    if (doc.getText() !== expected) throw new Error('Unexpected editor contents at row ' + row + ': ' + doc.getText());
  };
  await move(1, clean);
  await move(0, raw);
  await move(1, clean);
  await doc.save();
  const bytes = await vscode.workspace.fs.readFile(uri);
  if (new TextDecoder().decode(bytes) !== clean) throw new Error('Saved file differs');
  console.log('WEB_HOST_PASS', vscode.version, 'collapse, expand, collapse and save');
};
