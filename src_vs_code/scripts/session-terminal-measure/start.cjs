#!/usr/bin/env node
'use strict';
// The one command that starts the session-terminal measures (S0 of todo/PLAN_open_terminal_attaches_a_session.md; see RUNBOOK.md):
//
//   node start.cjs [--target NAME] [--remote-wsl Ubuntu]
//
// It copies the tool into a fresh run folder under ./out/, writes a config, opens ONE new editor window with the tool as a development extension,
// and waits until the draft says the run is finished. The draft is ./out/<run>/results-<label>.md.
// Nothing is installed and nothing outside ./out/ is written. No creds program is started and no secret or creds key is read: the only host the
// tool names is the --target the owner gives, and ssh runs with BatchMode, so it never asks for a password.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { HELP, PROBE_CONFIG, editorArgs, editorCommand, manifestFor, parseArgs } = require('./measure.cjs');

const FILES = ['measure.cjs', 'driver.cjs'];
const DEFAULT_WINDOWS_SSH = String.raw`C:\Windows\System32\OpenSSH\ssh.exe`;
/** Waits `ms`, or less: when `signal` is aborted the wait ends at once and its timer is cleared. */
const sleep = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

/** The label of the run: the one given, `wsl-ui` for the route from Windows, `wsl-inside` for the route from a WSL shell, else by this system. */
function labelOf(options) {
  if (options.label !== undefined) { return options.label; }
  if (options.remoteWsl !== undefined) { return 'wsl-ui'; }
  if (process.env.WSL_DISTRO_NAME !== undefined) { return 'wsl-inside'; }
  return process.platform === 'win32' ? 'windows' : process.platform;
}

/** The ssh program for the rows that name one: the one given, or the built-in Windows client when it is there. Never a bare name. */
function sshProgramOf(options, exists) {
  if (options.ssh !== undefined) { return options.ssh; }
  return process.platform === 'win32' && exists(DEFAULT_WINDOWS_SSH) ? DEFAULT_WINDOWS_SSH : undefined;
}

/** Writes the run folder: the extension, the two modules, the config, and the folder with a space that cases m3 use. Returns the config. */
function prepare(options, here, stamp) {
  const runDir = path.resolve(options.out ?? path.join(here, 'out'), `run-${stamp}`);
  const extDir = path.join(runDir, 'ext');
  const spaceDir = path.join(runDir, 'space dir');
  for (const dir of [extDir, spaceDir, path.join(runDir, 'workspace')]) { fs.mkdirSync(dir, { recursive: true }); }
  fs.copyFileSync(path.join(here, 'ext', 'extension.cjs'), path.join(extDir, 'extension.cjs'));
  for (const name of FILES) { fs.copyFileSync(path.join(here, name), path.join(extDir, name)); }
  fs.copyFileSync(path.join(here, 'args-check.cjs'), path.join(spaceDir, 'args-check.cjs'));
  fs.writeFileSync(path.join(spaceDir, 'ssh config'), PROBE_CONFIG);
  fs.writeFileSync(path.join(extDir, 'package.json'), JSON.stringify(manifestFor(options.remoteWsl === undefined ? 'default' : 'ui'), null, 2));
  const label = labelOf(options);
  const config = { label, runDir, outBase: path.join(runDir, `results-${label}`), target: options.target, sshProgram: sshProgramOf(options, fs.existsSync), nodeProgram: process.execPath, spaceDir };
  fs.writeFileSync(path.join(extDir, 'config.json'), JSON.stringify(config, null, 2));
  return { config, extDir, runDir };
}

/** Waits until the draft says it is finished, at most `minutes`; `false` at once when `signal` is aborted (the editor could not be started). */
async function waitForDraft(config, minutes, signal) {
  const deadline = Date.now() + minutes * 60_000;
  while (Date.now() < deadline && signal?.aborted !== true) {
    await sleep(2000, signal);
    try {
      if (JSON.parse(fs.readFileSync(`${config.outBase}.json`, 'utf8')).finishedAt !== undefined) { return true; }
    } catch { /* not written yet, or being written */ }
  }
  return false;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help === true) { console.log(HELP); return; }
  const stamp = new Date().toISOString().replaceAll(/[:.]/gu, '-');
  const { config, extDir, runDir } = prepare(options, __dirname, stamp);
  console.log(`Run folder: ${runDir}\nDraft: ${config.outBase}.md`);
  if (options.prepareOnly === true) { return; }
  const { target, args } = editorCommand(options, editorArgs(options, extDir, path.join(runDir, 'workspace')), process.env, fs.existsSync, process.platform);
  const child = spawn(target, args, { stdio: 'ignore', shell: false, windowsHide: false, detached: true });
  const stop = new AbortController();
  child.on('error', (reason) => { console.error(`Could not start the editor (${target}): ${reason.code ?? reason.message}. Give its path with --code.`); process.exitCode = 1; stop.abort(); });
  child.unref();
  console.log('The editor window opens now. Follow the messages in that window (RUNBOOK.md). This command waits until the run is finished (at most 30 minutes).');
  const finished = await waitForDraft(config, 30, stop.signal);
  if (stop.signal.aborted) { return; }
  console.log(finished ? `Finished. Draft: ${config.outBase}.md` : `The run is not finished after 30 minutes. The draft so far: ${config.outBase}.md`);
}

if (require.main === module) {
  main().catch((reason) => { console.error(reason instanceof Error ? reason.message : String(reason)); process.exitCode = 1; });
}

module.exports = { labelOf, prepare, sshProgramOf };
