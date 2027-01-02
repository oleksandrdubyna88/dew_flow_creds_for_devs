// Sync, protection, sharing and the company server: one scene for each picture. What needs a server or a second person is drawn by the
// product's own pages and lists from invented data.
'use strict';

const fs = require('node:fs');
const { join } = require('node:path');
const { assertNothingPersonal } = require('./editor.cjs');
const { list, question } = require('./scenes-terminals.cjs');
const { rowMenu } = require('./scenes-entries.cjs');

const SHOP = 'Online shop';
const ANNA = 'anna@example.com', BORIS = 'boris@example.com', CAROL = 'carol@example.com';
const HOUR = 3_600_000;
const editorPart = (s) => s.page.locator('.part.editor');

/** An item of the menu of the account, and the list that it opens. */
const accountList = (item) => async (s, name) => { await s.menu(ANNA, item); return list(s, name); };

/** The tree with invented rows under the account. */
const treeWith = (s, ...rows) => s.run('helpShots.tree', [
  { label: 'Bridges', icon: 'plug', description: 'none' },
  { label: 'SSH Agents', icon: 'key', description: 'none' },
  { label: ANNA, icon: 'account', description: 'microsoft · vault.example.com', rows },
]);
const person = (label, description) => ({ label, description, icon: 'person', color: 'credSshManager.teamIcon' });

/** The page as far as its text goes, without the empty rest of the editor. */
async function pageOf(s, name, kind, state) {
  await s.run('helpShots.page', kind, state);
  const f = await s.form();
  await s.wait(500);
  const all = await editorPart(s).boundingBox();
  const text = await f.evaluate(() => Math.max(...[...document.body.querySelectorAll('*')].map((one) => one.getBoundingClientRect().bottom)));
  return s.shot(name, { part: { ...all, height: Math.min(all.height, 35 + text + 24) } });
}

/** Two windows of one profile, side by side: a lock in the left one reaches the right one. */
async function twoWindows(s, name) {
  const size = { width: 760, height: 520 }, folder = join(s.dirs.home, 'shop-web');
  await s.run('credSshManager.syncNow'); // with a vault in the sync location the lock has something to lock
  await s.wait(2500);
  // The unlock before the first sync was of this window only: now there is a PIN, and its unlock is for all of them.
  await s.run('credSshManager.lockVaults');
  await unlock(s);
  fs.mkdirSync(folder, { recursive: true });
  const opens = s.app.waitForEvent('window', { timeout: 20_000 });
  await s.run('helpShots.window', folder);
  const right = await opens;
  await right.waitForSelector('.monaco-workbench', { timeout: 20_000 });
  await s.app.evaluate(({ BrowserWindow }, { width, height }) => { for (const one of BrowserWindow.getAllWindows()) one.setContentSize(width, height); }, size);
  await right.locator('.activitybar [aria-label*="CredsForDevs"]').first().click();
  await right.locator('.statusbar', { hasText: 'Vault open' }).waitFor({ timeout: 15_000 });
  for (const page of [s.page, right]) { await page.keyboard.press('Escape'); await page.mouse.move(2, 2); }
  await s.run('notifications.clearAll');
  const take = async () => {
    await assertNothingPersonal(right, []);
    const [left, other] = [await s.page.screenshot(), await right.screenshot()];
    const { width, height } = await s.sharp(left).metadata();
    return s.sharp({ create: { width: 2 * width + 24, height, channels: 3, background: '#7a7a7a' } }).composite([{ input: left, left: 0, top: 0 }, { input: other, left: width + 24, top: 0 }]).png().toBuffer();
  };
  return s.film(name, [
    { hold: 1800 },
    { act: () => s.run('credSshManager.lockVaults'), hold: 1200 },
    { act: () => right.locator('.statusbar', { hasText: 'Vault locked' }).waitFor({ timeout: 15_000 }), hold: 3500 },
  ], { take, width: 1400 });
}

