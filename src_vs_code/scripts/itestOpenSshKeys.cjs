// Section 12 of `ssh-agent-itest.cjs` (#440, `PLAN_agent_reads_openssh_keys.md` §6.6), in a file of its own so that script
// stays under the 800-line limit.
//
// A private key exactly as the real `ssh-keygen` writes it — the OpenSSH format, its default — is stored as the entry's
// key, loaded by the REAL manager, listed by the real `ssh-add -l` under the entry's name, and used by the real
// `ssh-keygen -Y sign`; the signature is verified by `ssh-keygen -Y verify` against the `.pub` file `ssh-keygen` itself
// wrote, never against a line the product derived. Three key types. Then a key written under a passphrase: refused with
// the steps on a copy, and not listed beside a key that is served. No `sshd` is needed, so this runs wherever `ssh-keygen` does.
//
// Every key is generated here, in the section's owned folder. No key material is committed.
const fs = require('fs');
const path = require('path');
const { execFile } = require('node:child_process');

const KEYS = [
  { name: 'ed25519', args: ['-t', 'ed25519'] },
  { name: 'rsa3072', args: ['-t', 'rsa', '-b', '3072'] },
  { name: 'ecdsa256', args: ['-t', 'ecdsa', '-b', '256'] },
];
/** The comment `ssh-keygen` writes into the key file. The agent must show the entry's name, never this. */
const COMMENT = 'someone@a-machine';
const ENTRY_NAME = 'itest openssh key';
const SIGNER = 'itest@example.com';
const PASSPHRASE = 'a passphrase of the itest';

