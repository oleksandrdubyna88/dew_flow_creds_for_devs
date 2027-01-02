// Terminals, SSH and agents: one scene for each picture. See `stage.cjs` for the words.
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const { join } = require('node:path');

const SHOP = 'Online shop';
const shown = async (s, text) => s.page.locator('.part.panel .xterm-rows', { hasText: text }).first().waitFor({ timeout: 12_000 });
const hostKey = () => { const blob = Buffer.concat([Buffer.from('0000000b', 'hex'), Buffer.from('ssh-ed25519'), Buffer.from('00000020', 'hex'), crypto.randomBytes(32)]); return blob.toString('base64'); };
const serverSays = (s, host) => fs.writeFileSync(join(s.dirs.bin, 'host-key'), `${host} ssh-ed25519 ${hostKey()}\n`);

/** A dialog with a strip of the window around it. */
const question = (pad = 24) => async (s, name) => { await s.dialog.waitFor({ timeout: 12_000 }); const size = await s.shot(name, { part: s.dialog, pad }); await s.page.keyboard.press('Escape'); return size; };
const list = async (s, name, pad = 0) => { await s.quick.waitFor({ timeout: 8000 }); await s.wait(500); const size = await s.shot(name, { part: s.quick, pad }); await s.page.keyboard.press('Escape'); await s.page.keyboard.press('Escape'); return size; };
const palette = (text) => async (s, name) => { await s.page.keyboard.press('F1'); await s.type(text); await s.wait(500); return list(s, name); };

async function greenArrow(s, name, ...folders) {
  await s.open(...folders);
  await s.row(name).hover();
  await s.row(name).locator('.action-label').first().click();
  await s.wait();
}

