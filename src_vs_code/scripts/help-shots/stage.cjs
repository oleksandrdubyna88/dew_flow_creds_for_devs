// What a scene may do in the demo editor, in the words of a person: run a command, open a row, fill a form, take a picture.
'use strict';

const fs = require('node:fs');
const { join } = require('node:path');
const { assertNothingPersonal } = require('./editor.cjs');

const SETTLE_MS = 350;

function stage({ app, page, dirs, out, sharp, pin }) {
  let order = 0;
  const wait = (ms = SETTLE_MS) => page.waitForTimeout(ms);
  const side = page.locator('.part.sidebar');
  const row = (name) => side.locator('.monaco-list-row').filter({ has: page.locator('.label-name', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).first();

  /** A command by its id, at once and without the palette; `command` is for a scene that shows or needs the palette. */
  async function run(id, ...args) {
    order += 1;
    const file = join(dirs.orders, String(order).padStart(5, '0'));
    fs.writeFileSync(`${dirs.base}/order.part`, JSON.stringify({ id, args }));
    fs.renameSync(`${dirs.base}/order.part`, file);
    for (let tries = 0; fs.existsSync(file) && tries < 100; tries += 1) await wait(50);
    if (fs.existsSync(file)) {
      fs.rmSync(file, { force: true });
      throw new Error(`the editor did not take the order ${id}`);
    }
    await wait();
  }

  async function command(title) {
    await page.keyboard.press('F1');
    const box = page.locator('.quick-input-widget input.input').first();
    await box.waitFor({ state: 'visible', timeout: 5000 });
    await box.fill(`>${title}`);
    const rows = page.locator('.quick-input-list .monaco-list-row');
    await rows.first().waitFor({ timeout: 5000 });
    await wait(250);
    // The exact command and never the nearest one: the palette guesses, and a guess runs something else.
    const names = await rows.evaluateAll((all) => all.map((one) => one.querySelector('.label-name')?.textContent ?? ''));
    const at = names.indexOf(title);
    if (at < 0) {
      await page.keyboard.press('Escape');
      throw new Error(`no command "${title}"; the palette has: ${names.slice(0, 5).join(' | ')}`);
    }
    await rows.nth(at).click();
    await wait();
  }

  /** A clean screen: no notifications, no open editors, no panel, the product's view in front. */
  async function reset() {
    await tall(780);
    await run('helpShots.tree');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await run('workbench.action.revertAndCloseActiveEditor');
    for (const id of ['workbench.action.closeAllEditors', 'workbench.action.terminal.killAll', 'workbench.action.closePanel', 'credSshManager.clearSearch', 'workbench.view.extension.credSshManager', 'notifications.clearAll']) await run(id);
  }

  async function open(...names) {
    for (const name of names) {
      const at = row(name);
      await at.scrollIntoViewIfNeeded();
      if (await at.getAttribute('aria-expanded') === 'false') {
        await at.locator('.monaco-tl-twistie').click();
        await wait();
      }
    }
  }

  async function menu(name, ...path) {
    await row(name).click({ button: 'right' });
    await wait();
    for (const [at, item] of path.entries()) {
      const found = page.locator('.monaco-menu .action-item:not(.disabled)', { hasText: item }).last();
      if (at === path.length - 1) await found.click(); else await found.hover();
      await wait();
    }
  }

  /** The newest webview's document. */
  async function form() {
    for (let tries = 0; tries < 40; tries += 1) {
      const frames = page.frames().filter((frame) => frame.name() === 'active-frame' || /fake\.html/.test(frame.url()));
      for (const frame of frames.reverse()) {
        if (await frame.evaluate(() => document.body?.innerText.trim().length > 20 && document.visibilityState === 'visible').catch(() => false)) return frame;
      }
      await wait(200);
    }
    throw new Error('no form opened');
  }

  /** `part`: a locator, a box, or nothing for the whole window. `mark`: a locator to draw a frame around. */
  async function boxOf(part, pad = 0) {
    if (part === undefined) return undefined;
    const box = typeof part.boundingBox === 'function' ? await part.boundingBox() : part;
    if (box === null) throw new Error('the part to take a picture of is not on the screen');
    const view = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    const x = Math.max(0, box.x - pad), y = Math.max(0, box.y - pad);
    return { x, y, width: Math.min(view.width - x, box.width + 2 * pad), height: Math.min(view.height - y, box.height + 2 * pad) };
  }

  async function shot(name, { part, pad = 0, allow = [], quality = 72, keepMouse = false } = {}) {
    if (!keepMouse) await page.mouse.move(2, 2);
    await wait();
    await assertNothingPersonal(page, allow);
    const png = await page.screenshot({ clip: await boxOf(part, pad), animations: 'disabled' });
    const file = join(out, `${name}.webp`);
    await sharp(png).webp({ quality, effort: 6 }).toFile(file);
    return fs.statSync(file).size;
  }

  /** An animation: `steps` are actions, a picture after each. `hold` is how long each is shown, in ms. */
  async function film(name, steps, { part, pad = 0, allow = [], quality = 60, width = 900, take } = {}) {
    const clip = await boxOf(part, pad);
    const picture = take ?? (() => page.screenshot({ clip }));
    const frames = [];
    for (const { act, hold = 1200 } of steps) {
      await act?.();
      await wait();
      await assertNothingPersonal(page, allow);
      frames.push({ png: await picture(), hold });
    }
    const pictures = await Promise.all(frames.map(({ png }) => sharp(png).resize({ width }).png().toBuffer()));
    const file = join(out, `${name}.webp`);
    await sharp(pictures[pictures.length - 1]).webp({ quality, effort: 6 }).toFile(join(out, `${name}-still.webp`));
    await sharp(pictures, { join: { animated: true } }).webp({ quality, effort: 6, loop: 0, delay: frames.map(({ hold }) => hold) }).toFile(file);
    return fs.statSync(file).size;
  }

  const dialog = page.locator('.monaco-dialog-box').last();
  const quick = page.locator('.quick-input-widget').first();
  const toast = page.locator('.notification-toast').first();
  const panel = page.locator('.part.panel');
  const button = (label) => dialog.locator('.monaco-button', { hasText: label }).first();

  /** Answers the dialog in front. */
  async function press(label) {
    await button(label).click({ timeout: 8000 });
    await wait();
  }

  /** The smallest box around all the parts. */
  async function around(...parts) {
    const boxes = (await Promise.all(parts.map((part) => part.boundingBox()))).filter((box) => box !== null);
    const x = Math.min(...boxes.map((box) => box.x)), y = Math.min(...boxes.map((box) => box.y));
    return { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y };
  }

  /** The rows of the tree, from its first line to its last, without the empty rest of the side bar. */
  const tree = async () => around(side.locator('.composite.title'), ...await side.locator('.monaco-list-row').all());

  /** The form of an entry. */
  async function edit(name, ...folders) {
    await open(...folders);
    await menu(name, 'Edit');
    await wait(900);
    return form();
  }

  /** A section of a form, at the top of the page. */
  async function section(frame, id) {
    const part = frame.locator(`#${id}`);
    // Below the bar with Save, which stays at the top of the page.
    await part.evaluate((element) => { element.scrollIntoView({ block: 'start' }); window.scrollBy(0, -70); });
    await wait();
    return part;
  }

  /** The window of this height: a long part of a form does not fit in the usual one. */
  async function tall(height) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size.width, size.height), { width: 1180, height });
    await wait(500);
  }

  /** The side bar this much wider, for rows with long words. */
  async function wider(pixels) {
    const at = await side.boundingBox(), x = at.x + at.width, y = at.y + at.height - 120;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + pixels, y, { steps: 6 });
    await page.mouse.up();
    await wait();
  }

  /** What a person types into the box or the list in front. */
  async function type(text, end) {
    await page.keyboard.type(text);
    if (end !== undefined) await page.keyboard.press(end);
    await wait();
  }

  return { app, around, button, command, dialog, edit, panel, press, quick, section, tall, toast, tree, type, sharp, wider, dirs, film, form, menu, open, page, pin, reset, row, run, shot, side, wait };
}

module.exports = { stage };
