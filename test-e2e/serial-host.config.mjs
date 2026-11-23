import { defineConfig } from '@vscode/test-cli';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const tests = path.dirname(fileURLToPath(import.meta.url)), root = path.dirname(tests);
const executable = process.env.VSCODE_EXECUTABLE_PATH;
if (!executable) throw new Error('Set VSCODE_EXECUTABLE_PATH');
const label = process.env.CJT_HOST_LABEL || 'serial-host';
if (!/^[a-zA-Z0-9_-]{1,40}$/.test(label)) throw new Error('Invalid host label');
const run = path.join(root, '.vscode-test', 'real-hosts', label);
const user = path.join(run, 'profile', 'User');
fs.mkdirSync(user, {recursive:true});
const fixtures = path.join(run, 'fixture');
fs.mkdirSync(fixtures, {recursive:true});
const workspaceFolder = fs.mkdtempSync(path.join(fixtures, 'run-'));
fs.writeFileSync(path.join(user, 'settings.json'), JSON.stringify({
  'chat.disableAIFeatures':true, 'update.mode':'none',
  'workbench.startupEditor':'none', 'telemetry.telemetryLevel':'off'
}));
export default defineConfig({
  label, useInstallation:{fromPath:executable}, extensionDevelopmentPath:root,
  files:fs.readdirSync(tests).filter(f=>f.endsWith('.test.js')).map(f=>path.join(tests,f)),
  workspaceFolder,
  launchArgs:['--disable-extensions', '--skip-welcome', '--skip-release-notes',
    '--user-data-dir='+path.join(run,'profile'), '--extensions-dir='+path.join(run,'extensions')],
  mocha:{...(process.env.CJT_TEST_GREP?{grep:process.env.CJT_TEST_GREP}:{}),ui:'bdd',timeout:120000,slow:5000}
});
