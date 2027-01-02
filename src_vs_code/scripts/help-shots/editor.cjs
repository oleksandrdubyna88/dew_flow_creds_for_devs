// A real VS Code with the extension as it ships and the made-up vault of `seed.cjs`, driven over the DevTools protocol. Linux only.
//
// NEVER A REAL VAULT. HOME, the XDG folders, the user-data and the extensions folder belong to this run; no OS keyring, no D-Bus; and
// `assertNothingPersonal` reads every text on the screen before a picture is taken.
'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const { join } = require('node:path');
const { editorEnv } = require('../run-host.cjs');

const ROOT = join(__dirname, '..', '..');
const SIZE = { width: 1180, height: 780 };

/** Pictures are taken at twice the size, so their text stays sharp when the page is zoomed. */
const SCALE = 2;

/** A second tree in the same place, shown in place of the real one while a scene fills it. */
function withMockTree(manifest) {
  const [view] = manifest.contributes.views.credSshManager;
  manifest.contributes.views.credSshManager = [{ ...view, when: '!helpShots.tree' }, { ...view, id: 'helpShots.view', when: 'helpShots.tree' }];
  // Its rows have the menus of the real ones.
  return JSON.parse(JSON.stringify(manifest).replaceAll('view == credSshManagerView', 'view =~ /^(credSshManagerView|helpShots.view)$/'));
}

let seedBundle;

/** The demo copy of the extension: the shipped manifest and bundle, and a `main` that writes the vault before it starts the product. */
function demoExtension(folder) {
  const esbuild = require('esbuild');
  const manifest = JSON.parse(fs.readFileSync(join(ROOT, 'package.json'), 'utf8'));
  fs.writeFileSync(join(folder, 'package.json'), JSON.stringify(withMockTree({ ...manifest, main: './main.js' })));
  fs.cpSync(join(ROOT, 'media'), join(folder, 'media'), { recursive: true });
  fs.cpSync(join(ROOT, 'dist', 'extension.js'), join(folder, 'product.js'));
  fs.cpSync(join(ROOT, 'dist', 'agentCli.js'), join(folder, 'agentCli.js'));
  // A bundle of its own, so the product's module state is not the seed's. Built once for all the editors of a run.
  seedBundle ??= esbuild.buildSync({
    stdin: { resolveDir: __dirname, contents: `
      const { openStorage, closeStorage } = require('../../out/sharedStateWiring.js');
      const { stored } = require('../../out/storedSecret.js');
      const { buildDefaultFolders } = require('../../out/defaultFolders.js');
      exports.run = async (context) => {
        const { storage } = await openStorage(context);
        const demo = require('./seed.cjs');
        await demo.seed(storage, { stored, folders: buildDefaultFolders }, process.env.HELP_SHOTS_WORLD);
        await context.secrets.store('credSshManager.syncPin.' + demo.ACCOUNT.accountId, demo.PIN);
        await closeStorage();
      };
      exports.corporate = {
        events: (state) => require('../../out/orgEventsPage.js').renderOrgEvents(state),
        sharePin: () => void require('../../out/transitPinPrompt.js').chooseSharePin(),
        code: (state) => require('../../out/recoveryCodeView.js').showRecoveryCodeView(state),
        backup: (state) => require('../../out/backupPage.js').renderBackupPage(state),
        recovery: (options) => require('../../out/orgRecoveryPanel.js').showOrgRecoveryView(options),
      };` },
    bundle: true, platform: 'node', target: 'node18', format: 'cjs', external: ['vscode'], write: false,
  }).outputFiles[0].contents;
  fs.writeFileSync(join(folder, 'seed.js'), seedBundle);
  fs.writeFileSync(join(folder, 'main.js'), `
    const fs = require('node:fs'), path = require('node:path'), product = require('./product.js');
    exports.activate = async (context) => {
      const marker = path.join(context.globalStorageUri.fsPath, 'demo-seeded');
      if (!fs.existsSync(marker)) {
        await require('./seed.js').run(context);
        fs.mkdirSync(path.dirname(marker), { recursive: true });
        fs.writeFileSync(marker, '');
      }
      await product.activate(context);
      vscodeCommands(context);
      // Orders of the script: a command id and its arguments, one file each. A command that waits for a person is not waited for.
      const orders = process.env.HELP_SHOTS_ORDERS, vscode = require('vscode');
      if (vscode.workspace.name !== 'shop') return; // a second window of a scene takes no orders
      const take = () => { for (const name of fs.readdirSync(orders).sort()) {
        const file = path.join(orders, name), { id, args } = JSON.parse(fs.readFileSync(file, 'utf8'));
        fs.rmSync(file);
        void vscode.commands.executeCommand(id, ...args).then(undefined, (error) => console.error('order failed', id, String(error)));
      } };
      const timer = setInterval(take, 50);
      context.subscriptions.push({ dispose: () => clearInterval(timer) });
    };
    // The same list of the editor with invented rows, for what exists on Windows only; and a page from invented data, for what needs a server and a team.
    function vscodeCommands(context) {
      const vscode = require('vscode');
      context.subscriptions.push(vscode.commands.registerCommand('helpShots.pick', (title, rows) => void vscode.window.showQuickPick(rows, { title })));
      context.subscriptions.push(vscode.commands.registerCommand('helpShots.page', (title, file) => {
        const show = require('./seed.js').corporate[title];
        const html = show(file);
        if (html !== undefined) vscode.window.createWebviewPanel('helpShots', file.title, vscode.ViewColumn.Active, { enableScripts: true }).webview.html = html;
      }));
      const on = (id, run) => context.subscriptions.push(vscode.commands.registerCommand(id, run));
      on('helpShots.notice', (text, ...buttons) => void vscode.window.showInformationMessage(text, ...buttons));
      on('helpShots.question', (text, ...buttons) => void vscode.window.showWarningMessage(text, { modal: true }, ...buttons.map((title) => ({ title, isCloseAffordance: title === 'Deny' }))));
      on('helpShots.input', (options) => void vscode.window.showInputBox(options));
      on('helpShots.file', (file) => vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false }));
      on('helpShots.window', (folder) => vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(folder), { forceNewWindow: true }));
      // The tree of the product with invented rows, for what needs a server, a team or a second host.
      let rows = [];
      const changed = new vscode.EventEmitter();
      const itemOf = (row) => Object.assign(new vscode.TreeItem(row.label, row.rows === undefined ? 0 : 2), { description: row.description, contextValue: row.context, checkboxState: row.checked === undefined ? undefined : Number(row.checked), iconPath: row.icon === undefined ? undefined : new vscode.ThemeIcon(row.icon, row.color === undefined ? undefined : new vscode.ThemeColor(row.color)) });
      context.subscriptions.push(vscode.window.registerTreeDataProvider('helpShots.view', { onDidChangeTreeData: changed.event, getTreeItem: itemOf, getChildren: (row) => (row === undefined ? rows : row.rows) }));
      on('helpShots.tree', async (next) => {
        rows = next ?? [];
        changed.fire(undefined);
        await vscode.commands.executeCommand('setContext', 'helpShots.tree', next !== undefined && next !== null);
      });
    }
    exports.deactivate = () => product.deactivate();`);
  return folder;
}

