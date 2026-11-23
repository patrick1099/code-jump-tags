import { defineConfig } from '@vscode/test-cli';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Reproducible real-host runs: no shared fixture/profile across host versions.
const tests = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(tests);
const executable = process.env.VSCODE_EXECUTABLE_PATH;
if (!executable) throw new Error('Set VSCODE_EXECUTABLE_PATH to an official desktop VS Code executable.');
const label = process.env.CJT_HOST_LABEL || 'local';
if (!/^[a-zA-Z0-9_-]{1,40}$/.test(label)) throw new Error('CJT_HOST_LABEL must contain only letters, digits, _ or -.');
const run = path.join(root, '.vscode-test', 'real-hosts', label);
const fixture = path.join(run, 'fixture');
fs.mkdirSync(fixture, { recursive: true });
export default defineConfig({
  label,
  useInstallation: { fromPath: executable },
  extensionDevelopmentPath: root,
  files: fs.readdirSync(tests).filter(f => f.endsWith('.test.js')).map(f => path.join(tests, f)),
  workspaceFolder: fixture,
  launchArgs: ['--disable-extensions', '--user-data-dir=' + path.join(run, 'profile'), '--extensions-dir=' + path.join(run, 'extensions')],
  mocha: { ...(process.env.CJT_TEST_GREP ? {grep:process.env.CJT_TEST_GREP} : {}), ui: 'bdd', timeout: 120000, slow: 5000 }
});