const SCENES = {
  'sign-in-provider': async (s, name) => { await s.run('credSshManager.addAccount'); return list(s, name); },
  'sign-in-remove-question': async (s, name) => {
    await s.menu(ANNA, 'Sign Out / Remove Account');
    await s.press('Remove');
    await s.button('Keep remote').waitFor();
    return question()(s, name);
  },
  'sync-now-location': accountList('Set Sync Location'),
  'sync-now-already-in-sync': async (s, name) => {
    await s.run('credSshManager.syncNow');
    await s.wait(2500);
    await s.run('notifications.clearAll');
    await s.run('credSshManager.syncNow');
    await s.toast.waitFor({ timeout: 15_000 });
    await openToast(s);
    return s.shot(name);
  },
  'sync-vs-snapshots-folders': async (s, name) => {
    const { snapshotFileName } = require('../../out/backupSchedule.js');
    await s.wider(140);
    const made = fs.readdirSync(s.dirs.vault).find((file) => file.endsWith('.enc')) ?? 'vault_anna_example.com.enc';
    const sync = join(s.dirs.project, 'vault-sync'), snapshots = join(s.dirs.project, 'vault-snapshots');
    for (const folder of [sync, snapshots]) fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(join(sync, made), '');
    for (const day of [1, 2, 3, 4]) fs.writeFileSync(join(snapshots, snapshotFileName(ANNA, 'microsoft', new Date(Date.UTC(2027, 0, day, 8)))), '');
    try {
      await s.run('workbench.view.explorer');
      await s.wait(900);
      for (const folder of ['vault-snapshots', 'vault-sync']) { await s.row(folder).click(); await s.wait(500); }
      return await s.shot(name, { part: { ...await s.side.boundingBox(), height: 300 } });
    } finally {
      for (const folder of [sync, snapshots]) fs.rmSync(folder, { recursive: true });
    }
  },
  'git-storage-settings': async (s, name) => {
    const address = 'git@git.example.com:anna/vault.git', file = join(s.dirs.project, 'settings.json');
    fs.writeFileSync(file, `${JSON.stringify({ 'credSshManager.accountNasPaths': { [ANNA]: address }, 'credSshManager.gitDeployKeys': { [address]: '3f0c6a52-1d7e-4b8a-9c11-5e2a7d90b4f6' } }, null, 2)}\n`);
    await s.run('helpShots.file', file);
    await s.wait(900);
    const size = await s.shot(name, { part: { ...await editorPart(s).boundingBox(), height: 260 } });
    fs.rmSync(file);
    return size;
  },
  'backup-schedule': accountList('Set Backup Schedule'),
  'protection-auto-lock': accountList('Set Auto-Lock'),
  'protection-status-bar': { world: 'lock', act: async (s, name) => {
    await s.run('credSshManager.lockVaults');
    await s.toast.waitFor();
    await openToast(s);
    const size = await s.shot(name);
    await unlock(s);
    return size;
  } },
  'several-windows-one-lock': { world: 'windows', act: twoWindows },
  'entity-pin-folder': { world: 'pin', act: async (s, name) => {
    await s.open(SHOP);
    await s.menu('Databases', 'Protect Every Entry with a PIN');
    await s.quick.waitFor();
    await s.type('demo-4711', 'Enter');
    await s.type('demo-4711', 'Enter');
    await s.page.locator('.notification-toast', { hasText: 'protected with that PIN' }).first().waitFor({ timeout: 25_000 });
    await s.wait(1500);
    await s.run('notifications.clearAll');
    await s.run('credSshManager.refresh');
    await s.wait(900);
    return rowMenu(s, name, s.row('Databases'));
  } },
  'entity-pin-question': { world: 'lock', act: async (s, name) => {
    await s.open(SHOP, 'Databases');
    await s.menu('catalog', 'Protect with a PIN');
    await s.quick.waitFor();
    await s.type('demo-4711', 'Enter');
    await s.type('demo-4711', 'Enter');
    await s.page.locator('.notification-toast', { hasText: 'protected with its own PIN' }).first().waitFor({ timeout: 25_000 });
    await s.run('credSshManager.lockVaults');
    await unlock(s);
    await s.run('notifications.clearAll');
    await s.open(SHOP, 'Databases');
    await s.menu('catalog', 'Copy Connection String');
    await s.quick.waitFor();
    const size = await s.shot(name);
    await s.page.keyboard.press('Escape');
    return size;
  } },
  'recovery-code-page': async (s, name) => pageOf(s, name, 'code', { email: ANNA, code: 'RC1-DEMO0-DEMO1-DEMO2-DEMO3-DEMO4-DEMO5-DEMO', createdAt: Date.now(), regenerated: false }),
  'restore-replace-question': async (s, name) => {
    await s.run('helpShots.question', `Restoring replaces the current tree of ${ANNA} (28 nodes) and its passwords. Continue?`, 'Replace');
    return question()(s, name);
  },
  'import-existing-preview': async (s, name) => {
    const file = join(s.dirs.project, 'config');
    fs.writeFileSync(file, 'Host web-3\n  HostName 192.0.2.13\n  User deploy\n\nHost web-4\n  HostName 192.0.2.14\n  User deploy\n\nHost bastion-2\n  HostName bastion-2.example.com\n  User anna\n\nHost *\n  ServerAliveInterval 30\n');
    await s.menu(ANNA, 'Import from');
    await s.quick.waitFor();
    await s.wait(600);
    await s.page.keyboard.press('Control+A');
    await s.type(file, 'Enter');
    return question()(s, name);
  },
  'external-export-form': async (s, name) => { await s.open(SHOP); await s.menu('Databases', 'Export / Share Externally'); return list(s, name); },
  'sharing-pin': async (s, name) => {
    await s.run('helpShots.page', 'sharePin');
    return list(s, name);
  },
  'sharing-received': async (s, name) => {
    await treeWith(s, { label: 'Shared with me', icon: 'gift', description: '1', context: 'sharedRoot', rows: [{ ...person(BORIS), context: 'sharedSender', rows: [{ label: 'staging db', icon: 'database', description: 'db', context: 'sharedItem' }] }] }, { label: SHOP, icon: 'folder', rows: [] });
    return rowMenu(s, name, s.row('staging db'));
  },
  'server-section-open': async (s, name) => {
    await s.wider(110);
    await treeWith(s, { label: 'Server', icon: 'server', color: 'credSshManager.serverIcon', description: '1.4.0', rows: [
      { label: 'Version', icon: 'arrow-circle-up', color: 'credSshManager.serverIcon', description: '1.4.0 → 1.5.0 available' },
      { label: 'Vaults', icon: 'database', color: 'credSshManager.serverIcon', description: '12 · 3.4 MB · 2 pending shares' },
      { label: 'Backup', icon: 'archive', color: 'credSshManager.serverIcon', description: 's3 · 4 Jan 2027, 03:00' }] },
    { label: 'Team', icon: 'organization', color: 'credSshManager.teamIcon', description: '2', rows: [person(BORIS, 'member'), person(CAROL, 'dev')] }, { label: SHOP, icon: 'folder', rows: [] });
    return s.shot(name, { part: await s.tree(), pad: 4 });
  },
  'corporate-roles-set-role': async (s, name) => {
    await s.run('helpShots.pick', `Role for ${BORIS}`, [
      { label: 'admin', detail: 'Sees the roster, sets roles and the offline lease' },
      { label: 'member', description: '(current)', detail: "Today's behaviour — export, share with anyone in the domain" },
      { label: 'dev', detail: 'No export, backup or clone; shares inside projects only (applied by a later version)' },
    ]);
    return list(s, name);
  },
  'corporate-event-log-tab': async (s, name) => {
    const now = Date.now(), row = (hours, kind, actor, more) => ({ at: now - hours * HOUR, kind, actor, ...more });
    return pageOf(s, name, 'events', { title: 'Event log', account: ANNA, group: 'all', loading: false, hasMore: true, noLogHere: false, dropped: 0, rows: [
      row(2, 'share.declined', CAROL, { subject: ANNA, entityName: 'api logs', entityKind: 'terminal', shareId: 'demo-2' }),
      row(5, 'share.accepted', BORIS, { subject: ANNA, entityName: 'orders', entityKind: 'db', shareId: 'demo-1' }),
      row(6, 'share.sent', ANNA, { subject: BORIS, entityName: 'orders', entityKind: 'db', shareId: 'demo-1' }),
      row(27, 'member.role_changed', ANNA, { subject: BORIS, detail: 'dev' }),
      row(29, 'project.created', ANNA, { project: SHOP }),
    ] });
  },
  'corporate-server-backup-page': async (s, name) => {
    const at = Date.UTC(2027, 0, 4, 3, 0, 0);
    await s.tall(1000);
    return pageOf(s, name, 'backup', { title: 'Server backup', account: ANNA, busy: false, status: { configured: true, keyState: 'Ready', scheduleHourUtc: 3, retentionDays: 30, lastRunAt: at, lastSuccessAt: at, lastResult: 'ok', lastError: '', running: false, localArchiveBytes: 48 * 1024 * 1024, localArchiveName: 'cred-vault-20270104-030000Z.cvbk', configuredTargetKinds: ['s3'], targets: [{ kind: 's3', where: 'vault-archive', result: 'ok', error: '', retention: 'ok', at }] },
      targets: [{ kind: 's3', endpoint: 'https://s3.example.com', region: 'eu-central-1', bucket: 'vault-archive', prefix: '', credentials: 'sealed' }] });
  },
  'corporate-recovery-page': async (s, name) => {
    const at = Date.UTC(2026, 10, 12, 10, 0, 0);
    return pageOf(s, name, 'recovery', { accountEmail: ANNA, location: 'https://vault.example.com', notice: '', isOfficer: true, holdsShare: true, pendingInvites: 0,
      config: { enabled: true, setupId: 'demo', officerEmails: [ANNA, BORIS, CAROL], threshold: 2, setupComplete: true, orgPublicKey: '', orgPublicKeyFingerprint: 'DEMO 1234 5678 9ABC DEF0 1234 5678 9ABC', rosterFingerprint: 'DEMO 0000 1111 2222', publishedAt: at },
      audit: [{ sessionId: 'demo', kind: 'recovery', initiatorEmail: ANNA, targetEmail: 'dave@example.com', contributingOfficers: [BORIS], startedAt: at + 30 * 24 * HOUR, completedAt: at + 30 * 24 * HOUR + 600_000 }] });
  },
  'run-a-server-env': async (s, name) => {
    const file = join(s.dirs.project, '.env');
    fs.writeFileSync(file, 'ALLOWED_DOMAINS=example.com\n\n# sign-in\nMS_TENANT=00000000-0000-0000-0000-000000000000\nMS_CLIENT_SCOPE=api://11111111-1111-1111-1111-111111111111/vault.read\nMS_AUDIENCES=api://11111111-1111-1111-1111-111111111111\nGOOGLE_ENABLED=false\n\n# address and certificate\nTLS_MODE=domain\nDOMAIN=vault.example.com\n\nDATA_DIR=./data\nBACKUP_DIR=./backups\n');
    await s.run('helpShots.file', file);
    await s.run('workbench.action.terminal.new');
    await s.wait(1500);
    await s.type("PS1='anna@vault:~/deploy$ '; clear", 'Enter');
    await s.type('docker compose up -d');
    const size = await s.shot(name, { part: await s.around(editorPart(s), s.panel) });
    fs.rmSync(file);
    return size;
  },
  'server-operations-restore-list': async (s, name) => {
    fs.writeFileSync(join(s.dirs.project, 'restore.sh'), `#!/bin/bash\nfor day in 02 03 04; do echo "-rw------- 1 anna anna \${day#0}8M Jan  \${day#0} 03:00 backups/cred-vault-202701\${day}T030000Z.tar.gz"; done\n`, { mode: 0o755 });
    await s.run('workbench.action.terminal.new');
    await s.wait(1500);
    await s.type("PS1='anna@vault:~/deploy$ '; clear", 'Enter');
    await s.type('./restore.sh --list', 'Enter');
    await s.wait(600);
    const size = await s.shot(name, { part: s.panel });
    fs.rmSync(join(s.dirs.project, 'restore.sh'));
    return size;
  },
};

/** The whole text of the message in front: a long one is cut until it is opened. */
async function openToast(s) {
  await s.toast.hover();
  await s.toast.locator('.codicon-notifications-expand').click().catch(() => undefined);
  await s.wait();
}

async function unlock(s) {
  await s.run('credSshManager.unlockWithSecurityKey');
  await s.wait(700);
  // Before the first sync there is no PIN to ask for, only a question.
  if (await s.dialog.isVisible()) await s.press('Unlock');
  else await s.type(s.pin, 'Enter');
  await s.wait(2500);
}

module.exports = { SCENES };
