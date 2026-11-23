// Observe only public R-editor events. No polling, retries, or product hooks.
const vscode=require('vscode');
const {allTags,readStore}=require('./helpers');
const ring=[];let subscriptions=[];
const record=(kind,doc,selection)=>{
  if(doc?.languageId!=='r')return;
  if(ring.length===128)ring.shift();
  ring.push({kind,ms:Date.now(),file:doc.uri.path.slice(doc.uri.path.lastIndexOf('/')+1),version:doc.version,line:selection?.active.line,character:selection?.active.character});
};
before(()=>{
  subscriptions=[
    vscode.window.onDidChangeTextEditorSelection(e=>record('selection',e.textEditor.document,e.selections[0])),
    vscode.workspace.onDidChangeTextDocument(e=>record('change',e.document)),
    vscode.workspace.onDidSaveTextDocument(doc=>record('save',doc))
  ];
});
afterEach(function(){
  if(this.currentTest?.state!=='failed')return;
  const editor=vscode.window.activeTextEditor;if(editor?.document.languageId!=='r')return;
  let tags,sidecarError;
  try{tags=allTags(readStore()).filter(t=>t.file.toLowerCase().endsWith('.r'));}catch(e){sidecarError=String(e);}
  console.log('R_FAILURE_PUBLIC_EVIDENCE',JSON.stringify({test:this.currentTest.fullTitle(),source:editor.document.getText(),version:editor.document.version,selection:editor.selection,visible:vscode.window.visibleTextEditors.includes(editor),closed:editor.document.isClosed,tags,sidecarError,events:ring}));
});
after(()=>{for(const s of subscriptions)s.dispose();});
