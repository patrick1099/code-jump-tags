// Editor-only acceptance: these tests require a real Extension Host. They are not
// included in vitest and must not be reported as passed when the host cannot start.
const assert = require("assert");
const vscode = require("vscode");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { awaitEditorState, settle, moveCursor, typeText, allTags, readStore, wsRoot } = require("./helpers");
let serial = 0;
let saved;
const directories = [];
const key = "inlineNote.experimentalCommentAppearance";

async function fixture(eol, experimental, initial, languageId = "javascript") {
  await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  const dir = fs.mkdtempSync(path.join(wsRoot(), "block-note-"));
  directories.push(dir);
  const extension = ({ csharp: "cs", rust: "rs", c: "c", cpp: "cpp", python: "py", java: "java", perl: "pl", r: "r", sql: "sql", coffeescript: "coffee", dockerfile: "dockerfile" })[languageId] ?? "js";
  const file = path.join(dir, `case-${serial++}.${extension}`);
  const clean = initial ?? `const value = 2;${eol}${eol}consume(value);${eol}finish();${eol}`;
  fs.writeFileSync(path.join(dir, ".gitattributes"), "* -text\n");
  fs.writeFileSync(file, clean);
  // Compare the actual editor file, without registering one SCM provider per fixture.
  const gitDir = fs.mkdtempSync(path.join(require("os").tmpdir(), "cjt-git-index-"));
  directories.push(gitDir);
  execFileSync("git", ["init", "--bare", "-q", gitDir]);
  const git = (...args) => execFileSync("git", ["--git-dir", gitDir, "--work-tree", dir, ...args], { cwd: dir, encoding: "utf8" });
  git("add", "--", ".gitattributes", path.basename(file));
  await vscode.workspace.getConfiguration("codeJumpTags").update(key, experimental, vscode.ConfigurationTarget.Workspace);
  const doc = await vscode.workspace.openTextDocument(file);
  assert.strictEqual(doc.languageId, languageId, "fixture must use the actual language policy");
  const editor = await vscode.window.showTextDocument(doc, { preview: false });
  await settle();
  const rel = path.relative(wsRoot(), file).split(path.sep).join("/");
  const tags = () => allTags(readStore()).filter(t => t.file === rel && t.inline);
  const exact = async () => {
    await awaitEditorState(() => doc.getText() === clean, "clean-source-before-save", editor);
    await doc.save();
    // onDidSave listeners persist asynchronously after the save command resolves.
    // Wait for sidecar work before the caller reads JSON/identity.
    await settle();
    assert.deepStrictEqual(fs.readFileSync(file), Buffer.from(clean));
    assert.strictEqual(git("diff", "--exit-code", "--", path.basename(file)), "");
  };
  return { editor, doc, clean, tags, exact };
}

async function append(editor, text) {
  await moveCursor(editor, 0, editor.document.lineAt(0).text.length);
  await typeText(text);
  await settle();
}

