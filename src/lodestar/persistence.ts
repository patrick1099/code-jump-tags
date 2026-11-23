import { runInAction } from "mobx";
import { commands, ExtensionContext, RelativePattern, Uri, workspace } from "vscode";
import { STORE_DIRECTORY, STORE_FILE } from "../constants";
import { store as runtime } from "../store";
import { treeToAllTours, treeToTours } from "./adapter";
import {
  anyFolderShown,
  createEmptyStore,
  migrateLooseTags,
  newFolderId,
  serialize
} from "./tree";
import { backfillAnchorText, backfillOriginal } from "./relocate";
import { LodestarStore } from "./types";

let cache: LodestarStore = createEmptyStore();
// Compare watcher reads with the last accepted disk snapshot, including external restores.
let lastDiskContents: string | undefined;
let loaded = false;
let pendingWrites = 0;
let storeRevision = 0;
let writeQueue: Promise<void> = Promise.resolve();

// tree.parse intentionally falls back to an empty store for unknown schemas.
// A live reload must instead reject an incomplete/invalid snapshot without
// replacing the user's in-memory notes.
function parseSnapshot(contents: string): LodestarStore {
  const data = JSON.parse(contents);
  if (!data || data.version !== 1 || !Array.isArray(data.tree)) {
    throw new Error("Invalid store snapshot");
  }
  return data as LodestarStore;
}

function acceptSnapshot(next: LodestarStore, contents: string): void {
  lastDiskContents = contents;
  cache = next;
  loaded = true;
  storeRevision++;
  migrateLooseTags(cache, newFolderId);
  backfillAnchorText(cache);
  backfillOriginal(cache);
  rebuildTours();
}

function workspaceRootUri(): Uri {
  return workspace.workspaceFolders![0].uri;
}

function storeFileUri(): Uri {
  return Uri.joinPath(workspaceRootUri(), STORE_DIRECTORY, STORE_FILE);
}

export function getStore(): LodestarStore {
  return cache;
}

export function getWorkspaceId(): string {
  return workspaceRootUri().toString();
}

// Old storage folder, from when the extension was named "Lodestar". Read once
// and migrated into the new location so existing tags aren't lost on rename.
const LEGACY_STORE_DIRECTORY = ".lodestar";

export async function loadStore(): Promise<void> {
  await writeQueue;
  const revision = storeRevision;
  try {
    const bytes = await workspace.fs.readFile(storeFileUri());
    const contents = new TextDecoder().decode(bytes);
    const next = parseSnapshot(contents);
    if (revision === storeRevision && pendingWrites === 0) acceptSnapshot(next, contents);
  } catch {
    // Missing or temporarily truncated files must not clear an existing cache.
    // Legacy migration is only a startup fallback, not a live reload fallback.
    if (loaded || revision !== storeRevision || pendingWrites !== 0) return;
    try {
      const legacy = Uri.joinPath(workspaceRootUri(), LEGACY_STORE_DIRECTORY, STORE_FILE);
      const bytes = await workspace.fs.readFile(legacy);
      const contents = new TextDecoder().decode(bytes);
      const next = parseSnapshot(contents);
      if (revision !== storeRevision || pendingWrites !== 0) return;
      acceptSnapshot(next, contents);
      await saveStore();
    } catch {
      // The initial empty cache is already valid; preserve it on failed reads.
    }
  }
}

export function rebuildTours(): void {
  runInAction(() => {
    const wsId = getWorkspaceId();
    runtime.tours = treeToTours(cache, wsId);
    // All tags across every nesting depth — the decoration/CodeLens source.
    runtime.allTours = treeToAllTours(cache, wsId);
  });
  commands.executeCommand(
    "setContext",
    "codeJumpTags:anyFolderShown",
    anyFolderShown(cache)
  );
}

// Persist the current cache, then refresh the derived runtime tours.
export async function saveStore(): Promise<void> {
  pendingWrites++;
  storeRevision++;
  const write = writeQueue.then(async () => {
    const dir = Uri.joinPath(workspaceRootUri(), STORE_DIRECTORY);
    await workspace.fs.createDirectory(dir);
    // Capture when this serialized write starts, not when it was queued.
    const contents = serialize(cache);
    await workspace.fs.writeFile(storeFileUri(), new TextEncoder().encode(contents));
    lastDiskContents = contents;
    loaded = true;
    rebuildTours();
  });
  writeQueue = write.catch(() => {});
  try {
    await write;
  } finally {
    pendingWrites--;
    // An external change may have arrived while our own writes were pending.
    if (pendingWrites === 0) await reloadFromWatcher();
  }
}

async function reloadFromWatcher(): Promise<void> {
  if (pendingWrites !== 0) return;
  const revision = storeRevision;
  try {
    const bytes = await workspace.fs.readFile(storeFileUri());
    if (pendingWrites !== 0 || revision !== storeRevision) return;
    const contents = new TextDecoder().decode(bytes);
    if (contents === lastDiskContents) return;
    // Validate and apply this exact read. Re-reading via loadStore could observe
    // a different (including truncated) file between these two awaits.
    acceptSnapshot(parseSnapshot(contents), contents);
  } catch {
    // Invalid, deleted or temporarily unavailable files preserve the live cache.
  }
}

// 监听 <工作区根>/.code-jump-tags/store.json 的 create/change,让命令行工具在外部
// 写完标签后不用重启窗口即可刷新。回调先读文件,内容和 saveStore 刚写出去的那份
// 相同就是自触发,直接跳过不重载(否则写一次抖一轮);不同才 loadStore(),它末尾
// 自带 rebuildTours,树和装饰层自动刷新。
export function registerStoreWatcher(context: ExtensionContext): void {
  const pattern = new RelativePattern(
    workspaceRootUri(),
    `${STORE_DIRECTORY}/${STORE_FILE}`
  );
  const watcher = workspace.createFileSystemWatcher(pattern);
  watcher.onDidCreate(reloadFromWatcher);
  watcher.onDidChange(reloadFromWatcher);
  context.subscriptions.push(watcher);
}
