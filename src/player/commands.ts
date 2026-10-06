// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.

import { when } from "mobx";
import * as vscode from "vscode";
import { EXTENSION_NAME } from "../constants";
import { focusPlayer } from "../player";
import { saveTour } from "../recorder/commands";
import { CodeTour, store } from "../store";
import {
  endCurrentCodeTour,
  exportTour,
  moveCurrentCodeTourTo,
  selectTour,
  startCodeTour
} from "../store/actions";
import { progress } from "../store/storage";
import { readUriContents } from "../utils";
import { getStore, getWorkspaceId } from "../lodestar/persistence";
import { pickReadingAnchor } from "../lodestar/reading";
import { getTourSteps } from "./decorator";
import { CodeTourNode } from "./tree/nodes";

let terminal: vscode.Terminal | null;

// 光标所在行上的正式标签(行号走 getTourSteps,和编辑器里画出来的位置一致)。
async function cursorTagIds(): Promise<string[]> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return [];
  const line = editor.selection.active.line;
  const tuples = await getTourSteps(editor.document);
  return tuples
    .filter(([, step, , stepLine]) => stepLine === line && step.id && !step.inline)
    .map(([, step]) => step.id!);
}

// 顺读的上一步 / 下一步。越界时不动,只提示;但起点若是光标 / 侧边栏选中的标签,
// 先把顺读停到它上面,免得按了没反应、还停在旧位置。
async function moveReading(direction: 1 | -1, fromBubble: boolean) {
  const active = store.activeTour;
  if (!active) return;

  const jumped = store.jumpedTagId;
  store.jumpedTagId = null;
  const anchor = fromBubble
    ? undefined
    : pickReadingAnchor(
        getStore(),
        getWorkspaceId(),
        active.tour.steps.map(step => step.id),
        active.step,
        await cursorTagIds(),
        jumped
      );

  const steps = anchor?.kind === "switch" ? anchor.tour.steps : active.tour.steps;
  const from = anchor ? anchor.index : active.step;
  const to = from + direction;
  const inRange = to >= 0 && to < steps.length;
  if (!inRange) {
    vscode.window.setStatusBarMessage(
      direction < 0 ? "Code Jump Tags: 已是第一步" : "Code Jump Tags: 已是最后一步",
      2000
    );
  }

  if (anchor?.kind === "switch") {
    const workspaceRoot = active.workspaceRoot;
    await endCurrentCodeTour();
    startCodeTour(anchor.tour, inRange ? to : from, workspaceRoot, false, false);
    return;
  }
  if (inRange) {
    await moveCurrentCodeTourTo(to);
  } else if (from !== active.step) {
    await moveCurrentCodeTourTo(from);
  }
}
export function registerPlayerCommands() {
  // This is a "private" command that's used exclusively
  // by the hover description for tour markers.
  vscode.commands.registerCommand(
    `${EXTENSION_NAME}._startTourById`,
    async (id: string, stepNumber: number) => {
      const tour = store.tours.find(tour => tour.id === id);
      if (tour) {
        startCodeTour(tour, stepNumber);
      }
    }
  );

  // Purpose: Command link
  vscode.commands.registerCommand(
    `${EXTENSION_NAME}.startTourByTitle`,
    async (title: string, stepNumber?: number) => {
      const tours = store.activeTour?.tours || store.tours;
      const tour = tours.find(tour => tour.title === title);
      if (tour) {
        startCodeTour(
          tour,
          stepNumber && --stepNumber,
          store.activeTour?.workspaceRoot,
          undefined,
          undefined,
          store.activeTour?.tours
        );
      }
    }
  );

  vscode.commands.registerCommand(
    `${EXTENSION_NAME}.finishTour`,
    async (title?: string) => {
      await progress.update();

      if (title) {
        vscode.commands.executeCommand(
          `${EXTENSION_NAME}.startTourByTitle`,
          title
        );
      } else {
        vscode.commands.executeCommand(`${EXTENSION_NAME}.endTour`);
      }
    }
  );

  // Purpose: Command link
  vscode.commands.registerCommand(
    `${EXTENSION_NAME}.navigateToStep`,
    async (stepNumber: number) => {
      startCodeTour(
        store.activeTour!.tour,
        --stepNumber,
        store.activeTour?.workspaceRoot,
        undefined,
        undefined,
        store.activeTour?.tours
      );
    }
  );

  // Purpose: Command link and the ">>" syntax
  vscode.commands.registerCommand(
    `${EXTENSION_NAME}.sendTextToTerminal`,
    async (text: string) => {
      if (!terminal) {
        terminal = vscode.window.createTerminal("CodeTour");
        vscode.window.onDidCloseTerminal(term => {
          if (term.name === "CodeTour") {
            terminal = null;
          }
        });

        when(
          () => store.activeTour === null,
          () => terminal?.dispose()
        );
      }

      terminal.show();
      terminal.sendText(text, true);
    }
  );

  vscode.commands.registerCommand(
    `${EXTENSION_NAME}.insertCodeSnippet`,
    async (codeBlock: string) => {
      const codeSnippet = decodeURIComponent(codeBlock);

      const step = store.activeTour!.tour.steps[store.activeTour!.step];
      if (step.selection) {
        await vscode.window.activeTextEditor?.edit(e => {
          const selection = new vscode.Selection(
            step.selection!.start.line - 1,
            step.selection!.start.character - 1,
            step.selection!.end.line - 1,
            step.selection!.end.character - 1
          );
          e.replace(selection, codeSnippet);
        });
      } else {
        const position = new vscode.Position(step.line! - 1, 0);
        await vscode.window.activeTextEditor?.edit(e =>
          e.insert(position, codeSnippet)
        );
      }

      const lineAdjustment = codeSnippet.split("\n").length - 1;
      if (lineAdjustment > 0) {
        store.activeTour!.tour.steps[
          store.activeTour!.step
        ].line! += lineAdjustment;

        saveTour(store.activeTour!.tour);
      }

      await vscode.commands.executeCommand("editor.action.formatDocument");
    }
  );

  vscode.commands.registerCommand(
    `${EXTENSION_NAME}.startTour`,
    async (
      tour?: CodeTour | CodeTourNode,
      stepNumber?: number,
      workspaceRoot?: vscode.Uri,
      tours?: CodeTour[]
    ) => {
      if (tour) {
        const targetTour = tour instanceof CodeTourNode ? tour.tour : tour;
        return startCodeTour(
          targetTour,
          stepNumber,
          workspaceRoot,
          undefined,
          undefined,
          tours
        );
      }

      selectTour(store.tours, workspaceRoot);
    }
  );

  vscode.commands.registerCommand(
    `${EXTENSION_NAME}.viewNotebook`,
    async (node: CodeTourNode) => {
      const tourUri = vscode.Uri.parse(node.tour.id);
      vscode.window.showTextDocument(tourUri);
    }
  );

  vscode.commands.registerCommand(
    `${EXTENSION_NAME}.endTour`,
    endCurrentCodeTour
  );

  // 气泡标题栏的按钮会把 CommentThread 传进来:那是「从这个气泡往下走」,不看光标。
  // 快捷键 / 命令面板不带参数,从光标或侧边栏选中的标签起算。
  vscode.commands.registerCommand(
    `${EXTENSION_NAME}.previousTourStep`,
    (thread?: unknown) => moveReading(-1, !!thread)
  );

  vscode.commands.registerCommand(
    `${EXTENSION_NAME}.nextTourStep`,
    (thread?: unknown) => moveReading(1, !!thread)
  );

  vscode.commands.registerCommand(`${EXTENSION_NAME}.resumeTour`, focusPlayer);

  vscode.commands.registerCommand(
    `${EXTENSION_NAME}.openTourFile`,
    async () => {
      const uri = await vscode.window.showOpenDialog({
        filters: {
          Tours: ["tour"]
        },
        canSelectFolders: false,
        canSelectMany: false,
        openLabel: "Open Tour"
      });

      if (!uri) {
        return;
      }

      try {
        const contents = await readUriContents(uri[0]);

        const tour = JSON.parse(contents);
        tour.id = decodeURIComponent(uri[0].toString());

        startCodeTour(tour);
      } catch {
        vscode.window.showErrorMessage(
          "This file doesn't appear to be a valid tour. Please inspect its contents and try again."
        );
      }
    }
  );

  vscode.commands.registerCommand(`${EXTENSION_NAME}.openTourUrl`, async () => {
    const url = await vscode.window.showInputBox({
      prompt: "Specify the URL of the tour file to open",
      value: await vscode.env.clipboard.readText()
    });

    if (!url) {
      return;
    }

    try {
      const axios = await import("axios");
      const response = await axios.default.get<CodeTour>(url);
      const tour = response.data;
      tour.id = url;
      startCodeTour(tour);
    } catch {
      vscode.window.showErrorMessage(
        "This file doesn't appear to be a valid tour. Please inspect its contents and try again."
      );
    }
  });

  vscode.commands.registerCommand(
    `${EXTENSION_NAME}.exportTour`,
    async (node: CodeTourNode) => {
      const uri = await vscode.window.showSaveDialog({
        filters: {
          Tours: ["tour"]
        },
        saveLabel: "Export Tour"
      });

      if (!uri) {
        return;
      }

      const contents = await exportTour(node.tour);
      const bytes = new TextEncoder().encode(contents);
      vscode.workspace.fs.writeFile(uri, bytes);
    }
  );

  vscode.commands.registerCommand(`${EXTENSION_NAME}.resetProgress`, () =>
    progress.reset()
  );
}
