const assert = require('assert');
const vscode = require('vscode');
const { resetWorkspace, openSample, settle, allTags, readStore, awaitEditorState } = require('./helpers');

describe('Save notification regression', () => {
  beforeEach(async () => resetWorkspace());

  it('immediate save after editor edit retains witnessed text across reopen', async () => {
    const editor = await openSample(), note = 'immediate-save-regression';
    const tag = () => allTags(readStore()).find(t => t.note === note && !t.inline);
    await vscode.commands.executeCommand('codeJumpTags.addTag', {
      thread:{uri:editor.document.uri,range:new vscode.Range(1,0,1,0),dispose(){}}, text:note
    });
    await settle(2400);
    const original = tag().original;
    await editor.edit(b => b.insert(editor.document.lineAt(1).range.end, ' // immediate save'));
    await editor.document.save();
    await awaitEditorState(() => tag().witnessed === true, 'immediate saved edit witnessed', editor);
    assert.strictEqual(tag().witnessed, true);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await settle(500);
    const reopened = await openSample();
    await settle(1500);
    assert.strictEqual(tag().witnessed, true);
    assert.strictEqual(tag().original, original);
    assert.ok(reopened.document.getText().includes('immediate save'));
  });

  it('repeated identical disk writes preserve witnessed text, different bytes revoke it', async () => {
    const editor = await openSample(), note = 'save-notification-regression';
    const tag = () => allTags(readStore()).find(t => t.note === note && !t.inline);
    const timeline = [], start = Date.now();
    const record = kind => {
      let witnessed;
      try { witnessed = tag()?.witnessed; } catch {}
      timeline.push({kind, ms:Date.now()-start, witnessed: witnessed === true});
    };
    const watcher = vscode.workspace.createFileSystemWatcher('**/sample.js');
    const subscriptions = [watcher,
      vscode.workspace.onWillSaveTextDocument(() => record('willSave')),
      vscode.workspace.onDidSaveTextDocument(() => record('didSave')),
      watcher.onDidChange(() => record('diskNotification'))];
    try {
      await vscode.commands.executeCommand('codeJumpTags.addTag', {
        thread:{uri:editor.document.uri,range:new vscode.Range(1,0,1,0),dispose(){}}, text:note
      });
      await settle(2400);
      const end = editor.document.lineAt(1).range.end;
      await editor.edit(b => b.insert(end, ' // edited in this editor'));
      await settle(1000);
      assert.strictEqual(tag().witnessed, true, 'edit must first establish witnessed state');
      record('afterEdit');
      await editor.document.save();
      await settle(1800);
      assert.strictEqual(tag().witnessed, true);
      record('afterSave');
      const original = tag().original;
      const saved = Buffer.from(editor.document.getText(), 'utf8');
      for (let i=0;i<2;i++) {
        await vscode.workspace.fs.writeFile(editor.document.uri, saved);
        await settle(1800);
        record('identicalWrite'+i);
        assert.strictEqual(tag().witnessed, true, 'identical delayed/duplicate writes must preserve witnessed content');
      }
      const changed = editor.document.getText().replace('compute(1, 2)', 'differentCode(9)');
      await vscode.workspace.fs.writeFile(editor.document.uri, Buffer.from(changed, 'utf8'));
      await awaitEditorState(() => tag().witnessed !== true, 'external write revokes witnessed', editor);
      record('externalDifferent');
      assert.notStrictEqual(tag().witnessed, true);
      assert.strictEqual(tag().original, original);
    } finally {
      for (const subscription of subscriptions) subscription.dispose();
      console.log('SAVE_EVENT_TIMELINE', JSON.stringify(timeline));
    }
  });

  it('Make assignment note collapses while recipe text remains literal', async () => {
    const uri = vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, 'Makefile');
    const clean = "NAME := value\nall:\n\t@echo '#me: shell string'\n";
    await vscode.workspace.fs.writeFile(uri, Buffer.from(clean.replace('NAME := value', 'NAME := value  #me: actual'), 'utf8'));
    const doc = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(doc, {preview:false});
    editor.selection = new vscode.Selection(2,0,2,0);
    await awaitEditorState(() => doc.getText() === clean, 'Make note collapsed', editor);
    assert.strictEqual(doc.languageId, 'makefile');
    assert.strictEqual(doc.getText(), clean);
    const storedNotes = () => allTags(readStore()).filter(t => t.inline && t.file === 'Makefile');
    await awaitEditorState(() => storedNotes().length === 1, 'Make sidecar persisted', editor);
    const notes = storedNotes();
    assert.deepStrictEqual(notes.map(t => t.note), ['actual']);
    await doc.save();
    assert.strictEqual(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8'), clean);
  });
});
