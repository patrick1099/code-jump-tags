// In-memory API smoke only; this does not start VS Code or verify its rendering/undo.
const fs = require('fs'), path = require('path'), Module = require('module'), assert = require('assert');
const root = process.cwd(), ts = require(path.join(root, 'node_modules/typescript'));
require.extensions['.ts'] = (m, file) => m._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, file);
let store = { version: 1, tree: [], trash: [] }, listeners = {}, cfg = { 'inlineNote.enabled': true, 'inlineNote.markers': ['me:'] }, saveHook = async () => {};
class Position {
    constructor(line, character) { this.line = line; this.character = character; }
}
class Range {
    constructor(a, b, c, d) { if (typeof a === 'number') {
        this.start = new Position(a, b);
        this.end = new Position(c, d);
    }
    else {
        this.start = a;
        this.end = b;
    } }
}
class Selection extends Range {
    constructor(a, b) { super(a, b); this.active = b; this.anchor = a; }
}
const api = { Position, Range, Selection, EndOfLine: { CRLF: 2, LF: 1 }, window: { visibleTextEditors: [], activeTextEditor: undefined, onDidChangeTextEditorSelection: f => listeners.selection = f, onDidChangeActiveTextEditor: f => listeners.active = f }, workspace: { workspaceFolders: [{ uri: { path: '/fixture' } }], getConfiguration: () => ({ get: (key, fallback) => cfg[key] ?? fallback }), onDidChangeTextDocument: f => listeners.change = f, onDidCloseTextDocument: f => listeners.close = f }, commands: { registerCommand: () => { } } };
const real = Module._load;
Module._load = function (id, parent, ...args) {
    if (id === 'vscode')
        return api;
    if (parent?.filename === path.join(root, 'src/player/inlineNotes.ts')) {
        if (id === '../constants')
            return { EXTENSION_NAME: 'codeJumpTags' };
        if (id === '../lodestar/persistence')
            return { getStore: () => store, saveStore: () => saveHook() };
        if (id === '../utils')
            return { getRelativePath: (a, b) => path.posix.relative(a, b) };
        if (id === '../lodestar/suspect')
            return { removeSuspects: () => { } };
    }
    return real.call(this, id, parent, ...args);
};
const engine = require(path.join(root, 'src/lodestar/commentRanges.ts'));
let assetReads=0;
engine.configureCommentAssets(async name => {assetReads++;return fs.promises.readFile(path.join(root,'dist/grammars',name))});
const logic = require(path.join(root, 'src/lodestar/inlineNote.ts')), glue = require(path.join(root, 'src/player/inlineNotes.ts'));
function editorFor(raw, eol = '\n') {
    let text = raw;
    const uri = { scheme: 'file', path: '/fixture/a.js', toString: () => '/fixture/a.js' };
    const doc = { uri, languageId: 'javascript', eol: eol === '\r\n' ? 2 : 1, getText: () => text, get lineCount() { return text.split('\n').length; }, lineAt(line) { const s = text.split(/\r?\n/)[line]; return { text: s, range: new Range(line, 0, line, s.length) }; }, positionAt(offset) { const a = text.slice(0, offset).split('\n'); return new Position(a.length - 1, a[a.length - 1].replace(/\r$/, '').length); }, offsetAt(p) { let a = text.split('\n'), n = 0; for (let i = 0; i < p.line; i++)
            n += a[i].length + 1; return n + p.character; } };
    const ed = { document: doc, _sel: new Selection(new Position(0, 0), new Position(0, 0)), get selection() { return this._sel; }, set selection(v) { this._sel = v; }, get selections() { return [this._sel]; }, async edit(fn) {
            const edits = [];
            fn({ delete: r => edits.push({ range: r, text: '' }), insert: (p, t) => edits.push({ range: new Range(p, p), text: t }), replace: (r, t) => edits.push({ range: r, text: t }) });
            const selectionOffset = doc.offsetAt(ed.selection.active);
            let selected = selectionOffset;
            for (const edit of edits.sort((a, b) => doc.offsetAt(b.range.start) - doc.offsetAt(a.range.start))) {
                const start = doc.offsetAt(edit.range.start), end = doc.offsetAt(edit.range.end);
                edit.rangeOffset = start;
                edit.rangeLength = end - start;
                if (selectionOffset >= end)
                    selected += edit.text.length - (end - start);
                else if (selectionOffset >= start)
                    selected = start;
                text = text.slice(0, start) + edit.text + text.slice(end);
            }
            const pos = doc.positionAt(Math.max(0, selected));
            ed.selection = new Selection(pos, pos);
            const event = { document: doc, contentChanges: edits };
            if (!glue.trackInlineNoteEdit(event))
                logic.followInlineNoteRows(store.tree, 'a.js', glue.canonicalText(doc), edits.map(c => ({ start: c.range.start.line, end: c.range.end.line, endChar: c.range.end.character, delta: (c.text.match(/\n/g) || []).length - (c.range.end.line - c.range.start.line) })));
            listeners.change?.(event);
            return true;
        } };
    api.window.visibleTextEditors.push(ed);
    return ed;
}
glue.registerInlineNotes();
const flush = async () => { for (let i = 0; i < 20; i++)
    await new Promise(r => setImmediate(r)); };
