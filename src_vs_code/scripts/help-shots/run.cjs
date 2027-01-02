// Takes the pictures of the help (#610) and writes them to media/help. Linux only; nothing of it ships.
//
//   npm run help:shots                     all of them
//   npm run help:shots -- basics-view-entry these only (the file names of helpPictures.ts)
//
// It needs `playwright-core` and `sharp`, which are not dependencies of this package: install them in any folder and name its node_modules
// in NODE_PATH. HELP_SHOTS_OUT writes the pictures somewhere else, HELP_SHOTS_FORBIDDEN adds words (a comma between them) that may never
// be on a picture, CREDS_HOST_VSCODE names a VS Code that is already there,
// HELP_SHOTS_ERRORS a folder for the screen of a scene that failed (look at it before you show it to anybody).
'use strict';

const fs = require('node:fs');
const { join } = require('node:path');
const { open } = require('./editor.cjs');
const { SCENES } = require('./scenes.cjs');
const { stage } = require('./stage.cjs');
const { PIN } = require('./seed.cjs');

const OUT = process.env.HELP_SHOTS_OUT ?? join(__dirname, '..', '..', 'media', 'help');

/** The everyday state: unlocked, and synced once to the folder of the demo. */
async function begin(s, world) {
  await s.wait(2500);
  await s.reset();
  if (world === 'empty' || world === 'start') return;
  await s.run('credSshManager.unlockWithSecurityKey');
  await s.button('Unlock').click();
  await s.wait(700);
  await s.wider(60);
}

/** The picture that an entry of the made-up vault holds: drawn here, with made-up text. */
const drawn = async (sharp) => (await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="420" height="180"><rect width="420" height="180" rx="10" fill="#f4f6fb"/><rect width="420" height="40" rx="10" fill="#3f6fd8"/><text x="18" y="27" font-family="sans-serif" font-size="18" fill="#fff">Mail service - set up</text><text x="18" y="84" font-family="sans-serif" font-size="16" fill="#333">1. Open the settings</text><text x="18" y="116" font-family="sans-serif" font-size="16" fill="#333">2. Choose "App passwords"</text><text x="18" y="148" font-family="sans-serif" font-size="16" fill="#333">3. Add "shop-mailer"</text></svg>')).png().toBuffer()).toString('base64');

/** An editor that went away sometimes never answers; a scene is not waited for longer than this. */
const SCENE_MS = 45_000;
const inTime = (work) => {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('the scene took too long')), SCENE_MS); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
};

/** Takes the scenes in one editor; answers what failed and, when the editor went away on the way, what is left for a new one. */
async function inOneEditor(world, scenes, tools) {
  const editor = await open({ playwright: tools.playwright, world, picture: await drawn(tools.sharp) });
  const s = stage({ ...editor, out: OUT, sharp: tools.sharp, pin: PIN });
  const failed = [];
  try {
    await begin(s, world);
    for (const [at, [name, { act }]] of scenes.entries()) {
      try {
        const size = await inTime(s.reset().then(() => act(s, name)));
        console.log(`${name}: ${Math.round(size / 1024)} KB`);
      } catch (error) {
        if (/exited|has been closed|too long/.test(error.message) && at > 0) return { failed, left: scenes.slice(at) };
        failed.push(name);
        console.error(`${name}: FAILED: ${error.message.split('\n')[0]}`);
        // Only where it was asked for: the screen may have been refused for what is on it, so it must not land among the pictures.
        if (process.env.HELP_SHOTS_ERRORS) await s.page.screenshot({ path: join(process.env.HELP_SHOTS_ERRORS, `${name}-failed.png`) }).catch(() => undefined);
      }
    }
  } finally {
    await editor.close();
  }
  return { failed, left: [] };
}

async function scenesOf(world, scenes, tools) {
  const failed = [];
  for (let left = scenes; left.length > 0;) {
    const done = await inOneEditor(world, left, tools);
    failed.push(...done.failed);
    left = done.left;
  }
  return failed;
}

async function main(asked) {
  const tools = { playwright: require('playwright-core'), sharp: require('sharp') };
  fs.mkdirSync(OUT, { recursive: true });
  const unknown = asked.filter((name) => !(name in SCENES));
  if (unknown.length > 0) throw new Error(`no such scene: ${unknown.join(', ')}. The names are the file names of helpPictures.ts.`);
  const chosen = Object.entries(SCENES).filter(([name]) => asked.length === 0 || asked.includes(name));
  const failed = [];
  for (const world of new Set(chosen.map(([, scene]) => scene.world))) {
    failed.push(...await scenesOf(world, chosen.filter(([, scene]) => scene.world === world), tools));
  }
  return failed;
}

main(process.argv.slice(2)).then((failed) => { process.exitCode = failed.length === 0 ? 0 : 1; }, (error) => { console.error(error); process.exitCode = 1; });
