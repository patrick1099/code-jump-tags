import { beforeAll } from "vitest";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { configureCommentAssets, ensureCommentLanguage, grammarNames } from "../src/lodestar/commentRanges";
configureCommentAssets(async name => readFile(resolve("dist/grammars", name)));
beforeAll(async () => {
  for (const language of Object.keys(grammarNames)) {
    if (!await ensureCommentLanguage(language)) throw Error(`Cannot load ${language} grammar`);
  }
}, 60000);
