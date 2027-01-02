// Agents, the terminal CLI and the bridges: one scene for each picture.
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const { join } = require('node:path');
const { list, palette, question, shown } = require('./scenes-terminals.cjs');

const SHOP = 'Online shop';

/** Gives an entry its name in the terminal, as a person does; once in each editor, because a new one begins without names. */
const namedIn = new WeakMap();
async function nameIt(s, entry, cliName, ...folders) {
  const named = namedIn.get(s) ?? new Set();
  if (named.has(entry)) return;
  namedIn.set(s, named.add(entry));
  await s.open(...folders);
  await s.menu(entry, 'Enable CLI Access');
  await s.quick.waitFor();
  await s.page.keyboard.press('Control+A');
  await s.type(cliName, 'Enter');
  await s.wait(700);
}

/** A terminal of the demo with the real `creds` in front of it. */
async function terminal(s, ...lines) {
  const real = process.env.HELP_SHOTS_CREDS;
  if (real === undefined) throw new Error('HELP_SHOTS_CREDS names the creds program');
  fs.copyFileSync(real, join(s.dirs.bin, 'creds'));
  await s.run('workbench.action.terminal.new');
  await s.wait(1800);
  await s.type(`export CREDS_ENDPOINT_DIR=$(dirname $(ls ${s.dirs.userData}/User/globalStorage/*/*/*.json | grep -m1 endpoint)) PS1='$ '; clear`, 'Enter');
  for (const line of lines) { await s.type(line.text, line.run === false ? undefined : 'Enter'); await s.wait(1200); }
}

const auditLines = (now) => {
  const { formatAuditLine } = require('../../out/agentAuditLog.js');
  const row = (minutes, entityName, action, outcome, detail) => formatAuditLine({ at: new Date(now - minutes * 60_000), grant: 'mcp', entityName, action, outcome, detail, via: 'mcp', caller: 'Claude Code · session shop-api' });
  return [row(42, 'web-1', 'exec', 'exit 0', 'uptime'), row(37, 'orders', 'query', 'exit 0', 'SELECT count(*) FROM orders'), row(31, 'web-2', 'exec', 'denied', 'rm -rf /var/log/shop'), row(18, 'catalog', 'rotate', 'rotated', 'new password, 32 characters'), row(6, 'mail token', 'create', 'created with agent secret', 'agent-supplied secret')].join('\n');
};

