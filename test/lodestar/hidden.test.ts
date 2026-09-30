import { describe, it, expect } from "vitest";
import { folderToTour, treeToAllTours, treeToTours } from "../../src/lodestar/adapter";
import {
  anyFolderShown,
  setAllFoldersHidden,
  setFolderHidden
} from "../../src/lodestar/tree";
import { LodestarStore } from "../../src/lodestar/types";

function makeStore(): LodestarStore {
  return {
    version: 1,
    tree: [
      {
        type: "folder", id: "root", title: "链路",
        children: [
          { type: "tag", id: "t1", note: "a", file: "a.c", line: 1, createdAt: "x" },
          {
            type: "folder", id: "s1", title: "场景1",
            children: [
              { type: "tag", id: "t2", note: "b", file: "a.c", line: 2, createdAt: "x" },
              { type: "folder", id: "s1a", title: "细节", children: [] }
            ]
          }
        ]
      },
      { type: "folder", id: "other", title: "别的", children: [] }
    ]
  };
}

describe("按文件夹隐藏标记", () => {
  it("setFolderHidden 连同全部子文件夹一起设, 取消时删掉字段", () => {
    const store = makeStore();
    expect(setFolderHidden(store, "root", true)).toBe(true);
    const root = store.tree[0] as any;
    expect(root.hidden).toBe(true);
    expect(root.children[1].hidden).toBe(true);
    expect(root.children[1].children[1].hidden).toBe(true);
    expect((store.tree[1] as any).hidden).toBeUndefined();
    expect(setFolderHidden(store, "root", false)).toBe(true);
    expect("hidden" in root).toBe(false);
    expect("hidden" in root.children[1]).toBe(false);
    expect("hidden" in root.children[1].children[1]).toBe(false);
  });

  it("setFolderHidden 对标签 / 不存在的 id 返回 false", () => {
    const store = makeStore();
    expect(setFolderHidden(store, "t1", true)).toBe(false);
    expect(setFolderHidden(store, "nope", true)).toBe(false);
  });

  it("隐藏只看自己的标志: 上级隐藏着, 子文件夹可以单独打开", () => {
    const store = makeStore();
    setFolderHidden(store, "root", true);
    setFolderHidden(store, "s1", false);
    const byId = new Map(treeToAllTours(store, "ws").map(t => [t.id, t]));
    expect(byId.get("ws::root")!.hidden).toBe(true);
    expect(byId.get("ws::s1")!.hidden).toBeUndefined();
    expect(byId.get("ws::s1a")!.hidden).toBeUndefined();
    expect(byId.get("ws::other")!.hidden).toBeUndefined();
  });

  it("子树状态不一致时标 mixedMarkers, 一致时不标", () => {
    const store = makeStore();
    setFolderHidden(store, "root", true);
    let byId = new Map(treeToAllTours(store, "ws").map(t => [t.id, t]));
    expect(byId.get("ws::root")!.mixedMarkers).toBeUndefined();

    setFolderHidden(store, "s1a", false);
    byId = new Map(treeToAllTours(store, "ws").map(t => [t.id, t]));
    expect(byId.get("ws::root")!.mixedMarkers).toBe(true);
    expect(byId.get("ws::s1")!.mixedMarkers).toBe(true);
    expect(byId.get("ws::s1a")!.mixedMarkers).toBeUndefined();

    setFolderHidden(store, "root", false);
    setFolderHidden(store, "s1a", true);
    const tops = treeToTours(store, "ws");
    expect(tops[0].hidden).toBeUndefined();
    expect(tops[0].mixedMarkers).toBe(true);
  });

  it("setAllFoldersHidden 覆盖所有层级; anyFolderShown 跟着变", () => {
    const store = makeStore();
    expect(anyFolderShown(store)).toBe(true);
    setAllFoldersHidden(store, true);
    expect(treeToAllTours(store, "ws").every(t => t.hidden === true)).toBe(true);
    expect(anyFolderShown(store)).toBe(false);
    setFolderHidden(store, "s1a", false);
    expect(anyFolderShown(store)).toBe(true);
    setAllFoldersHidden(store, false);
    expect(treeToAllTours(store, "ws").some(t => t.hidden)).toBe(false);
  });

  it("没有文件夹时 anyFolderShown 为 false", () => {
    expect(anyFolderShown({ version: 1, tree: [] } as any)).toBe(false);
  });

  it("隐藏文件夹的标签照样进派生 tour(行号跟随要用)", () => {
    const store = makeStore();
    setFolderHidden(store, "root", true);
    const all = treeToAllTours(store, "ws").flatMap(t => t.steps.map(s => s.id));
    expect(all).toEqual(["t1", "t2"]);
  });

  it("folderToTour 只带出文件夹自己的 hidden", () => {
    const store = makeStore();
    const s1 = (store.tree[0] as any).children[1];
    expect(folderToTour(s1, "ws").hidden).toBeUndefined();
    s1.hidden = true;
    expect(folderToTour(s1, "ws").hidden).toBe(true);
  });
});
