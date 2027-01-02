// The start and the entries: one scene for each picture. See `stage.cjs` for the words.
'use strict';

const fs = require('node:fs');
const { join } = require('node:path');
const { list, palette } = require('./scenes-terminals.cjs');

const SHOP = 'Online shop';
const CLOUD = 'Cloud accounts';

/** The open menu of a row, with the row itself. */
async function rowMenu(s, name, row) {
  const at = await row.boundingBox(), side = await s.side.boundingBox();
  // At the end of the row, so the menu opens beside the tree; but not on a button of the row, which has no menu.
  await row.hover();
  const buttons = await Promise.all((await row.locator('.action-label').all()).map((one) => one.boundingBox()));
  const end = Math.min(at.x + at.width - 14, ...buttons.filter((box) => box !== null).map((box) => box.x - 6));
  await row.click({ button: 'right', position: { x: end - at.x, y: 11 } });
  await s.wait();
  const menu = await s.page.locator('.monaco-menu').last().boundingBox();
  const top = Math.max(side.y + 35, Math.min(at.y, menu.y) - 3 * at.height), bottom = Math.max(at.y + 4 * at.height, menu.y + menu.height + 10);
  const size = await s.shot(name, { part: { x: side.x, y: top, width: menu.x + menu.width + 10 - side.x, height: bottom - top }, keepMouse: true });
  await s.page.keyboard.press('Escape');
  return size;
}

/** The page of an entry: a click opens it. */
async function view(s, name, ...folders) {
  await s.open(...folders);
  await s.row(name).click();
  await s.wait(900);
  return s.form();
}

/** From the top of one part of a page to the end of another. */
async function between(s, frame, first, last, { top = 22, side = 10, bottom = 6 } = {}) {
  await frame.locator(first).first().evaluate((element) => { element.scrollIntoView({ block: 'start' }); window.scrollBy(0, -90); });
  await s.wait();
  const box = await s.around(frame.locator(first).first(), frame.locator(last).first());
  return { x: box.x - side, y: box.y - top, width: box.width + 2 * side, height: box.height + top + bottom };
}

