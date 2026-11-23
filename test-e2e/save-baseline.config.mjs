import { defineConfig } from '@vscode/test-cli';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const tests = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(tests);
const extension = process.env.CJT_BASELINE_EXTENSION;
const executable = process.env.VSCODE_EXECUTABLE_PATH;
if (!extension || !executable) throw new Error('Set CJT_BASELINE_EXTENSION and VSCODE_EXECUTABLE_PATH');
const run = path.join(root, '.vscode-test', 'save-baseline');
fs.mkdirSync(path.join(run, 'fixture'), {recursive:true});
export default defineConfig({
  label:'save-baseline', useInstallation:{fromPath:executable},
  extensionDevelopmentPath:extension,
  files:[path.join(tests, 'save-notifications.test.js')],
  workspaceFolder:path.join(run, 'fixture'),
  launchArgs:['--disable-extensions', '--user-data-dir='+path.join(run,'profile'), '--extensions-dir='+path.join(run,'extensions')],
  mocha:{ui:'bdd',timeout:120000,grep:'repeated identical'}
});