const SETTINGS = {
  'security.workspace.trust.enabled': false, 'update.mode': 'none', 'telemetry.telemetryLevel': 'off', 'window.restoreWindows': 'none',
  'window.confirmBeforeClose': 'never', 'extensions.autoUpdate': false, 'extensions.ignoreRecommendations': true, 'workbench.startupEditor': 'none',
  'workbench.tips.enabled': false, 'window.commandCenter': false, 'chat.commandCenter.enabled': false, 'workbench.layoutControl.enabled': false,
  'workbench.colorTheme': 'Default Dark Modern', 'window.titleBarStyle': 'custom', 'window.title': 'demo', 'window.menuBarVisibility': 'compact',
  'terminal.integrated.gpuAcceleration': 'off', 'terminal.integrated.fontSize': 13, 'chat.disableAIFeatures': true, 'editor.minimap.enabled': false,
  'workbench.secondarySideBar.defaultVisibility': 'hidden', 'terminal.integrated.shellIntegration.enabled': true,
  'credSshManager.restoreTerminals': false, 'window.dialogStyle': 'custom', 'files.simpleDialog.enable': true,
};

/** Programs a scene runs: they print invented text and reach nothing. */
function standIns(bin) {
  const write = (name, body) => fs.writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  write('ssh-keyscan', `cat '${bin}/host-key' 2>/dev/null`);
  write('ssh', `if [ -f '${bin}/ssh-says' ]; then cat '${bin}/ssh-says'; read -r; exit; fi\nexec bash --noprofile --rcfile <(echo "PS1='anna@web-1:~\\$ '") -i`);
  write('docker', `if [[ "$*" == *--help* ]]; then printf 'Usage:  docker logs [OPTIONS] CONTAINER\\n\\nFetch the logs of a container\\n\\nOptions:\\n  -f, --follow         Follow log output\\n  -n, --tail string    Number of lines to show from the end of the logs\\n  -t, --timestamps     Show timestamps\\n'; else echo 'shop-api ready'; fi`);
  write('kubectl', `printf 'api  GET /orders 200 12ms\\napi  GET /orders/17 200 8ms\\napi  POST /cart 201 21ms\\n'; sleep 600`);
  write('npm', `printf 'shop dev server\\n  ready on http://localhost:5173\\n'; sleep 600`);
  write('shop-login', `echo "login as shop, password $1"; echo "connected to db.example.com"; echo "orders today: 42"; echo "waiting for the next order, Ctrl+C ends this"; printf "%80s\\n" ""; sleep 600`);
  write('shop-report', `echo 'orders today: 42'`);
}