const SCENES = {
  'terminal-commands-split': async (s, name) => {
    await s.tall(1350);
    const f = await s.edit('draft', SHOP, 'Terminals');
    const box = await (await s.section(f, 'terminalSection')).boundingBox(); // the rows of the last picture make it longer
    return s.film(name, [
      { hold: 1200 },
      { act: async () => { await f.locator('#command').click(); await f.locator('#command').fill('docker logs shop-api --follow --tail 100 --timestamps'); }, hold: 2000 },
      { act: async () => { await f.locator('#splitCmd').click(); await s.wait(1500); }, hold: 2000 },
      { act: async () => { await s.wait(1500); }, hold: 3500 },
    ], { part: { ...box, height: box.height + 300 }, pad: 6 });
  },
  'terminal-commands-first-run': async (s, name) => { await greenArrow(s, 'api logs', SHOP, 'Terminals'); return question()(s, name); },
  'folder-run-page': async (s, name) => {
    await s.open(SHOP);
    await s.menu('Terminals', 'Run in Folder');
    const f = await s.form();
    await f.locator('input[type=checkbox]').nth(0).check();
    await s.wait();
    return s.shot(name, { part: { ...await s.page.locator('.part.editor').boundingBox(), height: 545 } });
  },
  'folder-run-depends-on': async (s, name) => {
    await s.tall(1300);
    const f = await s.edit('web dev server', SHOP, 'Terminals');
    await s.section(f, 'dependsOnSection');
    await f.locator('#dependsOnOn').check();
    await f.locator('#addDependency').click();
    await s.wait();
    await f.locator('#dependsOnRows select').nth(0).selectOption('f-term').catch(() => undefined);
    await f.locator('#dependsOnRows select').nth(1).selectOption('e-t-tests').catch(() => undefined);
    await f.getByLabel('Execute what is executable first').check();
    await s.wait();
    return s.shot(name, { part: f.locator('#dependsOnSection'), pad: 6 });
  },
  'terminals-restart-box': async (s, name) => {
    await s.tall(1000);
    const f = await s.edit('web dev server', SHOP, 'Terminals');
    const part = await s.section(f, 'terminalSection');
    await f.getByLabel('Run again by itself after a restart of VS Code').check();
    await s.wait();
    return s.shot(name, { part, pad: 6 });
  },
  'claude-tmux-form': async (s, name) => {
    const f = await s.edit('shop-api', SHOP, 'Terminals');
    return s.shot(name, { part: await s.section(f, 'terminalSection'), pad: 6 });
  },
  'scripts-form': async (s, name) => {
    const f = await s.edit('clean old images', SHOP, 'Scripts');
    return s.shot(name, { part: await s.section(f, 'scriptSection'), pad: 6 });
  },
  'scripts-print-warning': async (s, name) => {
    await greenArrow(s, 'clean old images', SHOP, 'Scripts');
    await s.press('Run');
    return question()(s, name);
  },
  'secret-references-command': async (s, name) => {
    await s.tall(1100);
    const f = await s.edit('count orders', SHOP, 'Terminals');
    return s.shot(name, { part: await s.section(f, 'terminalSection'), pad: 6 });
  },
  'secret-references-masked': async (s, name) => {
    await s.open(SHOP, 'Terminals');
    await s.menu('show masking', 'Run with Secrets');
    await s.press('Run');
    await shown(s, 'ends this');
    return s.shot(name, { part: s.panel });
  },
  'env-variables-box': async (s, name) => {
    const f = await s.edit('orders', SHOP, 'Databases');
    await s.section(f, 'dbSection');
    await f.locator('#envOn_dbPassword').check();
    await s.wait();
    return s.shot(name, { part: f.locator('#dbSection'), pad: 6 });
  },
  'env-variables-check': async (s, name) => {
    const f = await s.edit('orders', SHOP, 'Databases');
    await f.locator('#envOn_dbPassword').check();
    await f.locator('#save').click();
    await s.wait(1500);
    await s.reset();
    await s.open(SHOP, 'Databases');
    await s.menu('orders', 'View Details');
    const view = await s.form();
    await view.locator('[data-action=envcheck]').first().click();
    await shown(s, 'ENV_');
    await view.locator('[data-action=envcheck]').first().evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await s.wait(600);
    return s.shot(name);
  },
  'ssh-connect-session': async (s, name) => {
    await s.open(SHOP, 'Servers');
    await s.menu('web-1', 'Connect SSH');
    await s.press('Connect').catch(() => undefined);
    await shown(s, 'anna@web-1');
    await s.row('web-1').click();
    return s.shot(name);
  },
  'ssh-connect-advanced': async (s, name) => {
    await s.tall(1100);
    const f = await s.edit('web-1', SHOP, 'Servers');
    await f.locator('#jumpHostEntityId').selectOption({ label: /bastion/ }).catch(async () => f.locator('#jumpHostEntityId').selectOption('e-bastion'));
    await f.locator('#addForward').click();
    await f.locator('#forwardRows input:not([type=checkbox])').first().fill('5432:db.example.com:5432');
    return s.shot(name, { part: await s.section(f, 'advancedConnectionSection'), pad: 6 });
  },
  'host-key-first': async (s, name) => {
    serverSays(s, '192.0.2.11');
    await s.open(SHOP, 'Servers');
    await s.menu('web-2', 'Connect SSH');
    return question()(s, name);
  },
  'host-key-changed': async (s, name) => {
    serverSays(s, '192.0.2.11');
    await s.open(SHOP, 'Servers');
    await s.menu('web-2', 'Connect SSH');
    await s.press('Trust and connect');
    await s.wait(1500);
    await s.run('credSshManager.refresh');
    await s.wait(700);
    serverSays(s, '192.0.2.11');
    await s.menu('web-2', 'Connect SSH');
    return question()(s, name);
  },
  'git-signing-terminal': async (s, name) => {
    await s.open(SHOP, 'Servers');
    await s.menu('deploy key', 'Add to SSH Agent');
    await s.wait(1500);
    await s.menu('deploy key', 'Copy Git Signing Config');
    await s.run('notifications.clearAll');
    await s.run('workbench.action.terminal.new');
    await s.wait(1500);
    await s.run('workbench.action.terminal.paste');
    await s.wait(800);
    if (await s.dialog.isVisible()) await s.press('Paste');
    await shown(s, 'gpg.format');
    return s.shot(name, { part: s.panel });
  },
  'ssh-agent-section': async (s, name) => {
    await s.open(SHOP, 'Servers');
    await s.menu('deploy key', 'Add to SSH Agent');
    await s.wait(1500);
    await s.run('notifications.clearAll');
    await s.side.locator('.monaco-list-row', { hasText: 'SSH Agents' }).first().locator('.monaco-tl-twistie').click();
    await s.wait();
    await s.side.locator('.monaco-list-row', { hasText: 'this window' }).first().locator('.monaco-tl-twistie').click();
    await s.wait(600);
    return s.shot(name, { part: await s.tree(), pad: 4 });
  },
  'connect-in-a-remote-window-message': async (s, name) => {
    await s.run('helpShots.question', 'CredsForDevs runs on this computer (Windows), while this window\'s terminal runs in WSL (Ubuntu).\n\n• The WSL agent relay is switched off, so Ubuntu cannot reach the SSH agent on this computer. Turning it on is what makes this connection possible without the key ever entering the distribution.', 'Set Up the Relay and Connect');
    return question()(s, name);
  },
  'claude-tmux-question': async (s, name) => {
    const says = join(s.dirs.bin, 'ssh-says');
    fs.writeFileSync(says, '\x1b[2J\x1b[H\x1b[3Jcreds: no conversation shop-api in this folder. n = new, r = list of Claude Code, s = shell\n');
    await greenArrow(s, 'shop-api', SHOP, 'Terminals');
    await s.press('Run').catch(() => undefined);
    await shown(s, 'no conversation');
    const size = await s.shot(name, { part: s.panel });
    fs.rmSync(says);
    return size;
  },
  'terminals-restart-notice': async (s, name) => {
    await s.run('helpShots.notice', 'Not started by itself: Terminals / web dev server, Terminals / tests.', 'Run These', 'Always Run These');
    return s.shot(name, { part: s.toast, pad: 14 });
  },
  'ssh-agent-question': async (s, name) => {
    const { signingText } = require('../../out/sshAgentTexts.js');
    const text = signingText({ key: { name: 'deploy key', fingerprint: `SHA256:${crypto.randomBytes(32).toString('base64').replace(/=+$/, '')}` }, purpose: { kind: 'ssh-login', user: 'anna', service: 'ssh-connection' }, asked: new Date(), leftMs: 300_000, offer: { offer: true }, origin: 'none' }, 'shop-api');
    await s.run('helpShots.question', text, 'Allow once', 'Allow for 10 minutes', 'Allow longer…', 'Deny');
    return question()(s, name);
  },
  'wsl-relay-setup': palette('WSL Agent'),
  'wsl-relay-settings': async (s, name) => {
    await s.tall(1150);
    await s.run('workbench.action.openSettings', 'credSshManager.wsl');
    await s.wait(1500);
    const size = await s.shot(name, { part: s.page.locator('.settings-editor').first() });
    await s.page.keyboard.press('Escape');
    return size;
  },
};

module.exports = { SCENES, greenArrow, list, palette, question, shown };
