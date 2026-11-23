const assert = require('assert');
const vscode = require('vscode');
const { resetWorkspace, settle, moveCursor, allTags, readStore, awaitEditorState } = require('./helpers');
const setting = 'inlineNote.sqlDialect';
let previous;
describe('SQLite private notes with explicit dialect', () => {
  before(() => {previous=vscode.workspace.getConfiguration('codeJumpTags').inspect(setting)?.workspaceValue;});
  beforeEach(async () => resetWorkspace());
  after(async () => vscode.workspace.getConfiguration('codeJumpTags').update(setting,previous,vscode.ConfigurationTarget.Workspace));

  it('unconfigured SQL remains raw', async () => {
    await vscode.workspace.getConfiguration('codeJumpTags').update(setting,'off',vscode.ConfigurationTarget.Workspace);
    const uri=vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri,'unconfigured.sql');
    const raw='SELECT 1--me: note\n';
    await vscode.workspace.fs.writeFile(uri,Buffer.from(raw));
    const doc=await vscode.workspace.openTextDocument(uri),editor=await vscode.window.showTextDocument(doc,{preview:false});
    await moveCursor(editor,1);await vscode.commands.executeCommand('codeJumpTags.rescanInlineNotes');await settle();
    assert.strictEqual(doc.getText(),raw);
    assert.strictEqual(allTags(readStore()).filter(t=>t.file==='unconfigured.sql').length,0);
  });

  for (const eol of ['\n','\r\n']) for(const marker of ['--me:','/*me:']) {
    it('SQLite bytes and identity '+JSON.stringify(eol)+' '+marker,async()=>{
      await vscode.workspace.getConfiguration('codeJumpTags').update(setting,'sqlite',vscode.ConfigurationTarget.Workspace);
      const file='sqlite-'+(eol==='\n'?'lf':'crlf')+'-'+(marker==='--me:'?'line':'block')+'.sql';
      const uri=vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri,file);
      const clean="SELECT '--me: literal', $value(/*me:literal*/);"+eol+'SELECT 2;'+eol;
      const suffix=marker==='--me:'?'  --me: real':'\t /*me: real*/';
      const raw=clean.replace(';'+eol,';'+suffix+eol);
      await vscode.workspace.fs.writeFile(uri,Buffer.from(raw));
      const doc=await vscode.workspace.openTextDocument(uri),editor=await vscode.window.showTextDocument(doc,{preview:false});
      assert.strictEqual(doc.languageId,'sql');
      assert.strictEqual(doc.getText(),raw,'each fixture must open its own exact source and EOL');
      await moveCursor(editor,2);
      const tags=()=>allTags(readStore()).filter(t=>t.inline&&t.file===file);
      await awaitEditorState(()=>doc.getText()===clean&&tags().length===1,'SQLite collapsed source and sidecar',editor);
      assert.strictEqual(doc.getText(),clean);assert.strictEqual(tags().length,1);
      const id=tags()[0].id,original=tags()[0].original;
      for(let cycle=0;cycle<3;cycle++) {
        await moveCursor(editor,0);
        assert.ok(doc.getText().includes(marker+' real'),'real editable note must reappear');
        await moveCursor(editor,2);
        await awaitEditorState(()=>doc.getText()===clean&&tags().length===1,'SQLite cycle collapsed',editor);
        assert.strictEqual(doc.getText(),clean);assert.strictEqual(tags()[0].id,id);assert.strictEqual(tags()[0].original,original);
      }
      await doc.save();
      assert.deepStrictEqual(Buffer.from(await vscode.workspace.fs.readFile(uri)),Buffer.from(clean));
    });
  }
});
