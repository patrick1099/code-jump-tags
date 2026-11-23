const vscode=require('vscode');
const {allTags,readStore,wsRoot}=require('./helpers');
const path=require('path');
afterEach(function(){
  if(this.currentTest?.state!=='failed')return;
  const editor=vscode.window.activeTextEditor;
  if(!editor||editor.document.languageId==='r')return;
  const file=path.relative(wsRoot(),editor.document.uri.fsPath).split(path.sep).join('/');
  let tags,sidecarError;
  try{tags=allTags(readStore()).filter(t=>t.file===file);}catch(e){sidecarError=String(e);}
  console.log('EDITOR_FAILURE_PUBLIC_EVIDENCE',JSON.stringify({test:this.currentTest.fullTitle(),file,language:editor.document.languageId,source:editor.document.getText(),version:editor.document.version,selection:editor.selection,visible:vscode.window.visibleTextEditors.includes(editor),closed:editor.document.isClosed,tags,sidecarError}));
});
