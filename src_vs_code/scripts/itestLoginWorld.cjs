// The world of one login-window leg of `ssh-agent-itest.cjs` — a key, a real `VaultKeys`, a real manager with its lock and
// settings links — and the login that opens the window. Section 13 (`itestForwardedWindow.cjs`) runs in it (#271).
// POSIX only, like its callers. A rig that cannot build the world throws: the section's checks would otherwise print nothing.
//
// `loginWorld` is given what the main script owns: the compiled `OUT` folder and its key storage stub.
const fs = require('fs');
const path = require('path');
const { login } = require('./itestSshd.cjs');

const lastDialog = () => global.__AGENT_DIALOGS__[global.__AGENT_DIALOGS__.length - 1] ?? { message: '', buttons: [] };

/**
 * Loads the leg's key and checks the socket path fits a unix socket. Answers the rig the scenario runs with — a new
 * value, `rig` with the agent's `socket` — or throws when the scenario may not run.
 */
async function legServes(rig, world) {
  const loaded = await world.manager.load('a1', { id: `e-window-${rig.folder}`, name: `itest ${rig.label} key`, isSshEnabled: false, isSshKey: true });
  if (loaded.ok !== true) {
    throw new Error(`rig: the real manager did not load the ${rig.label} key for the login window: ${loaded.reason}`);
  }
  const socket = world.published.SSH_AUTH_SOCK;
  if (typeof socket !== 'string' || socket.length >= 104) {
    throw new Error(`rig: the ${rig.label} login-window agent socket path does not fit a unix socket: ${String(socket)}`);
  }
  return { ...rig, socket };
}

/** An in-memory `SecretStorage` for the vault of a leg. */
function mapSecretStorage() {
  const stored = new Map();
  return {
    get: (key) => Promise.resolve(stored.get(key)),
    store: (key, value) => {
      stored.set(key, value);
      return Promise.resolve();
    },
    delete: (key) => {
      stored.delete(key);
      return Promise.resolve();
    },
    keys: () => Promise.resolve([...stored.keys()]),
    onDidChange: () => ({ dispose() {} }),
  };
}

function loginWorld({ OUT, itestStorage }) {
  const { parseSshPrivateKey } = require(path.join(OUT, 'sshKeyParse.js'));
  const { ALLOW_LONGER } = require(path.join(OUT, 'agentConsent.js'));

  /**
   * One leg: the key's public half and authorized_keys line written, a world built, the scenario run, the world closed.
   *
   * <p>The caller's `rig` is read and never written: the scenario is handed a NEW value, the rig with the leg's
   * `publicPath`, `authorizedKeys` and `socket`. A scenario therefore uses its own first argument, and a caller that
   * kept its rig cannot find a socket of a closed world on it.</p>
   */
  async function windowLeg(rig, scenario) {
    const parsed = parseSshPrivateKey(rig.pem, `itest ${rig.label} key`);
    if (parsed.ok !== true) {
      throw new Error(`rig: the ${rig.label} login-window key does not parse: ${parsed.reason}`);
    }
    const world = legWorld(rig);
    try {
      const served = await legServes(withKeyFiles(rig, parsed.key.publicLine), world);
      [global.__AGENT_DIALOGS__, global.__AGENT_LISTS__, global.__AGENT_LOG__].forEach((list) => { list.length = 0; });
      await scenario(served, world.vaultKeys);
    } finally {
      world.close();
    }
  }

  /**
   * The rig with the leg's two key files, written: the public half `ssh` is pointed at, and sshd's authorized_keys — the
   * key's own line, or `rig.authorizedLine` when the leg names one (the certificate leg, #279, authorises no plain key: '').
   */
  function withKeyFiles(rig, publicLine) {
    const publicPath = path.join(rig.sshdDir, `${rig.folder}.pub`);
    fs.writeFileSync(publicPath, `${publicLine}\n`);
    const authorizedKeys = path.join(rig.sshdDir, `${rig.folder}.authorized_keys`);
    fs.writeFileSync(authorizedKeys, rig.authorizedLine ?? `${publicLine}\n`);
    return { ...rig, publicPath, authorizedKeys };
  }

  /** A real `VaultKeys`, the lock link and the settings link (auto-lock at its default, 720) and a manager of its own. */
  function legWorld(rig) {
    const { VaultKeys } = require(path.join(OUT, 'vaultKeys.js'));
    const { lockStampIn } = require(path.join(OUT, 'lockSignal.js'));
    const { connectAgentToLock, connectAgentToOtherWindows, connectAgentToSettings } = require(path.join(OUT, 'sshAgentWiring.js'));
    const { SshAgentManager } = require(path.join(OUT, 'sshAgentManager.js'));
    const published = {};
    const storageDir = path.join(rig.dir, rig.folder);
    const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
    const vaultKeys = new VaultKeys(mapSecretStorage(), { stamp: lockStampIn(storageDir, () => undefined), idleMinutes: () => 720, wait, tell: () => undefined });
    vaultKeys.unlockWithNothingToCheck(); // a window starts locked (#464); these legs begin in an open one
    const manager = new SshAgentManager(
      itestStorage(rig.pem),
      storageDir,
      { replace: (name, value) => { published[name] = value; }, delete: () => undefined, set description(_v) {} },
      () => vaultKeys.noteUserActivity(),
    );
    const heard = connectAgentToOtherWindows(storageDir, manager); // #270: a lock in another window ends this one's login windows
    const links = [connectAgentToLock(vaultKeys, manager, heard), connectAgentToSettings(vaultKeys, manager)];
    const close = () => {
      links.forEach((link) => link.dispose());
      manager.dispose();
    };
    return { vaultKeys, manager, published, close };
  }

  /** Login 1 of a leg: answered `ALLOW_LONGER` and "1 hour", it opens the 1-hour login window the leg's scenario relies on. */
  async function firstLoginPicksOneHour(rig) {
    const first = await login(rig, { answers: [ALLOW_LONGER], picks: ['1 hour'] });
    if (first.code !== 0) {
      console.log(`info  ${rig.label}: login 1 did not log in, so no login window is open: ${first.detail}`);
    }
  }

  return { windowLeg, firstLoginPicksOneHour };
}

module.exports = { loginWorld, lastDialog };
