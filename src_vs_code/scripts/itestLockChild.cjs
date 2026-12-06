// Window A of section 14 of `ssh-agent-itest.cjs` (#270): ANOTHER PROCESS over the same storage folder.
//
//   node itestLockChild.cjs <out folder> <vscode stub> <storage folder>
//
// It builds what a VS Code window builds — a real `VaultKeys`, a real manager, the two links of `sshAgentWiring.ts` —
// locks its vault once, and exits: 0 when the lock was published, 1 when the wiring said that it could not be.
// Started only by `itestLockElsewhere.cjs`; it serves no key and opens no socket.
const Module = require('module');
const path = require('path');

const [OUT, stubPath, storageDir] = process.argv.slice(2);
if (OUT === undefined || stubPath === undefined || storageDir === undefined) {
  console.error('usage: node itestLockChild.cjs <out folder> <vscode stub> <storage folder>');
  process.exit(2);
}

// What the main script's `vscode` stub records into; an error or a warning (the stub files both under the dialogs) means "not published".
for (const name of ['__AGENT_LOG__', '__AGENT_DIALOGS__', '__AGENT_INFOS__', '__AGENT_INFO_BUTTONS__', '__AGENT_LISTS__', '__AGENT_PICK__']) {
  global[name] = [];
}
const original = Module._resolveFilename;
Module._resolveFilename = (request, ...rest) => (request === 'vscode' ? stubPath : original.call(Module, request, ...rest));

const { mapSecretStorage } = require('./itestLockElsewhere.cjs');
const { VaultKeys } = require(path.join(OUT, 'vaultKeys.js'));
const { connectAgentToLock, connectAgentToOtherWindows } = require(path.join(OUT, 'sshAgentWiring.js'));
const { SshAgentManager } = require(path.join(OUT, 'sshAgentManager.js'));

const noVault = { getPrivateKey: () => Promise.resolve(undefined), getAccount: () => undefined, getAccounts: () => [], getNode: () => undefined, updateDetailsFields: () => Promise.resolve() };
const manager = new SshAgentManager(noVault, storageDir, { replace: () => undefined, delete: () => undefined, set description(_v) {} }, () => undefined);
const vaultKeys = new VaultKeys(mapSecretStorage());
const link = connectAgentToLock(vaultKeys, manager, connectAgentToOtherWindows(storageDir, manager));

vaultKeys.lock();

link.dispose();
manager.dispose();
const warned = global.__AGENT_DIALOGS__.map((dialog) => dialog.message);
if (warned.length > 0) {
  console.error(`the lock was not published: ${warned.join(' | ')}`);
}
process.exitCode = warned.length === 0 ? 0 : 1;