/** A key file `ssh-keygen` just wrote: its path, its text, and the fingerprint `ssh-keygen -lf` prints for its `.pub`. */
async function generated(rig, name, args, passphrase) {
  const file = path.join(rig.dir, `osk-${name}`);
  const made = await rig.run(rig.sshKeygen, ['-q', ...args, '-N', passphrase, '-C', COMMENT, '-f', file]);
  const printed = await rig.run(rig.sshKeygen, ['-l', '-f', `${file}.pub`]);
  const fingerprint = /(SHA256:[A-Za-z0-9+/]+)/.exec(printed.stdout)?.[1];
  const text = made.code === 0 ? fs.readFileSync(file, 'utf8') : '';
  rig.check(`ssh-keygen wrote a ${name} key in the OpenSSH format`,
    text.startsWith('-----BEGIN OPENSSH PRIVATE KEY-----') && fingerprint !== undefined,
    `exit ${made.code}: ${made.stderr.trim()} ${printed.stderr.trim()}`);
  return { file, text, fingerprint };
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

/** `ssh-keygen -Y verify` reads the signed bytes from stdin. */
function verify(rig, signersPath, signaturePath, messagePath) {
  return new Promise((resolve) => {
    const child = execFile(rig.sshKeygen, ['-Y', 'verify', '-f', signersPath, '-I', SIGNER, '-n', 'git', '-s', signaturePath],
      { timeout: 15_000 }, (error, _stdout, stderr) => resolve({ code: error ? (error.code ?? 1) : 0, stderr: String(stderr) }));
    child.stdin.end(fs.readFileSync(messagePath));
  });
}

async function signsAndVerifies(rig, key, name, socket) {
  const { ALLOW_ONCE } = require(path.join(rig.OUT, 'agentConsent.js'));
  global.__AGENT_DIALOGS__.length = 0;
  global.__AGENT_ANSWER__ = [ALLOW_ONCE];
  const messagePath = path.join(rig.dir, `osk-${name}.txt`);
  fs.writeFileSync(messagePath, `signed with a key in the OpenSSH format: ${name}\n`);
  const signed = await rig.run(rig.sshKeygen, ['-Y', 'sign', '-f', `${key.file}.pub`, '-n', 'git', messagePath], {
    env: { ...process.env, SSH_AUTH_SOCK: socket },
  });
  const signaturePath = `${messagePath}.sig`;
  rig.check(`${name}: ssh-keygen -Y sign produced a signature through the agent`, signed.code === 0 && fs.existsSync(signaturePath), `exit ${signed.code}: ${signed.stderr.trim()}`);
  rig.check(`${name}: after one answered prompt`, global.__AGENT_DIALOGS__.length === 1, `${global.__AGENT_DIALOGS__.length} dialogs`);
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
  const key = await generated(rig, spec.name, spec.args, '');
  const { manager, published } = managerOver(rig, rig.storageFor(key.text), `o${index}`);
  try {
    const loaded = await manager.load('a1', entry(`e-osk-${spec.name}`));
    rig.check(`${spec.name}: the real manager loads the key as ssh-keygen wrote it`, loaded.ok === true, loaded.reason);
    if (loaded.ok !== true) {
      return;
    }
    rig.check(`${spec.name}: with the fingerprint ssh-keygen -lf prints`, loaded.fingerprint === key.fingerprint, `${loaded.fingerprint} / ${key.fingerprint}`);
    const listed = await rig.run(rig.sshAdd, ['-l'], { env: { ...process.env, SSH_AUTH_SOCK: published.SSH_AUTH_SOCK } });
    rig.check(`${spec.name}: ssh-add -l lists that fingerprint`, listed.stdout.includes(key.fingerprint), `exit ${listed.code}: ${listed.stdout.trim() || listed.stderr.trim()}`);
    rig.check(`${spec.name}: under the entry's name, not the comment in the key file`,
      listed.stdout.includes(ENTRY_NAME) && !listed.stdout.includes(COMMENT) && !listed.stdout.includes('a-machine'), listed.stdout.trim());
    await signsAndVerifies(rig, key, spec.name, published.SSH_AUTH_SOCK);
  } finally {
    manager.dispose();
  }
}

/** A key under its own passphrase beside a key that is served: the one is refused with what to do, the other stays the only key listed. */
async function passphraseRefused(rig) {
  const open = await generated(rig, 'beside', ['-t', 'ed25519'], '');
  const sealed = await generated(rig, 'sealed', ['-t', 'ed25519'], PASSPHRASE);
  const texts = { 'e-osk-beside': open.text, 'e-osk-sealed': sealed.text };
  const storage = { ...rig.storageFor(open.text), getPrivateKey: (_accountId, id) => Promise.resolve(texts[id]) };
  const { manager, published } = managerOver(rig, storage, 'os');
  try {
    const served = await manager.load('a1', entry('e-osk-beside'));
    const refused = await manager.load('a1', entry('e-osk-sealed'));
    rig.check('a key under its own passphrase is not loaded', served.ok === true && refused.ok === false, `${served.ok} / ${refused.ok}`);
    const reason = refused.ok === false ? refused.reason : '';
    rig.check('the reason is the passphrase sentence, with the steps on a copy and no conversion',
      /protected by its own passphrase/.test(reason) && reason.includes('ssh-keygen -p -N "" -f <the copy>') && !/PKCS8/.test(reason), reason);
    const listed = await rig.run(rig.sshAdd, ['-l'], { env: { ...process.env, SSH_AUTH_SOCK: published.SSH_AUTH_SOCK } });
    rig.check('ssh-add -l lists the served key and not the one under a passphrase',
      listed.stdout.includes(open.fingerprint) && !listed.stdout.includes(sealed.fingerprint), `exit ${listed.code}: ${listed.stdout.trim() || listed.stderr.trim()}`);
  } finally {
    manager.dispose();
  }
}

/**
 * @param {object} rig `check`, `run`, `sshKeygen`, `sshAdd` and `OUT` of the main script, the section's own `dir`, and
 *   `storageFor` (the main script's `itestStorage`: key text in, the storage the manager reads out).
 */
async function openSshKeysServed(rig) {
  for (const [index, spec] of KEYS.entries()) {
    await servedAndSigns(rig, spec, index);
  }
  await passphraseRefused(rig);
}

module.exports = { openSshKeysServed };
