// Gate the acceptance matrix on explicit UI trust of this generated fixture.
// Never disable workspace trust or grant it programmatically.
const vscode = require('vscode');
before(async function () {
  const interactive = process.env.CJT_WAIT_FOR_USER_TRUST === '1';
  this.timeout(interactive ? 0 : 120000);
  if (vscode.workspace.isTrusted) return;
  console.log('WORKSPACE_TRUST_WAIT: approve only the generated test fixture in the editor UI');
  await new Promise((resolve, reject) => {
    const timer = interactive ? undefined : setTimeout(() => { sub.dispose(); reject(new Error('Test fixture trust was not granted; matrix not started')); }, 110000);
    const sub = vscode.workspace.onDidGrantWorkspaceTrust(() => {
      clearTimeout(timer); sub.dispose(); resolve();
    });
  });
  console.log('WORKSPACE_TRUST_GRANTED: starting acceptance matrix');
});
