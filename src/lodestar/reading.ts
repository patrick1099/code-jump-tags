import type { CodeTour } from "../store";
import { folderToDeepTour } from "./adapter";
import { findNode } from "./tree";
import { LodestarStore } from "./types";

export type ReadingAnchor =
  | { kind: "here"; index: number }
  | { kind: "switch"; tour: CodeTour; index: number };

// 顺读按「下一步 / 上一步」的那一刻决定从哪条标签起算:
//   1. 光标所在行上的正式标签;
//   2. 最近一次从侧边栏(或链接)跳到的标签;
//   3. 都没有 → undefined,沿用顺读自己记的当前步。
// 只在按键那一刻看光标,不在光标移动时同步 —— 否则方向键扫过别的标签行就会把顺读
// 位置悄悄改掉。命中的标签在当前顺读里 → here;不在 → switch 到它所在文件夹的顺读
// (含子文件夹,和「顺读此文件夹」同一口径)。
export function pickReadingAnchor(
  store: LodestarStore,
  workspaceId: string,
  tourStepIds: (string | undefined)[],
  currentStep: number,
  cursorTagIds: string[],
  jumpedTagId?: string | null
): ReadingAnchor | undefined {
  return (
    anchorFor(store, workspaceId, tourStepIds, currentStep, cursorTagIds) ??
    (jumpedTagId
      ? anchorFor(store, workspaceId, tourStepIds, currentStep, [jumpedTagId])
      : undefined)
  );
}

function anchorFor(
  store: LodestarStore,
  workspaceId: string,
  tourStepIds: (string | undefined)[],
  currentStep: number,
  tagIds: string[]
): ReadingAnchor | undefined {
  if (tagIds.length === 0) return undefined;

  // 同一行上挂了多条标签时,当前步优先:不然光标停在当前步那一行,每按一次都会被
  // 拉回同一行的另一条标签。
  if (tagIds.includes(tourStepIds[currentStep] as string)) {
    return { kind: "here", index: currentStep };
  }
  for (const id of tagIds) {
    const index = tourStepIds.indexOf(id);
    if (index >= 0) return { kind: "here", index };
  }

  for (const id of tagIds) {
    const found = findNode(store, id);
    if (!found || found.node.type !== "tag" || found.node.inline) continue;
    if (!found.parent) continue;
    const tour = folderToDeepTour(found.parent, workspaceId);
    const index = tour.steps.findIndex(step => step.id === id);
    if (index >= 0) return { kind: "switch", tour, index };
  }
  return undefined;
}