async function move(ed, line, char = 0) { const p = new Position(line, char); ed.selection = new Selection(p, p); listeners.selection({ textEditor: ed, selections: ed.selections }); await flush(); }
const tags = () => store.tree.flatMap(n => n.children || []).filter(n => n.type === 'tag');
(async () => {
    await glue.ensureDocumentComments(editorFor('f();\ng();').document);assert.equal(assetReads,0,'ordinary files must not load grammar assets');
    for (const language of Object.keys(engine.grammarNames)) assert.equal(await engine.ensureCommentLanguage(language),true,language);
    let checks = 0;
    let presentationEvents = 0;
    const presentationSubscription = glue.onInlineNotePresentationChange(() => presentationEvents++);

    for (const eol of ['\n', '\r\n']) {
        for (const notes of [['/*me: size*/'], ['/*me: size'+eol+' * details'+eol+' */', '/*me: other*/']]) {
            store = {version:1, tree:[], trash:[]};
            const clean = 'void f(unsigned size, unsigned other) {}'+eol+'int next;'+eol;
            const annotated = clean.replace('size,', 'size'+notes[0]+',')
                .replace('other)', 'other'+(notes[1] ?? '')+')');
            const ed = editorFor(annotated, eol);
            ed.document.languageId = 'c';
            await move(ed,0,21);
            await move(ed,annotated.split(eol).length-2);
            assert.equal(ed.document.getText(),clean,'folded C parameters must keep the original code bytes');
            assert.equal(tags().length,notes.length);
            const ids = tags().map(tag=>tag.id).sort();
            store=JSON.parse(JSON.stringify(store));
            await move(ed,0);
            assert.equal(ed.document.getText(),annotated,'mid-line C notes must reopen at their original gaps');
            await move(ed,annotated.split(eol).length-2);
            assert.equal(ed.document.getText(),clean);
            assert.deepEqual(tags().map(tag=>tag.id).sort(),ids);
            listeners.close(ed.document);
            checks++;
        }
    }

    {
        store = {version:1, tree:[], trash:[]};
        const typed = 'int /*me: separator*/value;\nint next;\n';
        const ed = editorFor(typed);
        ed.document.languageId = 'c';
        await move(ed,0);
        await move(ed,1);
        assert.equal(ed.document.getText(),'int value;\nint next;\n');
        await move(ed,0);
        assert.equal(ed.document.getText(),typed);
        listeners.close(ed.document);
    }
    {
        store = {version:1, tree:[], trash:[]};
        const typed = 'int/*me: required separator*/value;\n/*me ordinary block*/\nint next;\n';
        const ed = editorFor(typed);
        ed.document.languageId = 'c';
        await move(ed,0);
        await move(ed,2);
        assert.equal(ed.document.getText(),typed);
        assert.equal(tags().length,0);
        listeners.close(ed.document);
    }
    assert.equal(logic.inlineNoteDisplay('size',true,true).text,'/* size */');
    assert.equal(logic.inlineNoteDisplay('size',true).text,'// size');
    // The user can return to a collapsed row while the sidecar is still saving.
    {
        store = {version:1, tree:[], trash:[]};
        const ed = editorFor('f();  /*me: fast*/\ng();');
        await move(ed,0);
        let release, began;
        const started = new Promise(resolve => { began = resolve; });
        saveHook = () => { saveHook = async () => {}; began(); return new Promise(resolve => { release = resolve; }); };
        const leaving = move(ed,1);
        await started;
        const returning = move(ed,0);
        release();
        await Promise.all([leaving, returning]);
        await flush();
        assert.equal(ed.document.getText(), 'f();  /*me: fast*/\ng();', 'return during save must expand the note');
        listeners.close(ed.document);
    }
    for (const closedDocument of [false, true]) {
        store={version:1,tree:[],trash:[]};
        const ed=editorFor('a(); /*me: first*/\nb();\nc(); /*me: second*/\nd();');
        ed.selection=new Selection(new Position(2,0),new Position(2,0));
        let release, began;
        const started=new Promise(resolve=>{began=resolve;});
        saveHook=()=>{saveHook=async()=>{};began();return new Promise(resolve=>{release=resolve;});};
        const scanning=glue.rescanDocument(ed);
        await started;
        let editsAfterClose=0;
        const realEdit=ed.edit;
        ed.edit=async fn=>{editsAfterClose++;return realEdit(fn);};
        ed.selection=new Selection(new Position(3,0),new Position(3,0));
        listeners.selection({textEditor:ed,selections:ed.selections});
        api.window.visibleTextEditors=api.window.visibleTextEditors.filter(e=>e!==ed);
        ed.document.isClosed=closedDocument;
        if (closedDocument) listeners.close(ed.document);
        release();await scanning;await flush();
        assert.equal(editsAfterClose,0,'queued work must not edit a closed/replaced editor');
        assert.ok(ed.document.getText().includes('/*me: second*/'));
        listeners.close(ed.document);
        checks++;
    }
    {
        store={version:1,tree:[],trash:[]};
        const ed=editorFor('f(); /*me: note*/\ng();');
        const raw=ed.document.getText();
        ed.edit=async()=>{
            api.window.visibleTextEditors=api.window.visibleTextEditors.filter(e=>e!==ed);
            throw Error('TextEditor#edit not possible on closed editors');
        };
        await glue.collapseLine(ed,0);
        assert.equal(ed.document.getText(),raw);
        assert.equal(tags().length,0,'rejected edit must not create a stored note');
        listeners.close(ed.document);
        const live=editorFor('f(); /*me: note*/\ng();');
        live.edit=async()=>{throw Error('unrelated edit failure');};
        await assert.rejects(()=>glue.collapseLine(live,0),/unrelated edit failure/);
        listeners.close(live.document);
        checks++;
    }

    for (const eol of ['\n', '\r\n']) for (const bound of [false, true]) {
        store = { version: 1, tree: [], trash: [] };
        const clean = `a();${eol}f();${eol}g();`;
        const ed = editorFor(`a();${eol}/*me: second*/${eol}f();${eol}g();`,eol);
        let secondId;
        if (bound) {
            ed.selection=new Selection(new Position(3,0),new Position(3,0));
            await glue.rescanDocument(ed);
            secondId=tags()[0].id;
            await move(ed,1);
        } else await move(ed,1);
        // While editing the second note, a paste adds another complete note
        // outside its tracked span. Exiting must not leave that first note.
        await ed.edit(b=>b.insert(new Position(0,0),`/*me: first*/${eol}`));
        await move(ed,ed.document.lineCount-1);
        assert.equal(ed.document.getText(),clean,'exiting tracked note must also fold completed off-cursor siblings');
        assert.deepEqual(tags().map(t=>t.note.trim()).sort(),['first','second']);
        assert.equal(new Set(tags().map(t=>t.id)).size,2);
        if(secondId) assert.equal(tags().find(t=>t.note.trim()==='second').id,secondId);
        listeners.close(ed.document);
        checks++;
    }
    for(const eol of ['\n','\r\n']) {
        store={version:1,tree:[],trash:[]};
        const ed=editorFor(`a();${eol}/*me: second*/${eol}f();${eol}g();`,eol);
        await move(ed,1);
        await ed.edit(b=>b.insert(new Position(0,0),`/*me: first*/${eol}`));
        Object.defineProperty(ed,'selections',{configurable:true,get(){return [this._sel,new Selection(new Position(0,0),new Position(0,1))]}});
        await move(ed,ed.document.lineCount-1);
        assert.equal(ed.document.getText(),`/*me: first*/${eol}a();${eol}f();${eol}g();`,'secondary selection protects its private block');
        assert.deepEqual(tags().map(t=>t.note.trim()),['second']);
        Object.defineProperty(ed,'selections',{configurable:true,get(){return [this._sel]}});
        await move(ed,ed.document.lineCount-1);
        assert.equal(ed.document.getText(),`a();${eol}f();${eol}g();`);
        assert.deepEqual(tags().map(t=>t.note.trim()).sort(),['first','second']);
        listeners.close(ed.document);
        checks++;
    }

    for (const eol of ['\n', '\r\n']) for (const insertion of ['prepend', 'append']) {
        store = { version: 1, tree: [], trash: [] };
        const code = 'f(); // public prefix';
        const ed = editorFor(`${code} //me: old${eol}g();`, eol);
        ed.selection = new Selection(new Position(1,0), new Position(1,0));
        await glue.rescanDocument(ed);
        const id = tags()[0].id, original = tags()[0].original;
        await move(ed, 0);
        const text = ed.document.lineAt(0).text;
        const offset = insertion === 'prepend' ? text.indexOf('//me:') : text.length;
        await ed.edit(b => b.insert(new Position(0, offset), insertion === 'prepend' ? '//me: new ' : ' //me: new'));
        await move(ed, ed.document.lineCount - 1);
        assert.equal(ed.document.getText(), `${code}${eol}g();`, insertion + ' must leave no private marker in source');
        assert.equal(tags().length, 1, insertion + ' edits the explicitly bound grammar comment');
        assert.equal(tags()[0].id, id);
        assert.equal(tags()[0].original, original);
        const expected = insertion === 'prepend' ? 'new //me: old' : 'old //me: new';
        assert.equal(tags()[0].note, expected);
        for (let i=0; i<3; i++) {
            await move(ed,0);
            assert.equal(logic.inlineNoteSpans(ed.document.getText(),glue.markersForDocument(ed.document),false,undefined,'javascript').length,1);
            await move(ed,ed.document.lineCount-1);
            assert.equal(ed.document.getText(),`${code}${eol}g();`);
            assert.equal(tags().length,1);
            assert.equal(tags()[0].id,id);
            assert.equal(tags()[0].note,expected);
        }
        listeners.close(ed.document);
        checks++;
    }

    {
        store = { version: 1, tree: [], trash: [] };
        const ed = editorFor('//me: first\n//me: second\nf();\ng();');
        ed.selection = new Selection(new Position(3,0), new Position(3,0));
        await glue.rescanDocument(ed);
        const ids = tags().map(t=>t.id).sort();
        await move(ed,0);
        // Joining two already-bound line comments is not authority to merge
        // their identities. Leave the ambiguous buffer and both stored notes.
        const firstEnd=ed.document.lineAt(0).text.length;
        await ed.edit(b=>b.delete(new Range(0,firstEnd,1,0)));
        const joined=ed.document.getText();
        await move(ed,ed.document.lineCount-1);
        assert.equal(ed.document.getText(),joined,'two existing bindings cannot be merged by containment');
        assert.deepEqual(tags().map(t=>t.id).sort(),ids);
        assert.equal(tags().length,2);
        listeners.close(ed.document);
        checks++;
    }
    for (const eol of ['\n', '\r\n']) {
        store = { version: 1, tree: [], trash: [] };
        const clean = `f();${eol}g();`;
        const ed = editorFor(clean, eol);
        await move(ed, 0);
        // One paste finishes with the caret outside both complete blocks. No
        // intermediate selection could have established expandedLines.
        await ed.edit(b => b.insert(new Position(0, 0), `/*me: same*/${eol}/*me: same*/${eol}`));
        await move(ed, ed.document.lineCount - 1);
        assert.equal(ed.document.getText(), clean, 'complete pasted blocks outside the caret must collapse');
        assert.equal(tags().length, 2, 'identical bodies are still independent private notes');
        const ids = tags().map(t => t.id);
        assert.equal(new Set(ids).size, 2);
        listeners.close(ed.document);
        // A newly authored identical comment must not reclaim a hidden tag by
        // matching its body/marker/anchor. Only runtime bindings carry identity.
        const fresh = editorFor(`/*me: same*/${eol}${clean}`, eol);
        await move(fresh, fresh.document.lineCount - 1);
        assert.equal(fresh.document.getText(), clean);
        assert.equal(tags().length, 3);
        assert.ok(ids.every(id => tags().some(t => t.id === id)));
        listeners.close(fresh.document);
        checks++;
    }
    // A real selection event can arrive while an earlier scan awaits disk IO.
    // It must be queued, whereas selection shifts from our buffer edits remain
    // suppressed. The mock delays persistence explicitly instead of sleeping.
    {
        store = { version: 1, tree: [], trash: [] };
        const ed = editorFor('a(); /*me: first*/\nb();\nc(); /*me: second*/\nd();');
        ed.selection = new Selection(new Position(2, 0), new Position(2, 0));
        let releaseSave, saveStarted;
        const started = new Promise(resolve => { saveStarted = resolve; });
        saveHook = () => { saveHook = async () => {}; saveStarted(); return new Promise(resolve => { releaseSave = resolve; }); };
        const scanning = glue.rescanDocument(ed);
        await started;
        const away = new Position(3, 0);
        ed.selection = new Selection(away, away);
        listeners.selection({ textEditor: ed, selections: ed.selections });
        releaseSave();
        await scanning;
        await flush();
        assert.equal(ed.document.getText(), 'a();\nb();\nc();\nd();', 'cursor exit during persistence must not be dropped');
        assert.deepEqual(tags().map(t => t.note.trim()).sort(), ['first', 'second']);
        listeners.close(ed.document);
        checks++;
    }
    for (const eol of ['\n', '\r\n'])
        for (const input of [
            `/*me: first*/${eol}/*me: second*/${eol}f();${eol}g();`,
            `f(); /*me: first*/ /*me: second*/${eol}g();`,
            `/*me: first*/ /*me: second*/${eol}f();${eol}g();`,
            `//me: first${eol}/*me: second*/${eol}f();${eol}g();`
        ]) {
            store = { version: 1, tree: [], trash: [] };
            cfg['inlineNote.markers'] = ['me:'];
            const ed = editorFor(input, eol);
            ed.selection = new Selection(new Position(ed.document.lineCount - 1, 0), new Position(ed.document.lineCount - 1, 0));
            await glue.rescanDocument(ed);
            assert.equal(ed.document.getText(), `f();${eol}g();`, 'multi rescan clean');
            assert.deepEqual(tags().map(t => t.note.trim()).sort(), ['first', 'second'], 'each block must keep its own tag');
            assert.equal(new Set(tags().map(t => t.id)).size, 2);
            assert.ok(tags().every(t => t.original === 'f();'));
            const identities = tags().map(t => t.id).sort();
            for (let n = 0; n < 3; n++) {
                await move(ed, 1);
                await move(ed, 0);
                assert.equal(logic.inlineNoteSpans(ed.document.getText(), glue.markersForDocument(ed.document)).length, 2, 'expand entire group');
            assert.ok(tags().every(t => t.line === ed.document.getText().split(/\r?\n/).findIndex(line => line === 'f();') + 1), 'expanded private anchors must follow their code row');
                await move(ed, ed.document.lineCount - 1);
                assert.equal(ed.document.getText(), `f();${eol}g();`, 'multi cycle clean');
                assert.deepEqual(tags().map(t => t.id).sort(), identities, 're-collapse must update exact IDs');
                assert.deepEqual(tags().map(t => t.note.trim()).sort(), ['first', 'second']);
                checks++;
            }
            // A rescan of an expanded group must update its IDs, never add duplicates.
            await move(ed, 0);
            ed.selection = new Selection(new Position(ed.document.lineCount - 1, 0), new Position(ed.document.lineCount - 1, 0));
            await glue.rescanDocument(ed);
            await glue.rescanDocument(ed);
            assert.deepEqual(tags().map(t => t.id).sort(), identities);
            assert.equal(ed.document.getText(), `f();${eol}g();`);
            // Clear the first body, not its neighbor, and prove only its bound ID is deleted.
            await move(ed, 0);
            const span = logic.inlineNoteSpans(ed.document.getText(), glue.markersForDocument(ed.document))[0];
            const id = tags().find(t => t.note === span.note).id;
            await ed.edit(b => b.delete(new Range(ed.document.positionAt(span.start + span.marker.length), ed.document.positionAt(span.end - (span.marker.startsWith('/*') ? 2 : 0)))));
            await move(ed, ed.document.lineCount - 1);
            assert.equal(tags().length, 1);
            assert.notEqual(tags()[0].id, id);
            assert.equal(tags()[0].note.trim(), 'second');
            listeners.close(ed.document);
        }
    // A rejected editor edit cannot change storage or manufacture a binding.
    {
      store={version:1,tree:[],trash:[]};cfg['inlineNote.markers']=['me:'];
      const ed=editorFor('f(); /*me: real*/\ng();');
      ed.selection=new Selection(new Position(1,0),new Position(1,0));
      const realEdit=ed.edit;ed.edit=async()=>false;await glue.rescanDocument(ed);
      assert.equal(ed.document.getText(),'f(); /*me: real*/\ng();');assert.equal(tags().length,0);
      ed.edit=realEdit;await glue.rescanDocument(ed);const id=tags()[0].id;
      ed.edit=async()=>false;assert.deepEqual(await glue.expandLine(ed,0),[]);
      assert.equal(ed.document.getText(),'f();\ng();');assert.equal(tags()[0].id,id);
      listeners.close(ed.document);
    }
    // Required compatibility through actual glue + grammar, byte comparison and
    // real Git diff. This remains an in-memory editor simulation, not GUI/undo.
    const dir=fs.mkdtempSync(path.join(require('os').tmpdir(),'cjt-grammar-adapter-'));
    const git=(...args)=>require('child_process').execFileSync('git',['-C',dir,...args],{encoding:'utf8'});
    try {
      git('init','-q');fs.writeFileSync(path.join(dir,'.gitattributes'),'* -text\n');
      for(const eol of ['\n','\r\n']) for(const appearance of [false,true]) for(const [language,source,anchor,marker] of [
        ['c','#include <stdio.h>\nint main(void){ puts("ordinary"); /*me: real*/ return 0; }\n',1,'/*me:'],
        ['cpp','#include <vector>\nvoid f(){ auto s="ordinary"; g(); /*me: real*/ }\n',1,'/*me:'],
        ['csharp','var text="ordinary";\nf(); /*me: real*/\ng();\n',1,'/*me:'],
        ['python','text="ordinary"\nf() #me: real\ng()\n',1,'#me:'],
        ['java','class E {\n String s="ordinary";\n void f(){ g(); /*me: real*/ }\n}\n',2,'/*me:']
      ]) {
        const input=source.replace(/\n/g,eol);
        const span=logic.inlineNoteSpans(input,[marker],false,undefined,language)[0];assert.ok(span,JSON.stringify({language,input,parse:engine.commentRanges(input,language)}));
        const clean=input.slice(0,span.removeStart)+input.slice(span.removeEnd);
        fs.writeFileSync(path.join(dir,'sample'),clean);git('add','.');
        store={version:1,tree:[],trash:[]};cfg['inlineNote.markers']=['me:'];cfg['inlineNote.experimentalCommentAppearance']=appearance;
        const ed=editorFor(input,eol);ed.document.languageId=language;
        ed.selection=new Selection(new Position(ed.document.lineCount-1,0),new Position(ed.document.lineCount-1,0));
        await glue.rescanDocument(ed);assert.equal(ed.document.getText(),clean,language);
        assert.equal(tags().length,1);const identity=tags()[0].original,id=tags()[0].id;
        for(let cycle=0;cycle<3;cycle++) {
          await move(ed,anchor);assert.ok(ed.document.getText().includes(marker),language+' expansion');
          await move(ed,ed.document.lineCount-1);assert.equal(ed.document.getText(),clean,language+' collapse');
          assert.equal(tags()[0].id,id);assert.equal(tags()[0].original,identity);
          fs.writeFileSync(path.join(dir,'sample'),ed.document.getText());
          assert.deepEqual(fs.readFileSync(path.join(dir,'sample')),Buffer.from(clean));assert.equal(git('diff','--exit-code','--','sample'),'');
        }
        checks++;listeners.close(ed.document);
      }
    } finally {fs.rmSync(dir,{recursive:true,force:true});}
    // Restored source-traceable language providers: actual glue, actual Git,
    // normal strings/blocks retained, LF/CRLF, both display states.
    {
      const dir=fs.mkdtempSync(path.join(require('os').tmpdir(),'cjt-restored-adapter-'));
      const git=(...args)=>require('child_process').execFileSync('git',['-C',dir,...args],{encoding:'utf8'});
      try {
        git('init','-q');fs.writeFileSync(path.join(dir,'.gitattributes'),'* -text\n');
        for(const eol of ['\n','\r\n'])for(const appearance of [false,true])for(const [language,source,anchor,marker]of [
          ['perl','my $s="#me: literal";\nf(); #me: real\ng();\n',1,'#me:'],
          ['r','x <- "#me: literal"\nf() #me: real\ng()\n',1,'#me:'],
          ['dockerfile','FROM alpine\nRUN echo "#me: literal"\n#me: real\nRUN echo done\n',2,'#me:'],
          ['dockerfile','FROM alpine\nRUN <<EOF\n#me: literal 😀\nEOF\n#me: real\nRUN echo done\n',4,'#me:'],
          ['dockerfile',"FROM alpine\nRUN <<'EOF'\n#private: literal\nEOF\n#private: real\nRUN echo done\n",4,'#private:'],
          ['dockerfile','FROM alpine\nRUN <<FIRST <<SECOND\n#me: literal one\nFIRST\n#me: literal two\nSECOND\n#me: real\nRUN echo done\n',6,'#me:'],
          ['coffeescript','x = "#me: literal"\nf() #me: real\ng()\n',1,'#me:'],
          ['makefile',"NAME := value #me: real\nall:\n\t@echo '#me: literal'\n",0,'#me:']
        ]) {
          const input=source.replace(/\n/g,eol),span=logic.inlineNoteSpans(input,[marker],false,undefined,language)[0];assert.ok(span,language);
          const clean=input.slice(0,span.removeStart)+input.slice(span.removeEnd);
          fs.writeFileSync(path.join(dir,'sample'),clean);git('add','.');
          store={version:1,tree:[],trash:[]};cfg['inlineNote.markers']=[marker.slice(1)];cfg['inlineNote.experimentalCommentAppearance']=appearance;
          const ed=editorFor(input,eol);ed.document.languageId=language;
          ed.selection=new Selection(new Position(ed.document.lineCount-1,0),new Position(ed.document.lineCount-1,0));
          await glue.rescanDocument(ed);assert.equal(ed.document.getText(),clean,language);assert.equal(tags().length,1);
          const id=tags()[0].id,original=tags()[0].original;
          for(let cycle=0;cycle<3;cycle++) {
            await move(ed,anchor);assert.ok(ed.document.getText().includes(marker+' real'),language+' expansion');
            await move(ed,ed.document.lineCount-1);assert.equal(ed.document.getText(),clean,language+' collapse');
            assert.equal(tags()[0].id,id);assert.equal(tags()[0].original,original);
            fs.writeFileSync(path.join(dir,'sample'),ed.document.getText());assert.deepEqual(fs.readFileSync(path.join(dir,'sample')),Buffer.from(clean));
            assert.equal(git('diff','--exit-code','--','sample'),'');
          }
          checks++;listeners.close(ed.document);
        }
      } finally {fs.rmSync(dir,{recursive:true,force:true})}
    }
    // Unsupported trivia is never evidence for source deletion or a new tag.
    for(const [language,source,tokens]of [
      ['sql','select 1--x * price from t;\n',['x']],
      ['makefile','.RECIPEPREFIX := $(UNKNOWN)\nN := 1 #me: actual inline comment\n',['me:']],
      ['makefile',"all:\n\tprintf '%s' '#me: literal'\n",['me:']],
      ['makefile','.RECIPEPREFIX := >\nall:\n> echo "#me: literal"\n',['me:']]
    ]){
      store={version:1,tree:[],trash:[]};cfg['inlineNote.markers']=tokens;
      const ed=editorFor(source);ed.document.languageId=language;
      ed.selection=new Selection(new Position(ed.document.lineCount-1,0),new Position(ed.document.lineCount-1,0));
      await glue.rescanDocument(ed);await move(ed,0);await move(ed,ed.document.lineCount-1);
      assert.equal(ed.document.getText(),source);assert.equal(tags().length,0);listeners.close(ed.document);
    }
    // A clean-tree premature heredoc close must preserve an existing bound note.
    for(const eol of ['\n','\r\n']){
      store={version:1,tree:[],trash:[]};cfg['inlineNote.markers']=['me:'];
      const source=['FROM alpine',"RUN <<'HEALTHCHECK NONE'",'#me: payload','HEALTHCHECK NONE','#me: real','RUN echo done',''].join(eol);
      const ed=editorFor(source,eol);ed.document.languageId='dockerfile';
      ed.selection=new Selection(new Position(ed.document.lineCount-1,0),new Position(ed.document.lineCount-1,0));
      await glue.rescanDocument(ed);assert.equal(tags().length,1);const id=tags()[0].id,original=tags()[0].original,note=tags()[0].note;
      await move(ed,4);assert.ok(ed.document.getText().includes('#me: real'));
      await ed.edit(b=>b.insert(new Position(2,0),'HEALTHCHECK NONE '+eol));
      const uncertain=ed.document.getText();await move(ed,0);await glue.rescanDocument(ed);await glue.collapseLine(ed,5,true,id);
      assert.equal(ed.document.getText(),uncertain);assert.equal(tags().length,1);assert.equal(tags()[0].id,id);assert.equal(tags()[0].original,original);assert.equal(tags()[0].note,note);
      listeners.close(ed.document);
    }
    // Complete grammar boundaries must never include executable suffix code.
    for (const eol of ['\n','\r\n']) {
        store={version:1,tree:[],trash:[]};cfg['inlineNote.markers']=['me:'];
        const ed=editorFor(`/*me: Explain /* token */ runProduction(); // */${eol}next();`,eol);
        ed.selection=new Selection(new Position(1,0),new Position(1,0));
        await glue.rescanDocument(ed);
        assert.equal(ed.document.getText(),` runProduction(); // */${eol}next();`);
        assert.equal(tags().length,1);assert.equal(tags()[0].note,' Explain /* token ');
        listeners.close(ed.document);
        store={version:1,tree:[],trash:[]};
        const rust=`/* outer /* inner */ /*me: ordinary Rust comment */ tail */${eol}fn f() { /*me: real*/ }${eol}fn g(){}`;
        const re=editorFor(rust,eol);re.document.languageId='rust';
        re.selection=new Selection(new Position(2,0),new Position(2,0));await glue.rescanDocument(re);
        assert.ok(re.document.getText().includes('/*me: ordinary Rust comment */'));
        assert.equal(tags().length,1);assert.equal(tags()[0].note,' real');listeners.close(re.document);
    }
    // Interpolation can contain another template. Refuse the uncertain suffix;
    // neither block nor line marker text inside the nested string may be edited.
    for (const eol of ['\n','\r\n']) {
        for (const source of [
            'const text = `prefix ${`/*me: not note */`}`;',
            'const text = `prefix ${`//me: not note`}`;',
            'const text = `prefix ${`inner ${`/*me: nested */`}`}`;'
        ]) {
            store={version:1,tree:[],trash:[]};cfg['inlineNote.markers']=['me:'];
            const original=source+eol+'next();';const ed=editorFor(original,eol);
            ed.selection=new Selection(new Position(1,0),new Position(1,0));
            await glue.rescanDocument(ed);await move(ed,0);await move(ed,1);await glue.rescanDocument(ed);
            assert.equal(ed.document.getText(),original,'nested template source bytes must be unchanged');
            assert.equal(tags().length,0);listeners.close(ed.document);
        }
    }
    // Every glue path uses the same language policy. C# literal families stay
    // untouched in both appearance states, including custom marker text.
    const csharpSources = [
        'var text = $"{Foo("/*me: not a note */")}";',
        'var text = $"{Foo("//me: not a note")}";',
        'var text = @"literal ""quote"" /*me: raw */";',
        'var text = $@"{Foo("/*me: not a note */")}";',
        'var text = @$"{Foo("/*me: not a note */")}";',
        'var text = """raw " /*me: not a note */ """;',
        'var text = """"raw """ /*me: not a note */ """";',
        'var text = $$"""{{Foo("/*me: not a note */")}}""";'
    ];
    for (const eol of ['\n','\r\n']) for (const appearance of [false,true]) {
        cfg['inlineNote.experimentalCommentAppearance']=appearance;
        for (const source of csharpSources) {
            store={version:1,tree:[],trash:[]};cfg['inlineNote.markers']=['me:'];
            const original=source+eol+'next();';const ed=editorFor(original,eol);ed.document.languageId='csharp';
            ed.selection=new Selection(new Position(1,0),new Position(1,0));
            await glue.rescanDocument(ed);await move(ed,0);await move(ed,1);await glue.rescanDocument(ed);
            assert.equal(ed.document.getText(),original);assert.equal(glue.canonicalText(ed.document),original);
            assert.equal(tags().length,0);listeners.close(ed.document);
        }
    }
    // Stored bodies containing an actual closer cannot round-trip and stay in storage.
    for (const body of ['literal */ runProduction(); /*', 'unterminated */ "']) {
        store={version:1,tree:[],trash:[]};cfg['inlineNote.markers']=['me:'];
        const ed=editorFor('f(); /*me: seed*/\ng();');ed.selection=new Selection(new Position(1,0),new Position(1,0));
        await glue.rescanDocument(ed);tags()[0].note=body;
        const clean=ed.document.getText();const id=tags()[0].id;await move(ed,0);await move(ed,1);
        assert.equal(ed.document.getText(),clean);assert.equal(tags()[0].id,id);assert.equal(tags()[0].note,body);
        listeners.close(ed.document);
    }
    for (const languageId of ['makefile','sql','unregistered-language','plaintext']) {
        store={version:1,tree:[],trash:[]};const ed=editorFor('f(); /*me: old*/\ng();');
        ed.selection=new Selection(new Position(1,0),new Position(1,0));await glue.rescanDocument(ed);
        const id=tags()[0].id;ed.document.languageId=languageId;const clean=ed.document.getText();
        await move(ed,0);await glue.collapseLine(ed,0,true,id);await move(ed,1);await glue.rescanDocument(ed);
        assert.equal(ed.document.getText(),clean);assert.equal(tags()[0].id,id);listeners.close(ed.document);
    }
    store={version:1,tree:[],trash:[]};cfg['inlineNote.markers']=['me:'];
    {
        const ed=editorFor('f(); /*me: old*/\ng();');
        ed.selection=new Selection(new Position(1,0),new Position(1,0));await glue.rescanDocument(ed);
        const id=tags()[0].id;delete tags()[0].inlineMarker;cfg['inlineNote.markers']=[];
        await glue.collapseLine(ed,0,true,id);await move(ed,0);
        assert.equal(tags().length,1);assert.equal(tags()[0].id,id);assert.equal(ed.document.getText(),'f();\ng();');
        listeners.close(ed.document);cfg['inlineNote.markers']=['me:'];
    }
    // Reopening on a saved expanded note must hide its preview and retain its ID.
    {
        store = { version: 1, tree: [], trash: [] };
        const ed = editorFor('f(); /*me: saved*/\ng();');
        ed.selection = new Selection(new Position(1,0), new Position(1,0));
        await glue.rescanDocument(ed);
        const id = tags()[0].id;
        await move(ed,0);
        const reopened = editorFor(ed.document.getText());
        listeners.close(ed.document);
        reopened.document.isDirty = false;
        await glue.rescanDocument(reopened);
        assert.deepEqual([...glue.expandedInlineNoteIds(reopened.document)], [id], 'saved active-row preview duplicated');
        await move(reopened,1);
        assert.equal(reopened.document.getText(), 'f();\ng();');
        assert.deepEqual(tags().map(tag=>tag.id), [id]);
        listeners.close(reopened.document);
    }
    // Simulate close/reopen: exact saved expanded notes can reclaim each stored
    // ID once, while differing bodies are never overwritten by anchor matching.
    for (const same of [false, true]) {
        store = { version: 1, tree: [], trash: [] };
        cfg['inlineNote.markers'] = ['me:'];
        const ed = editorFor(`f(); /*me: first*/ /*me: ${same ? 'first' : 'second'}*/\ng();`);
        ed.selection = new Selection(new Position(1,0), new Position(1,0));
        await glue.rescanDocument(ed);
        const ids = tags().map(t => t.id).sort();
        assert.equal(ids.length, 2);
        await move(ed,0);
        const saved = ed.document.getText();
        listeners.close(ed.document);
        const reopened = editorFor(saved);
        reopened.selection = new Selection(new Position(reopened.document.lineCount-1,0), new Position(reopened.document.lineCount-1,0));
        await glue.rescanDocument(reopened);
        assert.equal(reopened.document.getText(), 'f();\ng();');
        assert.deepEqual(tags().map(t=>t.id).sort(), ids);
        listeners.close(reopened.document);
    }
    // Adding an unbound new block alongside a bound expanded one must not leave
    // source residue or overwrite either existing ID.
    for (const eol of ['\n', '\r\n']) {
        store = { version: 1, tree: [], trash: [] };
        cfg['inlineNote.markers'] = ['me:'];
        const ed = editorFor(`f(); /*me: first*/${eol}g();`, eol);
        ed.selection = new Selection(new Position(1, 0), new Position(1, 0));
        await glue.rescanDocument(ed);
        const id = tags()[0].id;
        await move(ed, 0);
        const first = logic.inlineNoteSpans(ed.document.getText(), glue.markersForDocument(ed.document))[0];
        await ed.edit(b => b.insert(ed.document.positionAt(first.end), ' /*me: second*/'));
        await move(ed, ed.document.lineCount - 1);
        assert.equal(ed.document.getText(), `f();${eol}g();`);
        assert.deepEqual(tags().map(t => t.note.trim()).sort(), ['first', 'second']);
        assert.ok(tags().some(t => t.id === id));
        listeners.close(ed.document);
        // Leaving an unfinished edit must retain its identity binding until closed.
        store = { version: 1, tree: [], trash: [] };
        const edit = editorFor(`a();${eol}/*me: note*/${eol}f();${eol}g();`, eol);
        edit.selection = new Selection(new Position(3, 0), new Position(3, 0));
        await glue.rescanDocument(edit);
        const oldId = tags()[0].id;
        await move(edit, 1);
        const original = logic.inlineNoteSpans(edit.document.getText(), glue.markersForDocument(edit.document))[0];
        await edit.edit(b => b.delete(new Range(edit.document.positionAt(original.end - 2), edit.document.positionAt(original.end))));
        await move(edit, 0);
        assert.ok(edit.document.getText().includes('/*me: note'));
        assert.equal(tags()[0].id, oldId);
        await move(edit, 1);
        await edit.edit(b => b.insert(edit.document.lineAt(1).range.end, '*/'));
        await move(edit, edit.document.lineCount - 1);
        assert.equal(edit.document.getText(), `a();${eol}f();${eol}g();`);
        assert.equal(tags().length, 1);
        assert.equal(tags()[0].id, oldId);
        listeners.close(edit.document);
    }
    for (const eol of ['\n', '\r\n'])
        for (const mode of ['inline', 'before', 'after']) {
            store = { version: 1, tree: [], trash: [] };
            cfg['inlineNote.markers'] = ['me:'];
            const clean = `a();${eol}b();${eol}c();${mode === 'after' ? eol : ''}`;
            const note = `${eol} * raw * x${eol} `;
            const text = mode === 'inline' ? `a();  /*me:${note}*/${eol}b();${eol}c();` : mode === 'before' ? `a();${eol}/*me:${note}*/${eol}b();${eol}c();` : `a();${eol}b();${eol}c();${eol}/*me:${note}*/`;
            const ed = editorFor(text, eol), start = mode === 'inline' ? 0 : mode === 'before' ? 1 : 3;
            // Remember and move within block before leaving.
            await move(ed, start);
            await move(ed, start + 1);
            assert.ok(ed.document.getText().includes('/*me:'));
            await move(ed, mode === 'after' ? 0 : mode === 'before' ? start + note.split('\n').length : ed.document.lineCount - 1);
            assert.equal(ed.document.getText(), clean, mode + ' initial collapse');
            assert.equal(tags().length, 1);
            assert.equal(tags()[0].note, note);
            const original = tags()[0].original, id = tags()[0].id;
            for (let i = 0; i < 3; i++) {
                // First leave any suppressed anchor row, then enter its code row.
                await move(ed, tags()[0].line === 1 ? 2 : 0);
                await move(ed, tags()[0].line - 1);
                assert.equal(logic.inlineNoteSpans(ed.document.getText(), glue.markersForDocument(ed.document)).length, 1, mode + ' expand');
                const previewIds = glue.expandedInlineNoteIds(ed.document);
                assert.deepEqual([...previewIds], [id], mode + ' hides only the expanded note ID');
                assert.ok(!previewIds.has('unrelated-note-on-same-row'));
                const rawBeforeAppearance = ed.document.getText(), storeBeforeAppearance = JSON.stringify(store);
                for (const experimental of [false, true, false]) {
                    cfg['inlineNote.experimentalCommentAppearance'] = experimental;
                    assert.deepEqual([...glue.expandedInlineNoteIds(ed.document)], [id], 'preview suppression independent of appearance');
                }
                assert.equal(ed.document.getText(), rawBeforeAppearance);
                assert.equal(JSON.stringify(store), storeBeforeAppearance);
                cfg['inlineNote.markers'] = ['changed:'];
                await move(ed, mode === 'after' ? 0 : ed.document.lineCount - 1);
                assert.equal(ed.document.getText(), clean, mode + ' cycle');
                assert.equal(glue.expandedInlineNoteIds(ed.document).size, 0, 'collapsed note preview returns');
                assert.equal(tags().length, 1);
                assert.equal(tags()[0].original, original);
                assert.equal(tags()[0].id, id);
                checks++;
            }
            listeners.close(ed.document);
        }
    assert.ok(presentationEvents >= 36, 'expansion and collapse notify presentation after bindings update');
    presentationSubscription.dispose();
    console.log(`PASS: ${checks} adapter cycles (including shared-anchor independent IDs/deletion) across LF/CRLF, inline/exclusive-before/exclusive-EOF, stored marker changes; expanded-group rescans, appended new blocks and unfinished edits and ambiguous-nesting production-code/tag preservation and nested-template/C# literal bytes, unsupported-language identity and expansion round-trip refusal also checked. In-memory simulation only.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
