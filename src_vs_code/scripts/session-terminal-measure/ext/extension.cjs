'use strict';
// The thin extension that runs the session-terminal measures inside an extension host. start.cjs copies it with driver.cjs, measure.cjs and a config.json
// into a run folder and loads it with --extensionDevelopmentPath. It does nothing without config.json. It starts no creds program and reads no secret.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vscode = require('vscode');
const { draftJson, render, restoredRefusal } = require('./measure.cjs');
const { recordRestored, runMeasure } = require('./driver.cjs');

let running = false;
let autoTimer;
let context;

function loadConfig() {
  const file = path.join(__dirname, 'config.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined;
}

/** The draft names no user and no host: the home folder is `~`, the user name and the host name are taken out of the text. */
const who = () => ({ home: os.homedir(), user: os.userInfo().username, hostname: os.hostname() });

function saver(config, results) {
  return async () => {
    fs.writeFileSync(`${config.outBase}.json`, draftJson(results, who()));
    fs.writeFileSync(`${config.outBase}.md`, render(results, who()));
  };
}

const ui = {
  tell: (text) => { void vscode.window.showInformationMessage(text); },
  choose: async (question, options) => vscode.window.showQuickPick(options, { placeHolder: question, ignoreFocusOut: true }),
};

async function run() {
  const config = loadConfig();
  if (running || config === undefined) {
    if (config === undefined) { void vscode.window.showWarningMessage('creds session measure: no config.json beside the extension. Start it with start.cjs.'); }
    return;
  }
  running = true;
  const results = { label: config.label, startedAt: new Date().toISOString(), host: {}, cases: [], m5: {}, notes: [] };
  try {
    await runMeasure({ vscode, ui, config, results, collection: context.environmentVariableCollection, pid: process.pid, extensionKind: context.extension.extensionKind, save: saver(config, results) });
    void vscode.window.showInformationMessage(`Creds session measure finished. Draft: ${config.outBase}.md`);
  } catch (reason) {
    results.notes.push(`stopped: ${reason instanceof Error ? reason.message : String(reason)}`);
    results.finishedAt = new Date().toISOString();
    await saver(config, results)();
    void vscode.window.showErrorMessage('Creds session measure stopped. The draft so far was saved.');
  } finally {
    running = false;
  }
}

/** After "Reload Window": adds one row to the saved draft. */
async function restored() {
  const config = loadConfig();
  if (config === undefined || !fs.existsSync(`${config.outBase}.json`)) {
    void vscode.window.showWarningMessage('creds session measure: there is no draft of a finished run yet.');
    return;
  }
  const results = JSON.parse(fs.readFileSync(`${config.outBase}.json`, 'utf8'));
  const why = restoredRefusal(results, running);
  if (why !== undefined) {
    void vscode.window.showWarningMessage(`creds session measure: ${why}`);
    return;
  }
  // The same lock as the run's: while this question is open no run starts, so no draft is saved over the rows this one adds.
  running = true;
  try {
    await recordRestored({ ui, save: saver(config, results) }, results);
  } finally {
    running = false;
  }
}

/** The run that starts by itself, once. A window that was reloaded after a run has a draft already: it starts nothing and says so. */
async function auto() {
  const config = loadConfig();
  if (config !== undefined && fs.existsSync(`${config.outBase}.json`)) {
    void vscode.window.showInformationMessage('Creds session measure: this run folder already has a draft, so nothing starts by itself. Run the command "creds session measure: record the restored terminals" to answer the last question.');
    return;
  }
  await run();
}

function activate(extensionContext) {
  context = extensionContext;
  extensionContext.subscriptions.push(vscode.commands.registerCommand('credsSessionMeasure.run', run), vscode.commands.registerCommand('credsSessionMeasure.restored', restored));
  autoTimer = setTimeout(() => { void auto(); }, 4000);
}

function deactivate() {
  clearTimeout(autoTimer);
}

module.exports = { activate, deactivate };