const SCENES = {
  'getting-started-empty-view': { world: 'empty', act: async (s, name) => s.shot(name, { part: { ...await s.side.boundingBox(), height: 350 } }) },
  'getting-started-first-entry': { world: 'start', act: async (s, name) => {
    await s.row('passwords').click({ button: 'right' });
    await s.wait();
    await s.page.locator('.monaco-menu .action-item', { hasText: 'Add Entity' }).last().click();
    await s.wait(900);
    const f = await s.form();
    await f.locator('#name').fill('Mail service');
    await f.locator('#login').fill('anna@example.com');
    await f.locator('#password').fill('sunny-Lemon-42-River');
    return s.shot(name);
  } },
  'basics-view-entry': async (s, name) => { await view(s, 'web-1', SHOP, 'Servers'); return s.shot(name); },
  'clipboard-notice': async (s, name) => {
    await s.open(SHOP, 'Servers');
    await s.menu('web-1', 'Copy Password');
    await s.toast.waitFor();
    return s.shot(name);
  },
  'commands-and-keys-palette': palette('CredsForDevs: '),
  'organise-folder-type': async (s, name) => {
    await s.menu('anna@example.com', 'Add Folder');
    await s.quick.waitFor();
    await s.type('Warehouse', 'Enter');
    return list(s, name);
  },
  'organise-folder-colour': async (s, name) => { await s.edit('Servers', SHOP); return s.shot(name); },
  'project-folders-tree': async (s, name) => {
    await s.menu('anna@example.com', 'Add Folder');
    await s.quick.waitFor();
    await s.type('Warehouse', 'Enter');
    await s.type('Project', 'Enter');
    await s.wait(1200);
    await s.open('Warehouse');
    return s.shot(name, { part: await s.tree(), pad: 4 });
  },
  'filters-tree': async (s, name) => {
    await s.open(SHOP, 'Servers', 'Databases', 'Terminals');
    const typed = (text) => async () => { await s.page.keyboard.type(text, { delay: 60 }); await s.wait(600); };
    return s.film(name, [
      { act: async () => { await s.run('credSshManager.search'); await s.quick.waitFor(); }, hold: 1200 },
      { act: typed('w'), hold: 500 }, { act: typed('e'), hold: 500 }, { act: typed('b'), hold: 1600 },
      { act: typed(' mcp:usable'), hold: 2200 },
      { act: async () => { await s.page.keyboard.press('Enter'); await s.wait(600); }, hold: 3000 },
    ], { part: { x: 0, y: 0, width: 900, height: 560 } });
  },
  'versions-rows': async (s, name) => {
    await s.open(SHOP, 'Databases');
    await s.open('orders');
    await s.wider(150);
    const old = s.side.locator('.monaco-list-row', { hasText: 'previous version' }).first();
    return rowMenu(s, name, old);
  },
  'trash-delete-question': async (s, name) => {
    await s.open(SHOP, 'Servers');
    await s.menu('web-2', 'Delete');
    await s.dialog.waitFor();
    const size = await s.shot(name);
    await s.page.keyboard.press('Escape');
    return size;
  },
  'trash-row-menu': async (s, name) => { await s.open('Trash'); return rowMenu(s, name, s.row('Trash')); },
  'files-and-notes-viewer': async (s, name) => { const f = await view(s, 'Mail service', CLOUD); await s.tall(1000); await f.locator('#additionalGroup').evaluate((element) => element.scrollIntoView({ block: 'end' })).catch(() => undefined); return s.shot(name); },
  'generator-form': async (s, name) => {
    await s.tall(1000);
    const f = await s.edit('Mail service', CLOUD);
    await f.locator('#genPassword').click();
    await s.wait(700);
    if (await f.locator('#password').getAttribute('type') === 'password') await f.locator('#revealPassword').click();
    const box = await between(s, f, '#password', '#genHint');
    return s.shot(name, { part: { ...box, width: Math.max(box.width, 680) } });
  },
  'woven-password-form': async (s, name) => {
    await s.tall(1150);
    const f = await s.edit('Mail service', CLOUD);
    await f.locator('#weavePassword').check();
    await s.wait(700);
    return s.shot(name, { part: await between(s, f, '#weavePassword', '#weaveControls', { top: 8, side: 14, bottom: 10 }) });
  },
  'databases-form': async (s, name) => {
    await s.tall(1100);
    const f = await s.edit('orders', SHOP, 'Databases');
    return s.shot(name, { part: await between(s, f, '#dbType', '#dbPassword', { bottom: 20 }) });
  },
  'agent-cloud-storage-form': async (s, name) => {
    await s.tall(1100);
    const f = await s.edit('shop reports', SHOP, 'Databases');
    return s.shot(name, { part: await between(s, f, '#dbType', '#cloudReach', { bottom: 14 }) });
  },
  'databases-menu': async (s, name) => { await s.open(SHOP, 'Databases'); return rowMenu(s, name, s.row('orders')); },
  'vpn-row': async (s, name) => { await s.open('Office'); return rowMenu(s, name, s.row('office VPN')); },
  'config-entities-fields': async (s, name) => {
    await s.tall(1000);
    const f = await s.edit('shop api settings', SHOP, 'Configs');
    await f.locator('#configTabFields').click();
    await s.wait(500);
    return s.shot(name, { part: await between(s, f, '#configFormat', '#configFieldRows', { bottom: 3 }) });
  },
  'config-entities-code': async (s, name) => {
    await s.open(SHOP, 'Configs');
    await s.tall(1150);
    const f = await view(s, 'shop api settings', SHOP, 'Configs');
    const at = f.locator('text=Read this from code').first();
    await at.evaluate((element) => { element.scrollIntoView({ block: 'start' }); window.scrollBy(0, -20); });
    await s.wait(500);
    const box = await f.locator('fieldset', { hasText: 'Read this from code' }).last().boundingBox();
    return s.shot(name, { part: box, pad: 8 });
  },
  'payment-instruments-viewer': async (s, name) => { await view(s, 'company card', 'Office'); return s.shot(name); },
  'payment-instruments-form': async (s, name) => {
    await s.tall(1400);
    const f = await s.edit('company card', 'Office');
    await f.locator('#mixCardPin').check();
    await s.wait(700);
    await f.locator('#paymentForm').evaluate((element) => { element.scrollIntoView({ block: 'start' }); window.scrollBy(0, -90); });
    return s.shot(name, { part: await between(s, f, '#paymentForm', '#mixCardPin', { top: 30, side: 16, bottom: 14 }), pad: 0 });
  },
  'totp-viewer': async (s, name) => { await view(s, 'AWS console', CLOUD); return s.shot(name); },
  'ephemeral-row': async (s, name) => { await s.open('Office'); return rowMenu(s, name, s.row('guest Wi-Fi')); },
  'health-report': async (s, name) => {
    await s.run('credSshManager.healthReport');
    await s.wait(1500);
    if (await s.dialog.isVisible()) await s.page.keyboard.press('Enter');
    await s.wait(1200);
    return s.shot(name);
  },
  'secret-scan-found': async (s, name) => {
    fs.writeFileSync(join(s.dirs.project, 'deploy-log.txt'), 'deploy started\ncopy files to web-1\nrestart the shop\nlogin with plain-Tulip-19-Cloud\ndone in 14 s\n');
    await s.run('helpShots.file', join(s.dirs.project, 'deploy-log.txt'));
    await s.wait(900);
    await s.run('credSshManager.scanDocument');
    await s.wait(1200);
    return s.shot(name);
  },
  'settings-list-page': async (s, name) => {
    await s.run('workbench.action.openSettings', 'credSshManager');
    await s.wait(2500);
    return s.shot(name, { part: s.page.locator('.settings-editor').first(), pad: 4 });
  },
};

module.exports = { SCENES, rowMenu, view };
