# Code Jump Tags

[中文](https://github.com/patrick1099/code-jump-tags/blob/main/README.zh-CN.md) | **English**

Put a note beside an unfamiliar line of code and jump back to it from the tag tree or a copied
link. Code Jump Tags keeps the note with its line as you edit.

## Getting started

```sh
code --install-extension patrick1099.code-jump-tags
```

1. Open a folder or workspace in VS Code.
2. Open Code Jump Tags from the Activity Bar.
3. Click the plus button in the view title, or run `Code Jump Tags: Enter Tag Edit Mode` from the
   command palette.
4. Click the gutter `+` beside a line and enter your note.
5. Click a tag in the tree, in the gutter hover, or in a copied link to jump back.

Tags are stored in `.code-jump-tags/store.json` inside the current workspace. If an older
`.lodestar` store exists, it is migrated on load.

## What it does

- Several tags can share one line. Every `+` click adds another; they render side by side above the
  line as `⌖ A | ⌖ B`, and the line's hover lists them all.
- Write a scratch note in a supported comment and move the cursor away to fold it into a label.
- Tags follow their code. Rename a variable, cut and paste the line, edit in place: the tag stays on
  the line you meant.
- Tags flag themselves as **suspect** when the file changed behind the extension's back.
- Group tags in nested folders. Drag to move or reorder them.
- Copy a tag or a whole folder as `vscode://` links.
- Deletions go to a recoverable trash list.

## Common workflows

### Add a tag

Enter tag edit mode, click the gutter `+`, write a note and click **Add Tag**.
The note appears above its line and in the tag tree.

![Add a tag beside a line of code](images/demo-add-tag.gif)

### Edit a tag

Click the tag's own short note above the line, or its `✎` in the gutter hover, or rename it from the
tree. The edit bubble lets you save, cancel, or delete.

### Read a folder

Click the play button beside a folder to follow its tags in order. Use `Alt+]` for the next
tag and `Alt+[` for the previous one. The route can cross files.

![Follow a reading route across source files](images/demo-read-folder.gif)

### Continue after selecting another tag

Click another tag while reading, then press `Alt+]`. Reading continues from the tag
you selected.

![Continue reading from a manually selected tag](images/demo-resume-reading.gif)

### Scratch notes
Write `//me: check this` at the end of a line, or use `/*me: check this */` in languages that
support block notes. A block can span multiple lines. The default marker includes the colon.

Move away to fold the note; return to the line to edit it again. Fold it before saving to keep
the note out of the source file.

![Write, fold and reopen a scratch note](images/demo-scratch-note.gif)

A block in the middle of a line folds into a label at the same spot in the editor. When the
surrounding code still matches, it opens there again. Move the cursor away, let the note fold,
then save. If the note was the only edit and folding restores the original bytes, the source
file has no Git diff. Saving with a note still expanded writes the comment to the file.
Folding can also remove pre-existing separator spaces, and an added final newline may remain.

Enable `codeJumpTags.inlineNote.experimentalCommentAppearance` for comment-style labels. By
default the labels show text without comment markers. For SQLite, set
`codeJumpTags.inlineNote.sqlDialect` to `"sqlite"` to use `--me:` and `/*me: */`.
[Scratch-note language coverage](docs/INLINE_NOTE_LANGUAGE_SCOPE.md)

A scratch note does not get a gutter marker. Hiding its folder hides the label in the editor.
Enable `codeJumpTags.inlineNote.showSummaryGroup` to find it in the sidebar. Jumping to it from
that group temporarily reveals the label. To delete a note, expand it, erase the text after the
marker and move the cursor away. The note goes to the trash.

### When a tag loses its line

Every tag remembers the line's text as an immutable identity. While you edit inside VS Code the
extension watches the change happen and keeps up, so editing a tagged line never marks it suspect.

When the file changes where the extension could not see it (another editor wrote to it, `git pull`
rewrote it, it was edited while VS Code was closed), a tag whose identity no longer matches turns
suspect: a grey `?` in the gutter, and a hover showing original identity against current content.
From there you can adopt the new position, promoting the current line to the tag's new identity, or
move the tag to the cursor line by hand. Suspect tags are also collected into a `⚠ 待处理` group at
the top of the tree so you can clear them in one pass.

Suspect checks run at trigger points rather than on every keystroke. See the
`codeJumpTags.recheckOn.*` settings below.

### Copy links

`Copy as Link` builds a Markdown link backed by a `vscode://patrick1099.code-jump-tags/goto` deep
link. `Copy Folder Links` copies every link inside a folder.

![Copy folder links into a note and jump back to the source](images/demo-copy-links.gif)

[Full 48-second demo (MP4)](https://github.com/patrick1099/code-jump-tags/blob/main/images/demo-0.9.7.mp4).
All clips use the real VS Code interface with Code Jump Tags 0.9.7.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `codeJumpTags.showMarkers` | `true` | Show or hide gutter markers for tagged lines. |
| `codeJumpTags.confirmDelete` | `true` | Ask before deleting tags or folders. The delete dialog can turn this off. |
| `codeJumpTags.exclude` | see below | Globs that take no part in tagging: no scratch-note folding, no suspect re-checks. |
| `codeJumpTags.inlineNote.enabled` | `true` | Enable scratch notes in supported comments. |
| `codeJumpTags.inlineNote.markers` | `["me:"]` | Tokens that follow a supported comment opener. Add `"?"` to also accept `//?`. |
| `codeJumpTags.inlineNote.sqlDialect` | `"off"` | Use `"sqlite"` for SQLite `--me:` and `/*me: */` notes; other SQL dialects remain disabled. |
| `codeJumpTags.inlineNote.experimentalCommentAppearance` | `false` | Show comment-style labels for folded scratch notes. |
| `codeJumpTags.inlineNote.showSummaryGroup` | `false` | Show a read-only `💬 随手` group at the top of the tree collecting every scratch note. |
| `codeJumpTags.recheckOn.open` | `true` | Re-check the file's tags when you open or switch to it. |
| `codeJumpTags.recheckOn.focus` | `true` | Re-check when the window regains focus. |
| `codeJumpTags.recheckOn.externalChange` | `true` | Re-check when a file is changed by something outside this editor. |
| `codeJumpTags.recheckOn.save` | `false` | Re-check on save. |
| `codeJumpTags.recheckOn.idle` | `false` | Re-check after a pause in editing. |

`codeJumpTags.exclude` defaults to `**/.code-jump-tags/**`, `**/.git/**`, `**/.vscode/**`,
`**/node_modules/**`, `**/out/**`, `**/dist/**`, `**/build/**`.

## Storage format

The workspace data file `.code-jump-tags/store.json` holds folders, tags and the trash list.
Keep `.code-jump-tags/` out of version control if you want the notes to stay private.

## Development

```powershell
npm install
npm run build
npm run test:unit   # pure-logic unit tests (vitest)
npm run test:e2e    # end-to-end tests in a real VS Code extension host
npx @vscode/vsce package --no-dependencies -o code-jump-tags.vsix
```

For local testing:

```powershell
code --install-extension .\code-jump-tags.vsix --force
```

Reload the VS Code window after installing a newly packaged VSIX.

## Credits

Code Jump Tags is derived from Microsoft CodeTour and keeps the upstream MIT license. The public
user experience has been refocused from guided tours to lightweight code tags and jump links.
