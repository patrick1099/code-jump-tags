// Real Extension Host command integration. No imported production internals.
const assert = require('assert');
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { resetWorkspace, openSample, moveCursor, settle, wsRoot, readStore, allTags } = require('./helpers');

async function at(line) {
  for (let i = 0; i < 50; i++) {
    if (vscode.window.activeTextEditor?.selection.active.line === line - 1) return;
    await settle(100);
  }
  assert.strictEqual(vscode.window.activeTextEditor?.selection.active.line, line - 1, `expected reading at line ${line}`);
}
async function start() {
  await vscode.commands.executeCommand('codeJumpTags.readFolder', {tour:{id:'reading-A'}});
  await at(2);
  await settle(400);
}
async function choose(line) {
  // The same public command used by sidebar/link navigation, not a store mutation.
  await vscode.commands.executeCommand('codeJumpTags.goto', 'sample.js', line);
  await at(line);
  await settle(300);
}

describe('Original 0.9.7 sequential reading integration', () => {
  before(async () => {
    const extension = vscode.extensions.getExtension('patrick1099.code-jump-tags');
    assert.ok(extension, 'development extension must be present');
    await extension.activate();
  });
  beforeEach(async () => {
    // Cleanup may start with no active tour. The public command accepts false
    // to stop/reset without emitting an end event for a nonexistent tour.
    await vscode.commands.executeCommand('codeJumpTags.endTour', false);
    await resetWorkspace();
    const rows = fs.readFileSync(path.join(wsRoot(), 'sample.js'), 'utf8').split('\n');
    const tag = (id, line, inline = false) => ({type:'tag', id, file:'sample.js', line, note:id, text:rows[line-1].trim(), original:rows[line-1].trim(), createdAt:'2026-01-01T00:00:00Z', ...(inline ? {inline:true,inlineMarker:'//me:'} : {})});
    fs.writeFileSync(path.join(wsRoot(), '.code-jump-tags', 'store.json'), JSON.stringify({version:1, tree:[
      {type:'folder', id:'reading-A',title:'Reading A',children:[tag('a1',2),tag('private-between',5,true),tag('a2',3),tag('a3',7),tag('a4',8)]},
      {type:'folder', id:'reading-B',title:'Reading B',children:[tag('b1',12),tag('b2',16)]}
    ]}));
    await vscode.commands.executeCommand('codeJumpTags.reloadStore');
    await settle(500);
    await openSample();
  });
  afterEach(async () => { await vscode.commands.executeCommand('codeJumpTags.endTour', false); await settle(300); });

  it('next/previous start from a manually chosen formal tag, not stale reading step', async () => {
    await start();
    await choose(7);
    await vscode.commands.executeCommand('codeJumpTags.nextTourStep');
    await at(8);
    await choose(3);
    await vscode.commands.executeCommand('codeJumpTags.previousTourStep');
    await at(2);
  });
  it('a recent sidebar jump remains the anchor when the cursor leaves all tag rows', async () => {
    await start();
    await choose(7);
    await moveCursor(vscode.window.activeTextEditor, 9);
    await vscode.commands.executeCommand('codeJumpTags.nextTourStep');
    await at(8);
  });
  it('selecting another folder switches reading context and excludes private notes', async () => {
    await start();
    await vscode.commands.executeCommand('codeJumpTags.nextTourStep');
    await at(3); // private-between is not a reading step
    assert.ok(allTags(readStore()).some(t=>t.id==='private-between' && t.inline));
    await choose(12);
    await vscode.commands.executeCommand('codeJumpTags.nextTourStep');
    await at(16);
    await vscode.commands.executeCommand('codeJumpTags.previousTourStep');
    await at(12);
  });
});
