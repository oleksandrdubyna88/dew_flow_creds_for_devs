// The world of one login-window leg of `ssh-agent-itest.cjs` — a key, a real `VaultKeys`, a real manager with its lock and
// settings links — and the two logins every such leg starts with. Moved out of the main script (#271) when section 13
// (`itestForwardedWindow.cjs`) needed the same world as section 7: one world, so the two sections cannot drift into two
// ideas of what a login window is, and the main script stays under the 800-line limit. POSIX only, like its callers.
//
// `loginWorld` is given what the main script owns: `check`, the compiled `OUT` folder, and its two storage stubs.
const fs = require('fs');
const path = require('path');
const { login } = require('./itestSshd.cjs');

const dialogCount = () => `${global.__AGENT_DIALOGS__.length} dialogs`;
const lastDialog = () => global.__AGENT_DIALOGS__[global.__AGENT_DIALOGS__.length - 1] ?? { message: '', buttons: [] };

function loginWorld({ check, OUT, itestStorage, mapSecretStorage }) {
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
    check(`the ${rig.label} login-window key parses`, parsed.ok === true, parsed.reason);
    if (parsed.ok !== true) {
      return;
    }
    const world = legWorld(rig);
    try {
      const served = await legServes(withKeyFiles(rig, parsed.key.publicLine), world);
      if (served !== undefined) {
        [global.__AGENT_DIALOGS__, global.__AGENT_LISTS__, global.__AGENT_LOG__].forEach((list) => { list.length = 0; });
        await scenario(served, world.vaultKeys);
      }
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
    const { connectAgentToLock, connectAgentToOtherWindows, connectAgentToSettings } = require(path.join(OUT, 'sshAgentWiring.js'));
    const { SshAgentManager } = require(path.join(OUT, 'sshAgentManager.js'));
    const published = {};
    const vaultKeys = new VaultKeys(mapSecretStorage());
    const manager = new SshAgentManager(
      itestStorage(rig.pem),
      path.join(rig.dir, rig.folder),
      { replace: (name, value) => { published[name] = value; }, delete: () => undefined, set description(_v) {} },
      () => vaultKeys.noteUserActivity(),
    );
    const heard = connectAgentToOtherWindows(path.join(rig.dir, rig.folder), manager); // #270: the lock link publishes to the other windows
    const links = [connectAgentToLock(vaultKeys, manager, heard), connectAgentToSettings(vaultKeys, manager)];
    const close = () => {
      links.forEach((link) => link.dispose());
      manager.dispose();
    };
    return { vaultKeys, manager, published, close };
  }

  /**
   * Loads the leg's key and checks the socket path fits a unix socket. Answers the rig the scenario runs with — a new
   * value, `rig` with the agent's `socket` — or `undefined` when the scenario may not run.
   */
  async function legServes(rig, world) {
    const loaded = await world.manager.load('a1', { id: `e-window-${rig.folder}`, name: `itest ${rig.label} key`, isSshEnabled: false, isSshKey: true });
    check(`the real manager loads and serves the ${rig.label} key for the login window`, loaded.ok === true, loaded.reason);
    const socket = world.published.SSH_AUTH_SOCK;
    const fits = typeof socket === 'string' && socket.length < 104;
    check(`the ${rig.label} login-window agent socket path fits a unix socket`, fits, String(socket));
    return loaded.ok === true && fits ? { ...rig, socket } : undefined;
  }

  /** Login 1 of a leg: the prompt offers four buttons, the list offers four lengths, `1 hour` is picked and the login succeeds. */
  async function firstLoginPicksOneHour(rig) {
    const first = await login(rig, { answers: [ALLOW_LONGER], picks: ['1 hour'] });
    check(`${rig.label}: login 1, answered "${ALLOW_LONGER}" and "1 hour", logs in`, first.code === 0, first.detail);
    check(`${rig.label}: login 1 raised one dialog`, global.__AGENT_DIALOGS__.length === 1, dialogCount());
    check(`${rig.label}: and it offered four buttons`, lastDialog().buttons.length === 4 && lastDialog().buttons.includes(ALLOW_LONGER), JSON.stringify(lastDialog().buttons));
    const lengths = global.__AGENT_LISTS__.map((list) => list.items.map((item) => item.label).join(', '));
    check(`${rig.label}: and one list of 1, 4, 8 and 12 hours`, lengths.length === 1 && lengths[0] === '1 hour, 4 hours, 8 hours, 12 hours', JSON.stringify(lengths));
  }

  /** Login 2 of a leg: no answers on offer — a dialog would be refused — so the window covered it or the login fails. */
  async function secondLoginRidesTheWindow(rig) {
    const second = await login(rig, {});
    check(`${rig.label}: login 2 rides the window and logs in`, second.code === 0, second.detail);
    check(`${rig.label}: login 2 raised no dialog`, global.__AGENT_DIALOGS__.length === 1, dialogCount());
    check(
      `${rig.label}: the agent log names the login window`,
      global.__AGENT_LOG__.some((line) => line.includes(`login window of "itest ${rig.label} key"`)),
      global.__AGENT_LOG__.join(' | '),
    );
  }

  return { windowLeg, firstLoginPicksOneHour, secondLoginRidesTheWindow };
}

module.exports = { loginWorld, dialogCount, lastDialog };
