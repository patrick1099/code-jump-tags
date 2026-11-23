const assert = require('assert');
const vscode = require('vscode');
const { resetWorkspace, wsRoot, inlineTagsOf, moveCursor, settle } = require('./helpers');
const path = require('path');
const fs = require('fs');

describe('saved expanded note on the initial cursor row', function () {
  it('reuses the persisted ID after editing and leaving the reopened block', async () => {
    await resetWorkspace();
    const file = 'reopen-expanded.js';
    const code = 'const value = 3;';
    const note = ' persisted';
    const id = 'saved-inline-before-open';
    const uri = vscode.Uri.file(path.join(wsRoot(), file));
    const tree = [{ type: 'folder', id: 'fixture-folder', title: 'fixture', children: [{
      type: 'tag', id, file, inline: true, inlineMarker: '/*me:', line: 1,
      note, original: code, text: code, pattern: '^const value', createdAt: '2026-11-19T12:00:00Z'
    }] }];
    fs.writeFileSync(path.join(wsRoot(), '.code-jump-tags', 'store.json'), JSON.stringify({ version: 1, tree }));
    await vscode.commands.executeCommand('codeJumpTags.reloadStore');
    const raw = code + '  /*me:' + note + '*/\nfinish();\n';
    await vscode.workspace.fs.writeFile(uri, Buffer.from(raw));
    const doc = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(doc, { preview: false });
    await settle();
    assert.strictEqual(doc.getText(), raw);
    await editor.edit(edit => edit.insert(new vscode.Position(0, doc.lineAt(0).text.indexOf('*/')), ' updated'));
    await moveCursor(editor, 1);
    await doc.save();
    assert.strictEqual(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString(), code + '\nfinish();\n');
    assert.deepStrictEqual(inlineTagsOf(file).map(t => [t.id, t.note, t.original]), [[id, note + ' updated', code]]);
  });
});
