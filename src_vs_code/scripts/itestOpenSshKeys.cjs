// Section 12 of `ssh-agent-itest.cjs` (#440, `PLAN_agent_reads_openssh_keys.md` §6.6), in a file of its own so that script
// stays under the 800-line limit.
//
// A private key exactly as the real `ssh-keygen` writes it — the OpenSSH format, its default — is stored as the entry's
// key, loaded by the REAL manager and used by the real `ssh-keygen -Y sign`; the signature is verified by
// `ssh-keygen -Y verify` against the `.pub` file `ssh-keygen` itself wrote, never against a line the product derived.
// Three key types. No `sshd` is needed, so this runs wherever `ssh-keygen` does.
//
// Every key is generated here, in the section's owned folder. No key material is committed.
const fs = require('fs');
const path = require('path');

const KEYS = [
  { name: 'ed25519', args: ['-t', 'ed25519'] },
  { name: 'rsa3072', args: ['-t', 'rsa', '-b', '3072'] },
  { name: 'ecdsa256', args: ['-t', 'ecdsa', '-b', '256'] },
];
/** The comment `ssh-keygen` writes into the key file. */
const COMMENT = 'someone@a-machine';
const ENTRY_NAME = 'itest openssh key';
const SIGNER = 'itest@example.com';

/** A key file `ssh-keygen` just wrote, in the OpenSSH format: its path and its text. A rig that cannot write one throws. */
async function generated(rig, name, args) {
  const file = path.join(rig.dir, `osk-${name}`);
  const made = await rig.run(rig.sshKeygen, ['-q', ...args, '-N', '', '-C', COMMENT, '-f', file]);
  const text = made.code === 0 ? fs.readFileSync(file, 'utf8') : '';
  if (!text.startsWith('-----BEGIN OPENSSH PRIVATE KEY-----')) {
    throw new Error(`rig: ssh-keygen wrote no ${name} key in the OpenSSH format: exit ${made.code}: ${made.stderr.trim()}`);
  }
  return { file, text };
}

function managerOver(rig, storage, folder) {
  const { SshAgentManager } = require(path.join(rig.OUT, 'sshAgentManager.js'));
  const published = {};
  const manager = new SshAgentManager(
    storage,
    path.join(rig.dir, folder),
    { replace: (name, value) => { published[name] = value; }, delete: () => undefined, set description(_v) {} },
    () => undefined,
  );
  return { manager, published };
}

const entry = (id) => ({ id, name: ENTRY_NAME, isSshEnabled: false, isSshKey: true });

/** `ssh-keygen -Y verify` reads the signed bytes from stdin: the main script's `run` writes them there, with its timeout and its temp environment. */
function verify(rig, signersPath, signaturePath, messagePath) {
  return rig.run(rig.sshKeygen, ['-Y', 'verify', '-f', signersPath, '-I', SIGNER, '-n', 'git', '-s', signaturePath], { input: fs.readFileSync(messagePath) });
}

async function signsAndVerifies(rig, key, name, socket) {
  const { ALLOW_ONCE } = require(path.join(rig.OUT, 'agentConsent.js'));
  global.__AGENT_ANSWER__ = [ALLOW_ONCE];
  const messagePath = path.join(rig.dir, `osk-${name}.txt`);
  fs.writeFileSync(messagePath, `signed with a key in the OpenSSH format: ${name}\n`);
  const signed = await rig.run(rig.sshKeygen, ['-Y', 'sign', '-f', `${key.file}.pub`, '-n', 'git', messagePath], {
    env: { ...process.env, SSH_AUTH_SOCK: socket },
  });
  const signaturePath = `${messagePath}.sig`;
  rig.check(`${name}: ssh-keygen -Y sign produced a signature through the agent`, signed.code === 0 && fs.existsSync(signaturePath), `exit ${signed.code}: ${signed.stderr.trim()}`);
  if (!fs.existsSync(signaturePath)) {
    return;
  }
  // The allowed signer is the public key ssh-keygen wrote beside the private one, not the line the product derived.
  const [type, blob] = fs.readFileSync(`${key.file}.pub`, 'utf8').trim().split(' ');
  const signersPath = path.join(rig.dir, `osk-${name}.signers`);
  fs.writeFileSync(signersPath, `${SIGNER} ${type} ${blob}\n`);
  const verified = await verify(rig, signersPath, signaturePath, messagePath);
  rig.check(`${name}: ssh-keygen -Y verify accepts it against the .pub file ssh-keygen wrote`, verified.code === 0, `exit ${verified.code}: ${verified.stderr.trim()}`);
}

async function servedAndSigns(rig, spec, index) {
  const key = await generated(rig, spec.name, spec.args);
  const { manager, published } = managerOver(rig, rig.storageFor(key.text), `o${index}`);
  try {
    const loaded = await manager.load('a1', entry(`e-osk-${spec.name}`));
    rig.check(`${spec.name}: the real manager loads the key as ssh-keygen wrote it`, loaded.ok === true, loaded.reason);
    if (loaded.ok !== true) {
      return;
    }
    await signsAndVerifies(rig, key, spec.name, published.SSH_AUTH_SOCK);
  } finally {
    manager.dispose();
  }
}

/**
 * @param {object} rig `check`, `run`, `sshKeygen` and `OUT` of the main script, the section's own `dir`, and
 *   `storageFor` (the main script's `itestStorage`: key text in, the storage the manager reads out).
 */
async function openSshKeysServed(rig) {
  for (const [index, spec] of KEYS.entries()) {
    await servedAndSigns(rig, spec, index);
  }
}

module.exports = { openSshKeysServed };
