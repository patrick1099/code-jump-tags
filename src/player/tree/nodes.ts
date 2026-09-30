// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.

import {
  ThemeColor,
  ThemeIcon,
  TreeItem,
  TreeItemCollapsibleState,
  Uri
} from "vscode";
import { CONTENT_URI, EXTENSION_NAME, FS_SCHEME } from "../../constants";
import { CodeTour, CodeTourStep, store } from "../../store";
import { progress } from "../../store/storage";
import { getFileUri, getStepLabel, getWorkspaceUri } from "../../utils";
import { getSuspect } from "../../lodestar/suspect";

function isRecording(tour: CodeTour) {
  return (
    store.isRecording &&
    store.activeTour &&
    store.activeTour.tour.id === tour.id
  );
}

const completeIcon = new ThemeIcon(
  "check",
  // @ts-ignore
  new ThemeColor("terminal.ansiGreen")
);

export class CodeTourNode extends TreeItem {
  constructor(public tour: CodeTour, extensionPath: string) {
    super(
      tour.title!,
      isRecording(tour)
        ? TreeItemCollapsibleState.Expanded
        : TreeItemCollapsibleState.Collapsed
    );

    this.tooltip = tour.description;
    this.description = `${tour.steps.length} steps`;

    const contextValues = ["codeJumpTags.folder"];

    if (tour.isPrimary) {
      contextValues.push("primary");
      this.description += " (Primary)";
    }

    if (isRecording(tour)) {
      contextValues.push("recording");
    }

    const isActive = store.activeTour && tour.id === store.activeTour?.tour.id;
    if (isActive) {
      contextValues.push("active");
    }

    // 合成分组(待处理 / 随手)不是真文件夹,不给眼睛。
    const folderId = tour.id.split("::").pop();
    if (folderId !== "__suspect__" && folderId !== "__inline__") {
      contextValues.push(tour.hidden ? "markersHidden" : "markersShown");
    }
    if (tour.mixedMarkers) {
      this.description += tour.hidden ? " · 部分显示" : " · 部分隐藏";
    } else if (tour.hidden) {
      this.description += " · 已隐藏";
    }

    this.contextValue = contextValues.join(".");

    this.iconPath = isRecording(tour)
      ? new ThemeIcon("record")
      : isActive
      ? new ThemeIcon("play-circle")
      : tour.hidden
      ? new ThemeIcon(
          "location",
          // @ts-ignore
          new ThemeColor("disabledForeground")
        )
      : progress.isComplete(tour)
      ? completeIcon
      : new ThemeIcon("location");
  }
}

// 空文件夹展开后的占位行(「No steps recorded」/「Add tour step...」)。裸 TreeItem
// 在拖放里无法反查所属文件夹,往它上面松手会让标签落到根层而看不见,所以让它自己
// 带着那条文件夹 tour —— 落在占位行上就等同于落在文件夹上。
export class FolderPlaceholderNode extends TreeItem {
  constructor(label: string, public tour: CodeTour) {
    super(label);
  }
}

export class CodeTourStepNode extends TreeItem {
  public step?: CodeTourStep;

  constructor(public tour: CodeTour, public stepNumber: number) {
    super(getStepLabel(tour, stepNumber, false));

    const step = tour.steps[stepNumber];
    this.step = step;

    let workspaceRoot;
    if (store.activeTour && store.activeTour.tour.id === tour.id) {
      workspaceRoot = store.activeTour.workspaceRoot;
    }

    this.command = {
      command: `${EXTENSION_NAME}.goto`,
      title: "Go to Tag",
      arguments: [step.file, step.line, step.pattern]
    };

    let resourceUri;
    if (step.uri) {
      resourceUri = Uri.parse(step.uri);
    } else if (step.contents) {
      resourceUri = Uri.parse(`${FS_SCHEME}://current/${step.file}`);
    } else if (step.file || step.directory) {
      const resourceRoot = workspaceRoot
        ? workspaceRoot
        : getWorkspaceUri(tour);

      resourceUri = getFileUri(step.directory || step.file!, resourceRoot);
    } else {
      resourceUri = CONTENT_URI;
    }

    this.resourceUri = resourceUri;

    // Code Jump Tags: show the code location on hover instead of in the label
    if (step.file) {
      this.tooltip = `${decodeURIComponent(step.file)}${
        step.line ? ":" + step.line : ""
      }`;
    } else if (step.uri) {
      this.tooltip = step.uri;
    }

    // Code Jump Tags: expose tag fields for the copy-link command argument.
    // `id` lets the rename command locate the tag in the store.
    (this as any).tagLink = {
      id: step.id,
      note: step.description,
      file: step.file,
      line: step.line,
      pattern: step.pattern
    };

    const isActive =
      store.activeTour &&
      tour.id === store.activeTour?.tour.id &&
      store.activeTour.step === stepNumber;

    if (isActive) {
      this.iconPath = new ThemeIcon("play-circle");
    } else if (progress.isComplete(tour, stepNumber)) {
      // @ts-ignore
      this.iconPath = completeIcon;
    } else if (step.icon) {
      if (step.icon.startsWith('.')) {
        const resourceRoot = workspaceRoot
          ? workspaceRoot
          : getWorkspaceUri(tour);
          
          this.iconPath = getFileUri(step.icon, resourceRoot);
      } else {
        try {
          const uri = Uri.parse(step.icon, true);
          
          this.iconPath = uri;
        } catch {
          const data = step.icon.split(',');
          if (data.length > 1) {
            this.iconPath = new ThemeIcon(data[0], new ThemeColor(data[1]));
          } else {
            this.iconPath = new ThemeIcon(data[0]);
          }
        }
      }
    } else if (step.directory) {
      this.iconPath = ThemeIcon.Folder;
    } else {
      this.iconPath = ThemeIcon.File;
    }

    const suspect = step.id ? getSuspect(step.id) : undefined;
    if (suspect) {
      this.description = suspect.status === "current" ? "⚠ 失配·有候选" : "⚠ 失配";
      this.iconPath = new ThemeIcon(
        "question",
        // @ts-ignore
        new ThemeColor("disabledForeground")
      );
    }

    const contextValues = ["codeJumpTags.tag"];
    if (suspect) {
      contextValues.push("suspect");
    }
    if (stepNumber > 0) {
      contextValues.push("hasPrevious");
    }

    if (stepNumber < tour.steps.length - 1) {
      contextValues.push("hasNext");
    }

    this.contextValue = contextValues.join(".");
  }
}