/** The demo person's folders. The path is fixed and says nothing, because a picture may show it; an existing one is somebody's, so it stops. */
function home() {
  const base = join(os.tmpdir(), process.env.HELP_SHOTS_HOME ?? 'demo');
  fs.mkdirSync(base);
  const at = (name) => { const dir = join(base, name); fs.mkdirSync(dir, { recursive: true }); return dir; };
  const dirs = { base, home: at('anna'), project: at('anna/shop'), userData: at('data'), extensions: at('ext'), extension: at('ext/remsoftdev.creds-for-devs-1.0.0'), vault: at('team-vault'), orders: at('orders'), bin: at('bin') };
  standIns(dirs.bin);
  // A font with the signs the tree uses, when this computer has none of its own.
  if (process.env.HELP_SHOTS_FONTS !== undefined) fs.cpSync(process.env.HELP_SHOTS_FONTS, join(dirs.home, '.local', 'share', 'fonts'), { recursive: true });
  fs.writeFileSync(join(dirs.home, '.bashrc'), `PS1='anna@laptop:\\W$ '\nunset PROMPT_COMMAND\n`);
  fs.writeFileSync(join(dirs.project, 'README.md'), '# Demo shop\n');
  fs.mkdirSync(join(dirs.userData, 'User'));
  return dirs;
}

/** Nothing else of the environment of whoever runs this: a name, a path or a session in a variable can reach the screen. */
const onlyNeeded = (env) => Object.fromEntries(Object.entries(env).filter(([name]) => /^(HOME|LANG|LC_|TERM$|XDG_|LD_LIBRARY_PATH|DISPLAY|TMPDIR|TZ$)/.test(name)));

/** What may never be in a picture: whoever runs this, their computer, and anything that is not the made-up world. */
function personalWords() {
  const git = (key) => { try { return execFileSync('git', ['config', '--global', key], { encoding: 'utf8' }).trim(); } catch { return ''; } };
  const own = [os.userInfo().username, os.hostname(), os.homedir(), git('user.name'), git('user.email'), ...git('user.name').split(/\s+/), git('user.email').split('@')[0]];
  return [...new Set(own.map((word) => word.toLowerCase()).filter((word) => word.length > 3)), '/home', '/mnt/', 'c:\\users', ...(process.env.HELP_SHOTS_FORBIDDEN ?? '').toLowerCase().split(',').filter(Boolean)];
}

const DEMO_HOST = /^([a-z0-9-]+\.)*(example\.(com|org|net)|example|test|invalid|localhost)$/;
/** The same for text in which two neighbours of a row, a name and what stands behind it, read as one word. */
const STARTS_AS_DEMO = new RegExp(DEMO_HOST.source.slice(0, -1));
const DOCUMENTATION_IP = /^(192\.0\.2|198\.51\.100|203\.0\.113|127\.0\.0|0\.0\.0|10\.0\.0)\./;

/** What a frame shows, with the values of its fields: `whole` as a person reads it, `pieces` with every bit of text on a line of its own. */
const textOfFrame = () => {
  const fields = [...document.querySelectorAll('input, textarea')].map((field) => field.value);
  const walk = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
  const pieces = [];
  while (walk.nextNode()) if (walk.currentNode.parentElement?.checkVisibility()) pieces.push(walk.currentNode.data);
  return { whole: [document.body?.innerText ?? '', ...fields].join('\n'), pieces: [...pieces, ...fields].join('\n') };
};

