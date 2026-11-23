// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.

import { observable } from "mobx";
import { CommentThread, Uri } from "vscode";
import type { InlineGap } from "../lodestar/types";

export interface CodeTourStepPosition {
  line: number;
  character: number;
}

export interface CodeTourStep {
  title?: string;
  id?: string; // Code Jump Tags: stable tag id, used to map a step back to its TreeNode
  description: string;
  icon?: string;

  // If any of the following are set, then only
  // one of them can be, since these properties
  // indicate the "type" of step.
  file?: string;
  directory?: string;
  contents?: string;
  uri?: string;
  view?: string;

  // A line number and selection is only relevant for file-based
  // steps. And even then, they're optional. If a file-based step
  // doesn't have a line number, then the description is attached
  // to the last line in the file, assuming it's describing the file itself
  line?: number;
  selection?: { start: CodeTourStepPosition; end: CodeTourStepPosition };

  commands?: string[];

  pattern?: string;
  text?: string; // Code Jump Tags: raw line text anchor for fuzzy recovery
  original?: string; // Code Jump Tags: immutable identity anchor (machine read-only judge)
  markerTitle?: string;
  notePosition?: "above" | "end"; // Code Jump Tags: per-tag note placement
  createdAt?: string; // Code Jump Tags: tag 创建时间,同行多签按此稳定排序
  inline?: boolean;
  inlineGap?: InlineGap;
}

export interface CodeTour {
  id: string;
  title: string;
  description?: string;
  steps: CodeTourStep[];
  ref?: string;
  isPrimary?: boolean;
  nextTour?: string;
  stepMarker?: string;
  when?: string;
  hidden?: boolean; // Code Jump Tags: 文件夹的隐藏标志(不继承,上级隐藏不影响子文件夹)
  mixedMarkers?: boolean; // Code Jump Tags: 子树里有文件夹的隐藏状态和本文件夹不同
}

export interface ActiveTour {
  tour: CodeTour;
  step: number;

  // When recording, a tour can be active, without
  // having created an actual comment yet.
  thread: CommentThread | null | undefined;

  // In order to resolve relative file
  // paths, we need to know the workspace root
  workspaceRoot?: Uri;

  // In order to resolve inter-tour
  // links, the active tour might need
  // the context of its sibling tours, if
  // they're coming from somewhere other
  // then the active workspace (e.g. a
  // GistPad-managed repo).
  tours?: CodeTour[];
}

type CodeTourProgress = [string, number[]];
export type CodeTourStepTuple = [CodeTour, CodeTourStep, number, number?];

export interface Store {
  tours: CodeTour[];
  // Code Jump Tags: every folder's tags flattened across ALL nesting depths.
  // `tours` only holds the top-level folders (it feeds the tree roots + tour
  // pickers, which must not treat a sub-folder as a top-level playable tour),
  // so decorations/CodeLens read `allTours` instead to also mark tags that live
  // inside nested sub-folders. Recomputed alongside `tours` in rebuildTours.
  allTours: CodeTour[];
  activeTour: ActiveTour | null;
  activeEditorSteps?: CodeTourStepTuple[];
  hasTours: boolean;
  isRecording: boolean;
  isEditing: boolean;
  showMarkers: boolean;
  // Code Jump Tags: 最近一次从侧边栏跳到的标签位置。隐藏文件夹里的标签只有落在这里
  // (或是顺读的当前步)时才临时画出来。
  revealedTag: { file: string; line: number } | null;
  // Code Jump Tags: 最近一次从侧边栏(或链接)跳到的标签 id。顺读按下一步 / 上一步时,
  // 光标不在任何标签行上就从它起算;顺读每走一步都会清掉。
  jumpedTagId: string | null;
  progress: CodeTourProgress[];
}

export const store: Store = observable({
  tours: [],
  allTours: [],
  activeTour: null,
  isRecording: false,
  isEditing: false,
  get hasTours() {
    return this.tours.length > 0;
  },
  showMarkers: false,
  revealedTag: null,
  jumpedTagId: null,
  progress: []
});