const SCENES = {
  'share-with-agent-menu': async (s, name) => {
    await s.open(SHOP, 'Servers');
    await s.row('web-1').click({ button: 'right' });
    await s.wait();
    const item = s.page.locator('.monaco-menu .action-item', { hasText: 'Share with Claude Code' }).last();
    await item.hover();
    const menu = s.page.locator('.monaco-menu').last();
    const size = await s.shot(name, { part: await s.around(s.row('web-1'), menu), pad: 10, keepMouse: true });
    await s.page.keyboard.press('Escape');
    return size;
  },
  'agent-questions-dialog': async (s, name) => {
    await nameIt(s, 'web-1', 'web-1', SHOP, 'Servers');
    await terminal(s, { text: 'creds ssh web-1 -- uname -a' });
    return question()(s, name);
  },
  'agent-questions-setting': async (s, name) => {
    await s.tall(1000);
    const f = await s.edit('orders', SHOP, 'Databases');
    await s.section(f, 'mcpSection');
    const radios = f.locator('#mcpSection input[type=radio]');
    await radios.last().evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await s.wait();
    const all = await f.locator('#mcpSection').boundingBox(), first = await radios.first().boundingBox(), last = await radios.last().boundingBox();
    return s.shot(name, { part: { ...all, y: first.y - 40, height: last.y - first.y + 88 }, pad: 2 });
  },
  'agents-mcp-switches': async (s, name) => {
    await s.tall(1150);
    const f = await s.edit('web-1', SHOP, 'Servers');
    await s.section(f, 'mcpSection');
    const all = await f.locator('#mcpSection').boundingBox(), first = await f.locator('#mcpSection input[type=radio]').first().boundingBox();
    return s.shot(name, { part: { ...all, height: first.y - all.y - 40 }, pad: 6 });
  },
  'agents-mcp-pentagon': async (s, name) => {
    await s.open(SHOP, 'Servers');
    return s.shot(name, { part: await s.around(s.row('Servers'), s.row('bastion'), s.row('deploy key'), s.row('web-1'), s.row('web-2')), pad: 4, quality: 85 });
  },
  'agent-databases-settings': async (s, name) => {
    await s.run('credSshManager.openSettings');
    const f = await s.form();
    await f.getByText('Accept Self Signed Database Certificates').first().scrollIntoViewIfNeeded().catch(() => undefined);
    return s.shot(name, { part: s.page.locator('.part.editor') });
  },
  'agent-databases-container': palette('Prepare Database'),
  'cli-name': async (s, name) => { await s.open(SHOP, 'Servers'); await s.menu('web-2', 'Enable CLI Access'); return list(s, name); },
  'cli-run': async (s, name) => {
    await nameIt(s, 'web-1', 'web-1', SHOP, 'Servers');
    await nameIt(s, 'api logs', 'api-logs', SHOP, 'Terminals');
    await s.run('notifications.clearAll');
    await terminal(s, { text: 'creds ls' }, { text: 'creds ssh web-1 -- uname -a', run: false });
    await shown(s, 'api-logs');
    return s.shot(name, { part: s.panel });
  },
  'cli-in-wsl-terminal': async (s, name) => { await nameIt(s, 'web-1', 'web-1', SHOP, 'Servers'); await nameIt(s, 'api logs', 'api-logs', SHOP, 'Terminals'); await s.run('notifications.clearAll'); await terminal(s, { text: 'creds ls' }); await shown(s, 'web-1'); return s.shot(name, { part: s.panel }); },
  'cli-reference-help': async (s, name) => {
    await terminal(s, { text: 'creds --help' });
    await s.run('workbench.action.toggleMaximizedPanel');
    await s.type('clear; creds --help | head -32', 'Enter');
    await s.wait(900);
    const size = await s.shot(name, { part: s.panel });
    await s.run('workbench.action.toggleMaximizedPanel');
    return size;
  },
  'install-menu-open': async (s, name) => {
    await s.side.locator('.composite.title [aria-label*="More Actions"]').first().click();
    await s.wait();
    await s.page.locator('.monaco-menu .action-item', { hasText: 'Install...' }).last().hover();
    await s.wait(700);
    const size = await s.shot(name, { part: await s.around(...await s.page.locator('.monaco-menu').all()), pad: 16, keepMouse: true });
    await s.page.keyboard.press('Escape');
    await s.page.keyboard.press('Escape');
    return size;
  },
  'install-menu-machines': async (s, name) => { await s.run('credSshManager.copyInstallCommand'); return list(s, name); },
  'mcp-in-wsl-choice': async (s, name) => {
    await s.run('helpShots.pick', 'Where does the agent run?', [{ label: 'This machine (Windows)' }, { label: 'Inside WSL — Ubuntu' }]);
    return list(s, name);
  },
  'mcp-logs-page': async (s, name) => {
    const now = Date.now(), day = new Date(now).toISOString().slice(0, 10);
    const folder = join(s.dirs.userData, 'User', 'globalStorage', 'remsoftdev.creds-for-devs', 'logs', day);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(join(folder, 'agent-00-00-01-1.log'), `${auditLines(now)}\n`);
    await s.run('credSshManager.showMcpLog');
    await s.form();
    await s.wait(600);
    return s.shot(name, { part: { ...await s.page.locator('.part.editor').boundingBox(), height: 352 } });
  },
  'remote-bridge-pick': async (s, name) => {
    await s.open(SHOP, 'Servers');
    await s.menu('bastion', 'Open Remote Bridge');
    await s.quick.waitFor();
    await s.wait(700);
    for (const entry of ['web-1', 'orders']) await s.quick.locator('.monaco-list-row', { hasText: entry }).first().click();
    return list(s, name);
  },
  'agent-surface-create': async (s, name) => {
    const endpoints = join(s.dirs.userData, 'User', 'globalStorage', 'remsoftdev.creds-for-devs', 'endpoints');
    const client = spawn(process.env.HELP_SHOTS_CREDS_MCP, [], { cwd: s.dirs.project, env: { HOME: s.dirs.home, PATH: '/usr/bin:/bin', CREDS_ENDPOINT_DIR: endpoints, CREDS_RELAYED_FROM_WSL: '1' }, stdio: ['pipe', 'pipe', 'ignore'] });
    let said = '';
    client.stdout.on('data', (chunk) => { said += chunk; });
    const say = (id, method, params) => client.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...(id === undefined ? {} : { id }), method, params })}\n`);
    say(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Claude Code', version: '2.1' } });
    await s.wait(800);
    say(undefined, 'notifications/initialized');
    say(2, 'tools/call', { name: 'creds_create', arguments: { folder: 'Terminals', kind: 'terminal', name: 'restart worker', fields: { command: 'docker restart worker' } } });
    try { return await question()(s, name); } catch (error) { throw new Error(`${said.split('\n').slice(1).join(' ').slice(0, 300)} ${error.message}`); } finally { client.kill(); }
  },
  'remote-bridge-section': async (s, name) => {
    await s.run('helpShots.tree', [
      { label: 'Bridges', icon: 'plug', description: '🟢 2 held, 1 open', rows: [{ label: 'bastion', checked: true, description: '🟢 open · this window' }, { label: 'web-2', checked: true, description: 'waiting · another window' }] },
      { label: 'SSH Agents', icon: 'key', description: 'none' },
      { label: 'anna@example.com', icon: 'account', description: 'microsoft', rows: [{ label: 'Online shop', icon: 'folder', rows: [] }] },
    ]);
    return s.shot(name, { part: await s.tree(), pad: 4 });
  },
  'messages-for-ai-search': async (s, name) => {
    await s.run('credSshManager.help');
    const f = await s.form();
    await f.locator('input[type=search], #search').first().fill('has not been run on this machine yet');
    await s.wait(600);
    return s.shot(name, { part: s.page.locator('.part.editor') });
  },
};

module.exports = { SCENES, nameIt, terminal };
