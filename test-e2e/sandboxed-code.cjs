const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const executable = process.env.CJT_VSCODE_BINARY;
if (!executable || !path.isAbsolute(executable) || !fs.existsSync(executable)) {
  console.error('Set CJT_VSCODE_BINARY to an absolute official VS Code executable');
  process.exit(2);
}
const args = process.argv.slice(2).filter(arg => {
  if (/^--(?:no-sandbox|disable-gpu-sandbox|disable-workspace-trust)(?:=|$)/.test(arg)) {
    console.error('Omitted unsafe runner default: '+arg);
    return false;
  }
  return true;
});
const child = spawn(executable, args, {stdio:'inherit', windowsHide:false});
child.on('error', error => {console.error(error.message);process.exitCode=1;});
child.on('exit', (code, signal) => {process.exitCode=code ?? 1;if(signal)console.error('VS Code exited with signal '+signal);});
process.on('SIGINT', () => child.kill('SIGINT'));
