import { describe, it, expect } from "vitest";
import { pickReadingAnchor } from "../../src/lodestar/reading";
import { LodestarStore } from "../../src/lodestar/types";

const tag = (id: string, extra: object = {}) => ({
  type: "tag" as const, id, note: id, file: "a.c", line: 1, createdAt: "x", ...extra
});

const store: LodestarStore = {
  version: 1,
  tree: [
    tag("root"),
    {
      type: "folder", id: "A", title: "A",
      children: [
        tag("a1"),
        { type: "folder", id: "A2", title: "A2", children: [tag("a2"), tag("a3")] },
        tag("note", { inline: true })
      ]
    },
    {
      type: "folder", id: "B", title: "B",
      children: [tag("b1"), tag("b2"), tag("b3")]
    }
  ]
};

const readingA = ["a1", "a2", "a3"];

describe("pickReadingAnchor", () => {
  it("光标和侧边栏都没落在标签上 → 沿用顺读自己的位置", () => {
    expect(pickReadingAnchor(store, "ws", readingA, 0, [], null)).toBeUndefined();
  });

  it("光标落在当前顺读里的另一条标签上 → 从它起算", () => {
    expect(pickReadingAnchor(store, "ws", readingA, 0, ["a3"], null))
      .toEqual({ kind: "here", index: 2 });
  });

  it("光标落在子文件夹的标签上仍算当前顺读", () => {
    expect(pickReadingAnchor(store, "ws", readingA, 2, ["a2"], null))
      .toEqual({ kind: "here", index: 1 });
  });

  it("光标优先于侧边栏跳转", () => {
    expect(pickReadingAnchor(store, "ws", readingA, 0, ["a2"], "a3"))
      .toEqual({ kind: "here", index: 1 });
  });

  it("光标不在标签行上 → 用最近一次侧边栏跳到的标签", () => {
    expect(pickReadingAnchor(store, "ws", readingA, 0, [], "a3"))
      .toEqual({ kind: "here", index: 2 });
  });

  it("同一行多条标签时当前步优先,不被拉走", () => {
    expect(pickReadingAnchor(store, "ws", readingA, 1, ["a3", "a2"], null))
      .toEqual({ kind: "here", index: 1 });
  });

  it("落在别的文件夹的标签上 → 切到那个文件夹的顺读", () => {
    const anchor = pickReadingAnchor(store, "ws", readingA, 0, ["b2"], null);
    expect(anchor?.kind).toBe("switch");
    if (anchor?.kind !== "switch") return;
    expect(anchor.index).toBe(1);
    expect(anchor.tour.id).toBe("ws::B");
    expect(anchor.tour.steps.map(s => s.id)).toEqual(["b1", "b2", "b3"]);
  });

  it("侧边栏跳到别的文件夹的标签 → 同样切换", () => {
    const anchor = pickReadingAnchor(store, "ws", readingA, 0, [], "b3");
    expect(anchor).toMatchObject({ kind: "switch", index: 2 });
  });

  it("切换时取标签的直接父文件夹,含它的子文件夹", () => {
    const anchor = pickReadingAnchor(store, "ws", ["b1", "b2", "b3"], 0, ["a2"], null);
    expect(anchor).toMatchObject({ kind: "switch", index: 0 });
    if (anchor?.kind !== "switch") return;
    expect(anchor.tour.id).toBe("ws::A2");
  });

  it("随手私记、顶层散落标签、不存在的 id 都不算锚点", () => {
    expect(pickReadingAnchor(store, "ws", readingA, 0, ["note"], null)).toBeUndefined();
    expect(pickReadingAnchor(store, "ws", readingA, 0, ["root"], null)).toBeUndefined();
    expect(pickReadingAnchor(store, "ws", readingA, 0, ["gone"], "gone")).toBeUndefined();
  });

  it("光标上的标签无效时退回侧边栏跳转", () => {
    expect(pickReadingAnchor(store, "ws", readingA, 0, ["note"], "a2"))
      .toEqual({ kind: "here", index: 1 });
  });
});