/** Every text on the screen, in every frame. A frame that cannot be read is no clean frame: it is asked again, and then the picture is refused. */
async function textOnScreen(page, tries = 4) {
  const texts = await Promise.all(page.frames().map((frame) => frame.evaluate(textOfFrame))).catch(async (error) => {
    if (tries <= 1) throw new Error(`a part of the screen could not be read: ${error.message.split('\n')[0]}`);
    await page.waitForTimeout(300);
  });
  if (texts === undefined) return textOnScreen(page, tries - 1);
  return { whole: texts.map(({ whole }) => whole).join('\n'), pieces: texts.map(({ pieces }) => pieces).join('\n') };
}

const mailsOutside = (text, demo) =>
  (text.match(/[\w.+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+/g) ?? []).filter((mail) => !demo.test(mail.split('@')[1]) && !DOCUMENTATION_IP.test(mail.split('@')[1]));

/** What may not be on a picture. `allow`: exact words a scene needs, such as the address of the public release page. */
function problemsIn(screen, allow = []) {
  const clean = (text) => allow.reduce((rest, word) => rest.split(word).join(''), text).toLowerCase();
  const [whole, pieces] = [clean(screen.whole), clean(screen.pieces)];
  const words = personalWords().filter((word) => whole.includes(word) || pieces.includes(word));
  const ips = (whole.match(/\b\d{1,3}(\.\d{1,3}){3}\b/g) ?? []).filter((ip) => !DOCUMENTATION_IP.test(ip));
  const mails = new Set([...mailsOutside(pieces, DEMO_HOST), ...mailsOutside(whole, STARTS_AS_DEMO)]);
  return [...words.map((word) => `personal: ${word}`), ...ips.map((ip) => `address: ${ip}`), ...[...mails].map((mail) => `mail: ${mail}`)];
}

async function assertNothingPersonal(page, allow) {
  const found = problemsIn(await textOnScreen(page), allow);
  if (found.length > 0) throw new Error(`not for a picture: ${found.join('; ')}`);
}

/** Opens the editor; answers the page and how to end it. */
async function open({ playwright, settings = {}, size = SIZE, world = 'one', picture = '' }) {
  const exe = process.env.CREDS_HOST_VSCODE || await require('@vscode/test-electron').downloadAndUnzipVSCode();
  const dirs = home();
  const gone = () => fs.rmSync(dirs.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  try { demoExtension(dirs.extension); } catch (error) { gone(); throw error; }
  fs.writeFileSync(join(dirs.userData, 'User', 'settings.json'), JSON.stringify({ ...SETTINGS, 'credSshManager.accountNasPaths': { 'anna@example.com': dirs.vault }, ...settings }, null, 2));
  const env = { ...onlyNeeded(editorEnv(dirs.home)), CREDS_RELAYED_FROM_WSL: '1', HELP_SHOTS_ORDERS: dirs.orders, HELP_SHOTS_WORLD: world, HELP_SHOTS_PICTURE: picture, PATH: `${dirs.bin}:/usr/bin:/bin`, USER: 'anna', LOGNAME: 'anna', HOSTNAME: 'laptop', SHELL: '/bin/bash' };
  const app = await playwright._electron.launch({
    executablePath: exe, env, timeout: 60_000,
    args: [dirs.project, `--user-data-dir=${dirs.userData}`, `--extensions-dir=${dirs.extensions}`,
      '--password-store=basic', '--no-sandbox', '--disable-gpu', '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust', '--ozone-platform=headless', `--force-device-scale-factor=${SCALE}`],
  }).catch((error) => { gone(); throw error; });
  const close = async () => {
    const ended = app.close().catch(() => undefined);
    await Promise.race([ended, new Promise((done) => { setTimeout(done, 8000).unref(); })]);
    try { app.process().kill('SIGKILL'); } catch { /* it has ended */ }
    await new Promise((done) => { setTimeout(done, 300); });
    gone();
  };
  const ready = async () => {
    const page = await app.firstWindow();
    page.setDefaultTimeout(8000);
    await app.evaluate(({ BrowserWindow }, { width, height }) => BrowserWindow.getAllWindows()[0].setContentSize(width, height), size).catch(() => undefined);
    await page.waitForSelector('.monaco-workbench', { timeout: 60_000 });
    return page;
  };
  const page = await ready().catch(async (error) => { await close(); throw error; });
  return { app, page, dirs, close };
}

module.exports = { assertNothingPersonal, open, problemsIn, textOnScreen };