describe("block private notes: real editor matrix", function () {
  this.timeout(120000);
  before(() => { saved = vscode.workspace.getConfiguration("codeJumpTags").inspect(key)?.workspaceValue; });
  after(async () => {
    await vscode.workspace.getConfiguration("codeJumpTags").update(key, saved, vscode.ConfigurationTarget.Workspace);
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    for (const dir of directories) await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  for (const eol of ["\n", "\r\n"]) for (const experimental of [false, true]) {
    it(`input, interior moves, repeat collapse/save, stars: ${JSON.stringify(eol)}, appearance=${experimental}`, async () => {
      const { editor, doc, tags, exact } = await fixture(eol, experimental);
      const note = `${eol} * a * b${eol} * **bold** and *ptr${eol} `;
      await append(editor, ` \t /*me:${note}*/`);
      // The real `type` command can apply language auto-indent on LF input.
      // Preserve what the editor actually inserted, not the pre-command payload.
      const typed = doc.getText();
      const typedNote = typed.slice(typed.indexOf("/*me:") + 5, typed.indexOf("*/", typed.indexOf("/*me:")));
      for (const row of [1, 2, 3, 0]) {
        await moveCursor(editor, row);
        assert.ok(doc.getText().includes("/*me:"), "moving within the block must keep it editable");
      }
      await moveCursor(editor, doc.lineCount - 1);
      await exact();
      assert.strictEqual(tags().length, 1);
      assert.strictEqual(tags()[0].note, typedNote);
      const identity = tags()[0].original;
      for (let i = 0; i < 3; i++) {
        await moveCursor(editor, 0);
        assert.strictEqual(doc.getText().split("/*me:").length - 1, 1);
        await vscode.workspace.getConfiguration("codeJumpTags").update(key, !experimental, vscode.ConfigurationTarget.Workspace);
        let observedTags;
        await awaitEditorState(() => { observedTags = tags(); return observedTags.length === 1; }, "appearance-sidecar-snapshot", editor);
        assert.strictEqual(observedTags?.[0]?.note, typedNote, "appearance toggle must not rewrite the raw note");
        await moveCursor(editor, doc.lineCount - 1);
        await exact();
        assert.strictEqual(tags().length, 1);
        assert.strictEqual(tags()[0].original, identity);
      }
    });
    it(`exclusive rows, ordinary comments, unfinished input: ${JSON.stringify(eol)}, appearance=${experimental}`, async () => {
      const { editor, doc, tags, exact } = await fixture(eol, experimental);
      await moveCursor(editor, 2);
      const beforePaste = doc.version;
      const inserted = await editor.edit(edit => edit.insert(new vscode.Position(2, 0), `/*me:${eol}first${eol}second*/${eol}`));
      assert.ok(inserted && doc.version > beforePaste, "paste must change this fixture before checking collapse");
      await settle();
      // Leaving onto the immediate code anchor must not re-expand the new note.
      await moveCursor(editor, 5);
      await exact();
      assert.strictEqual(tags().length, 1);
      assert.strictEqual(tags()[0].inlinePlacement, "before");
      await moveCursor(editor, 0);
      await moveCursor(editor, 2);
      assert.ok(doc.getText().includes("/*me:"));
      await moveCursor(editor, doc.lineCount - 1);
      await exact();
      // Unfinished blocks stay in the buffer, even after leaving them.
      await moveCursor(editor, 0, doc.lineAt(0).text.length);
      const unfinished = doc.lineAt(0).text + "  /*me: unfinished";
      await vscode.commands.executeCommand("type", { text: "  /*me: unfinished" });
      assert.strictEqual(doc.lineAt(0).text, unfinished, "fixture must contain an unclosed block before leaving");
      await moveCursor(editor, doc.lineCount - 1);
      assert.ok(doc.getText().includes("/*me: unfinished"));
    });
  }
  for (const eol of ["\n", "\r\n"]) {
    for (const input of ["  /*me: first*/ /*me: second*/", `\n/*me: first*/\n/*me: second*/\n`]) {
      it(`shared anchor retains separate private IDs ${JSON.stringify(eol)} ${JSON.stringify(input)}`, async () => {
        const { editor, doc, tags, exact } = await fixture(eol, false);
        if (input.startsWith("\n")) {
          await moveCursor(editor, 2);
          await typeText(`/*me: first*/${eol}/*me: second*/${eol}`);
          await settle();
        } else await append(editor, input);
        await moveCursor(editor, doc.lineCount - 1);
        await exact();
        assert.deepStrictEqual(tags().map(t => t.note.trim()).sort(), ["first", "second"]);
        const ids = tags().map(t => t.id).sort();
        for (let i = 0; i < 3; i++) {
          await moveCursor(editor, doc.lineCount - 1);
          const beforeExpand = tags().map(t => ({ id: t.id, line: t.line, note: t.note, placement: t.inlinePlacement }));
          const targetLine = tags()[0].line - 1;
          await moveCursor(editor, targetLine);
          const markerCount = doc.getText().split("/*me:").length - 1;
          if (markerCount !== 2) {
            console.error("SHARED_ANCHOR_DIAGNOSTIC", JSON.stringify({
              iteration: i, eol, input, targetLine, beforeExpand,
              afterExpand: tags().map(t => ({ id: t.id, line: t.line, note: t.note, placement: t.inlinePlacement })),
              selection: { anchor: editor.selection.anchor, active: editor.selection.active },
              source: doc.getText(), markerCount
            }));
          }
          assert.strictEqual(markerCount, 2);
          await moveCursor(editor, doc.lineCount - 1);
          await exact();
          assert.deepStrictEqual(tags().map(t => t.id).sort(), ids);
        }
      });
    }
    it(`EOF note preserves an existing final EOL ${JSON.stringify(eol)}`, async () => {
      const { editor, doc, tags, exact } = await fixture(eol, false);
      await moveCursor(editor, doc.lineCount - 1);
      await vscode.commands.executeCommand("type", { text: "/*me: eof*/" });
      await settle();
      await moveCursor(editor, 0);
      await exact();
      assert.strictEqual(tags().length, 1);
    });
  }
  for (const raw of [
    "if (x) /[/*me: regex content */]/.test(x);\nf();\n",
    'const text = `prefix ${`/*me: not note */`}`;\nnext();\n',
    'const text = `prefix ${`//me: not note`}`;\nnext();\n',
  ]) {
    it(`protects literal/ordinary comment source ${JSON.stringify(raw)}`, async () => {
      const { editor, doc, tags, exact } = await fixture("\n", false, raw);
      await moveCursor(editor, doc.lineCount - 1);
      await vscode.commands.executeCommand("codeJumpTags.rescanInlineNotes");
      await settle();
      await exact();
      assert.strictEqual(tags().length, 0);
    });
  }
  for (const eol of ["\n", "\r\n"]) for (const prefix of [
    "#define ADD(a,b) \\\n  ((a)+(b))\n",
    "void unfinished(void) { x = ; }\n",
    "__root const unsigned char x=0;\n"
  ]) it(`C unrelated macro/extension/incomplete statement preserves note lifecycle ${JSON.stringify(eol)} ${JSON.stringify(prefix)}`, async () => {
    const clean = (prefix + "void f(void) {\n  int x=0;\n}\n").replace(/\n/g, eol);
    const { editor, doc, tags, exact } = await fixture(eol, false, clean, "c");
    const line = doc.getText().split(eol).findIndex(s => s.includes("int x=0;"));
    await moveCursor(editor, line, doc.lineAt(line).text.length);
    await typeText("  //me: macro-safe memo");
    await moveCursor(editor, doc.lineCount - 1);
    await exact();
    assert.strictEqual(tags().length, 1);
    assert.strictEqual(tags()[0].note.trim(), "macro-safe memo");
    const id = tags()[0].id, original = tags()[0].original;
    for (let cycle = 0; cycle < 2; cycle++) {
      await moveCursor(editor, line);
      await awaitEditorState(() => doc.getText().includes("//me:"), "c-safe-reexpand", editor);
      assert.ok(doc.getText().includes("//me:"));
      await moveCursor(editor, doc.lineCount - 1);
      await exact();
      assert.strictEqual(tags()[0].id, id);
      assert.strictEqual(tags()[0].original, original);
    }
  });
  for (const eol of ["\n", "\r\n"]) it(`C++ header-name markers remain literal ${JSON.stringify(eol)}`, async () => {
    const clean = '#if __has_include(<foo//me: fake.h>)\n#endif\nint safe;\n'.replace(/\n/g,eol);
    const { editor, doc, tags, exact } = await fixture(eol, false, clean, "cpp");
    await moveCursor(editor, doc.lineCount - 1);
    await vscode.commands.executeCommand("codeJumpTags.rescanInlineNotes");
    await settle(); await exact();
    assert.strictEqual(tags().length, 0, "header-name must not generate a tag");
    await moveCursor(editor, 2, doc.lineAt(2).text.length);
    await typeText("  //me: real note");
    await moveCursor(editor, doc.lineCount - 1); await exact();
    assert.strictEqual(tags().length, 1);
    assert.strictEqual(tags()[0].note.trim(), "real note");
  });
  it("C expanded note survives temporary unproven lexical region with identity intact", async () => {
    const { editor, doc, tags, exact } = await fixture("\n", false, "void f(void) {\n  int x=0;\n}\n", "c");
    await moveCursor(editor, 1, doc.lineAt(1).text.length);
    await typeText("  //me: preserve stored memo");
    await moveCursor(editor, doc.lineCount - 1); await exact();
    const saved = { ...tags()[0] };
    await moveCursor(editor, 1);
    await awaitEditorState(() => doc.getText().includes("//me:"), "c-before-unproven", editor);
    assert.ok(doc.getText().includes("//me:"));
    await editor.edit(b => b.insert(new vscode.Position(0, 0), '"'));
    await moveCursor(editor, doc.lineCount - 1); await settle();
    assert.ok(doc.getText().includes("//me:"), "unsafe state must preserve raw note");
    assert.strictEqual(tags().length, 1);
    assert.strictEqual(tags()[0].id, saved.id);
    assert.strictEqual(tags()[0].note, saved.note);
    assert.strictEqual(tags()[0].original, saved.original);
    await editor.edit(b => b.delete(new vscode.Range(0, 0, 0, 1)));
    await moveCursor(editor, 1); await moveCursor(editor, doc.lineCount - 1); await exact();
    assert.strictEqual(tags()[0].id, saved.id);
    assert.strictEqual(tags()[0].note, saved.note);
    assert.strictEqual(tags()[0].original, saved.original);
  });
  it("Rust nested ordinary blocks retain all inner marker bytes", async () => {
    const raw="/* outer /* inner */ /*me: ordinary Rust comment */ tail */\nfn f() {}\n";
    const { editor, doc, tags, exact } = await fixture("\n", false, raw, "rust");
    await moveCursor(editor, doc.lineCount - 1);
    await vscode.commands.executeCommand("codeJumpTags.rescanInlineNotes");
    await settle(); await exact(); assert.strictEqual(tags().length, 0);
  });
  for (const eol of ["\n", "\r\n"]) for (const experimental of [false, true]) {
    for (const [language, clean, line, marker] of [
      ["c", '#include <stdio.h>\nint main(void){ puts("ordinary"); return 0; }\n', 1, "/*me:"],
      ["cpp", '#include <vector>\nvoid f(){ auto s="ordinary"; g(); }\n', 1, "/*me:"],
      ["csharp", 'var text="ordinary";\nf();\ng();\n', 1, "/*me:"],
      ["python", 'text="ordinary"\nf()\ng()\n', 1, "#me:"],
      ["java", 'class E {\n String s="ordinary";\n void f(){ g(); }\n}\n', 2, "/*me:"]
    ]) it(`required language compatibility ${language} ${JSON.stringify(eol)} appearance=${experimental}`, async () => {
      const { editor, doc, tags, exact } = await fixture(eol, experimental, clean.replace(/\n/g,eol), language);
      await moveCursor(editor, line, doc.lineAt(line).text.length);
      await typeText(` \t ${marker} real`);
      if (marker.startsWith("/*")) {
        const at = editor.selection.active;
        const suffix = doc.lineAt(at.line).text.slice(at.character);
        if (suffix.startsWith("*/")) {
          // Accept the language editor's existing closer, as with Right twice.
          await vscode.commands.executeCommand("cursorRight");
          await vscode.commands.executeCommand("cursorRight");
        } else await typeText("*/");
        assert.ok(doc.lineAt(line).text.endsWith("/*me: real*/"), "test input must be one well-formed block");
      }
      await moveCursor(editor, doc.lineCount - 1);
      await exact(); assert.strictEqual(tags().length, 1);
      const id=tags()[0].id, original=tags()[0].original;
      await moveCursor(editor,line);
      await awaitEditorState(() => doc.getText().includes(marker), "language-note-reexpanded-" + language, editor);
      assert.ok(doc.getText().includes(marker));
      await moveCursor(editor,doc.lineCount-1);await exact();
      assert.strictEqual(tags()[0].id,id);assert.strictEqual(tags()[0].original,original);
    });
  }
  for (const eol of ["\n", "\r\n"]) for (const experimental of [false, true]) {
    for (const [language, clean, line, marker] of [
      ["perl", 'my $text="#me: literal";\nf();\ng();\n', 1, "#me:"],
      ["r", 'x <- "#me: literal"\nf()\ng()\n', 1, "#me:"],
      ["coffeescript", 'x = "#me: literal"\nf()\ng()\n', 1, "#me:"]
    ]) it(`restored language ${language} ${JSON.stringify(eol)} appearance=${experimental}`, async () => {
      const { editor, doc, tags, exact } = await fixture(eol, experimental, clean.replace(/\n/g,eol), language);
      await moveCursor(editor, line, doc.lineAt(line).text.length);
      await vscode.commands.executeCommand("type", { text: ` \t ${marker} real` });
      await moveCursor(editor, doc.lineCount - 1);
      await exact(); assert.strictEqual(tags().length, 1);
      const id=tags()[0].id, original=tags()[0].original;
      await moveCursor(editor,line); assert.ok(doc.getText().includes(marker+" real"));
      await moveCursor(editor,doc.lineCount-1);await exact();
      assert.strictEqual(tags()[0].id,id);assert.strictEqual(tags()[0].original,original);
    });
    it(`Dockerfile own comment rows ${JSON.stringify(eol)} appearance=${experimental}`, async () => {
      const clean='FROM alpine'+eol+'RUN echo "#me: literal"'+eol+'RUN echo done'+eol;
      const { editor,doc,tags,exact }=await fixture(eol,experimental,clean,"dockerfile");
      await moveCursor(editor,2,0);
      await vscode.commands.executeCommand("type",{text:"#me: real"+eol});
      await moveCursor(editor,doc.lineCount-1);await exact();assert.strictEqual(tags().length,1);
    });
  }
  for(const eol of ["\n","\r\n"])for(const experimental of [false,true]){
    it(`Docker heredoc raw bytes ${JSON.stringify(eol)} appearance=${experimental}`,async()=>{
      const clean=['FROM alpine','RUN <<EOF','#me: literal 😀','EOF','RUN echo done',''].join(eol);
      const {editor,doc,tags,exact}=await fixture(eol,experimental,clean,'dockerfile');
      await moveCursor(editor,4,0);await vscode.commands.executeCommand('type',{text:'#me: real'+eol});
      await moveCursor(editor,doc.lineCount-1);await exact();assert.strictEqual(tags().length,1);
      const id=tags()[0].id,original=tags()[0].original;
      for(let i=0;i<3;i++){
        await moveCursor(editor,4);await awaitEditorState(() => doc.getText().includes('#me: real'), 'docker-expanded', editor);assert.ok(doc.getText().includes('#me: real'));
        await moveCursor(editor,doc.lineCount-1);await exact();
        assert.strictEqual(tags()[0].id,id);assert.strictEqual(tags()[0].original,original);
      }
    });
  }
  it("first C-style closer cannot consume production code", async () => {
    const clean = " runProduction(); // */\nnext();\n";
    const { editor, doc, tags, exact } = await fixture("\n", false, clean);
    await moveCursor(editor, 0, 0);
    await vscode.commands.executeCommand("type", { text: "/*me: Explain /* token */" });
    await moveCursor(editor, doc.lineCount - 1);
    await exact();
    assert.strictEqual(tags()[0].note, " Explain /* token ");
  });
  for (const eol of ["\n", "\r\n"]) for (const appearance of [false, true]) {
    it(`C# literal families stay byte-exact ${JSON.stringify(eol)} appearance=${appearance}`, async () => {
      for (const source of [
        'var text = $"{Foo("/*me: not a note */")}";',
        'var text = $"{Foo("//me: not a note")}";',
        'var text = @"raw ""quote"" /*me: not a note */";',
        'var text = $@"{Foo("/*me: not a note */")}";',
        'var text = @$"{Foo("/*me: not a note */")}";',
        'var text = """raw " /*me: not a note */ """;',
        'var text = """"raw """ /*me: not a note */ """";',
        'var text = $$"""{{Foo("/*me: not a note */")}}""";'
      ]) {
        const { editor, doc, tags, exact } = await fixture(eol, appearance, source + eol + "next();" + eol, "csharp");
        await moveCursor(editor, doc.lineCount - 1);
        await vscode.commands.executeCommand("codeJumpTags.rescanInlineNotes");
        await settle();await exact();assert.strictEqual(tags().length, 0);
      }
    });
  }
  it("custom marker, block-internal typing, clearing and undo/rescan preserve identity", async () => {
    const cfg = vscode.workspace.getConfiguration("codeJumpTags");
    const old = cfg.inspect("inlineNote.markers")?.workspaceValue;
    await cfg.update("inlineNote.markers", ["private:"], vscode.ConfigurationTarget.Workspace);
    try {
      const { editor, doc, tags, exact } = await fixture("\n", false);
      await append(editor, "  /*private: first");
      await vscode.commands.executeCommand("type", { text: "\n" });
      assert.ok(doc.getText().includes("/*private:"));
      await typeText("second */");
      await moveCursor(editor, doc.lineCount - 1);
      await exact();
      const before = tags()[0];
      assert.ok(before.note.includes("first") && before.note.includes("second"));
      await vscode.commands.executeCommand("undo");
      await settle();
      await vscode.commands.executeCommand("codeJumpTags.rescanInlineNotes");
      await settle();
      assert.strictEqual(tags().length, 1, "undo/rescan must not duplicate a private tag");
      assert.strictEqual(tags()[0].original, before.original);
      // The editor groups the closing keystrokes with our non-undo-stop fold.
      // Undo can therefore restore an unfinished block, which must stay intact.
      // Redo that user edit before testing deletion of a complete expanded body.
      await vscode.commands.executeCommand("redo");
      await settle();
      // Undo/rescan can leave the cursor on a deliberately just-collapsed anchor.
      // Leave and re-enter it before exercising a real expanded-body deletion.
      await moveCursor(editor, doc.lineCount - 1);
      await moveCursor(editor, 0);
      await awaitEditorState(() => doc.getText().includes("/*private:"), "custom-marker-expanded-before-clear", editor);
      const raw = doc.getText();
      console.log("CUSTOM_EXPAND_OBSERVATION", JSON.stringify({ source: raw, selection: editor.selection, visible: vscode.window.visibleTextEditors.includes(editor), closed: doc.isClosed, tags: (() => { try { return tags(); } catch (error) { return { observationError: String(error) }; } })() }));
      const markerAt = raw.indexOf("/*private:");
      assert.ok(markerAt >= 0, "private note must be expanded before clearing its body");
      const start = markerAt + "/*private:".length;
      const end = raw.indexOf("*/", start);
      assert.ok(end >= start, "expanded private note must have a closer: " + JSON.stringify({raw}));
      await editor.edit(b => b.delete(new vscode.Range(doc.positionAt(start), doc.positionAt(end))));
      await moveCursor(editor, doc.lineCount - 1);
      assert.strictEqual(tags().length, 0, "cleared private note goes to trash");
    } finally {
      await cfg.update("inlineNote.markers", old, vscode.ConfigurationTarget.Workspace);
    }
  });
});
