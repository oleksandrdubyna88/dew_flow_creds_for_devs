'use strict';
// The measures of S0 (rows M2 to M5 of todo/PLAN_open_terminal_attaches_a_session.md), with the editor and the person passed in, so a unit test
// runs this file against a fake editor. It opens terminals whose OWN process is a program (ssh, or node for the argument check), watches the close
// event, and asks the person only what a program cannot see. It starts no creds program and reads no secret: the only text it reads back from a
// terminal is the number of the window, and only whether it equals that number is kept.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ARG_SAMPLES, MARKER_COMMAND, SEEN_OPTIONS, argMismatches, buildCases, exitReasonName, markerMatches, newResults } = require('./measure.cjs');

const CASE_WAIT_MS = 20_000;
const INTEGRATION_WAIT_MS = 20_000;
const READ_WAIT_MS = 10_000;
const YES_NO = Object.freeze(['Yes', 'No', 'I cannot tell']);

/** The default seams: real time, and the file system. A test passes fakes. */
const realClock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) };

/** The value of `promise`, or `'timeout'` after `ms`. */
async function within(promise, ms, clock) {
  return Promise.race([promise, clock.sleep(ms).then(() => 'timeout')]);
}

/** The facts of the host that the draft names. No user name, no host name. */
function hostFacts(vscode, config, extensionKind) {
  return {
    'VS Code version': vscode.version,
    'remote name (env.remoteName)': vscode.env.remoteName ?? '(none: a local window)',
    'extension host platform': `${process.platform} ${process.arch}`,
    'extension host OS release': os.release(),
    'extension kind seen': extensionKind ?? 'unknown',
    'ssh program for the rows that name one': config.sshProgram ?? '(none found)',
    'node program for the argument check': config.nodeProgram ?? '(none)',
    'target named by the owner': config.target ?? '(none: the exit 0 and exit 1 rows say "needs a host")',
    'date (UTC)': new Date().toISOString(),
  };
}

/** What the terminal API says about a terminal that stayed: its exit status, or undefined while it has none. */
function statusOf(terminal) {
  const status = terminal.exitStatus;
  return status === undefined ? undefined : { code: status.code, reason: exitReasonName(status.reason) };
}

/** Opens `c` as a terminal and waits for it to close. The close event, its exit status and the time are what the draft keeps. */
async function runCase(deps, c) {
  const { vscode, clock } = deps;
  const record = { ...c };
  const name = `creds-measure ${c.id}`;
  let terminal;
  const started = clock.now();
  const closed = new Promise((resolve) => {
    deps.closeListeners.push((one) => {
      if (terminal !== undefined && one === terminal) { resolve({ code: one.exitStatus?.code, reason: exitReasonName(one.exitStatus?.reason), ms: clock.now() - started }); }
    });
  });
  try {
    terminal = vscode.window.createTerminal({ name, shellPath: c.shellPath, shellArgs: c.shellArgs });
  } catch (reason) {
    return { ...record, createError: reason instanceof Error ? reason.message : String(reason) };
  }
  terminal.show(true);
  const outcome = await within(closed, CASE_WAIT_MS, clock);
  if (outcome === 'timeout') {
    Object.assign(record, { closed: false, waitedMs: CASE_WAIT_MS, exitStatusSeen: statusOf(terminal) });
    terminal.dispose();
  } else {
    Object.assign(record, { closed: true, code: outcome.code, reason: outcome.reason, ms: outcome.ms });
  }
  return record;
}

/** The person says what they saw, in one of the fixed words. */
async function askSeen(deps, c) {
  const answer = await deps.ui.choose(`Case ${c.id} just ended. What did you see in the tab strip?`, [...SEEN_OPTIONS]);
  return answer === undefined ? 'no answer' : answer;
}

/** After m3-node-args: the words the script wrote, against the words that were sent. Only the labels of the ones that differ are kept. */
function readArgCheck(deps, config) {
  try {
    const actual = JSON.parse(deps.readFile(path.join(config.spaceDir, 'args-result.json')));
    return argMismatches(ARG_SAMPLES, actual);
  } catch {
    return ['no result file: the script did not run, so the first word (the path with a space) did not arrive'];
  }
}

/** What the argument check says when its terminal could not be made: no result file of an earlier run may stand in for the script that did not run. */
const NOT_RUN = 'the terminal could not be made, so the script did not run';

async function measureCases(deps, config, results) {
  const remote = deps.vscode.env.remoteName === 'wsl' ? 'wsl' : undefined;
  const cases = buildCases({ remote, platform: process.platform, target: config.target, sshProgram: config.sshProgram, nodeProgram: config.nodeProgram, spaceDir: config.spaceDir });
  for (const c of cases) {
    if (c.skip !== undefined) {
      results.cases.push({ ...c });
    } else {
      if (c.id === 'm3-node-args') {
        deps.removeFile(path.join(config.spaceDir, 'args-result.json')); // the file of an earlier run is not this run's answer
      }
      const done = await runCase(deps, c);
      const withSeen = c.ask === true ? { ...done, seen: await askSeen(deps, c) } : done;
      results.cases.push(c.id === 'm3-node-args' ? { ...withSeen, argCheck: withSeen.createError === undefined ? readArgCheck(deps, config) : [NOT_RUN] } : withSeen);
    }
    await deps.save();
  }
}

/** Waits for shell integration of `terminal` (the event or the property), up to `ms`. */
async function integrationOf(deps, terminal, ms) {
  if (terminal.shellIntegration !== undefined) { return terminal.shellIntegration; }
  const ready = new Promise((resolve) => {
    const listener = deps.vscode.window.onDidChangeTerminalShellIntegration?.((event) => {
      if (event.terminal === terminal) { listener?.dispose(); resolve(event.shellIntegration); }
    });
  });
  const got = await within(ready, ms, deps.clock);
  return got === 'timeout' ? undefined : got;
}

/** Runs the one marker line through shell integration and keeps ONLY whether the number came back. */
async function readMarker(deps, terminal, pid) {
  const integration = await integrationOf(deps, terminal, INTEGRATION_WAIT_MS);
  if (integration === undefined) { return undefined; }
  const execution = integration.executeCommand(MARKER_COMMAND);
  const reading = (async () => {
    let text = '';
    for await (const chunk of execution.read()) { text += chunk; }
    return markerMatches(text, pid);
  })();
  const got = await within(reading, READ_WAIT_MS, deps.clock);
  return got === 'timeout' ? undefined : got;
}

async function askYesNo(deps, question) {
  const answer = await deps.ui.choose(question, [...YES_NO]);
  return answer === undefined ? 'no answer' : answer;
}

/** M5: an old terminal first, then the variable, then a new terminal that reads it back, then the questions only a person can answer. */
async function measureEnvironment(deps, results) {
  const { vscode, pid } = deps;
  deps.collection.delete?.('CREDS_WINDOW'); // a second run in this extension host: the first run's variable would already be in the old terminal
  const old = vscode.window.createTerminal({ name: 'creds-measure old' });
  old.show(true);
  await deps.clock.sleep(2000);
  deps.collection.replace('CREDS_WINDOW', String(pid));
  deps.collection.description = 'creds session measure: sets CREDS_WINDOW (temporary)';
  const fresh = vscode.window.createTerminal({ name: 'creds-measure new' });
  fresh.show(true);
  const read = await readMarker(deps, fresh, pid);
  results.m5['a new terminal sees CREDS_WINDOW equal to the window number'] = read === undefined ? 'not read back (no shell integration in time)' : (read ? 'yes (read through shell integration)' : 'NO (shell integration read another value)');
  if (read === undefined) {
    results.m5['a new terminal sees CREDS_WINDOW (the person looked)'] = await askYesNo(deps, `In the terminal "creds-measure new" type: echo $env:CREDS_WINDOW (PowerShell) or echo $CREDS_WINDOW (bash). Does it show ${String(pid)}?`);
  }
  results.m5['the terminal opened BEFORE the variable shows a mark that its environment changed'] = await askYesNo(deps, 'Look at the terminal "creds-measure old", opened before the variable was set. Does its tab show a mark (a warning sign or a hover text) that its environment changed?');
  results.m5['not measured here'] = 'whether the creds-mcp child of an agent started in such a terminal sees the variable: it needs the product and an agent. A process started from the new terminal is the same kind of child.';
}

/** Runs all the measures and saves the draft after each step. `deps`: { vscode, ui, config, collection, pid, extensionKind, save, readFile, clock }. */
async function runMeasure(deps) {
  const { vscode, config } = deps;
  const results = deps.results ?? newResults(config.label, new Date().toISOString());
  results.host = hostFacts(vscode, config, deps.extensionKind);
  const full = { ...deps, results, closeListeners: [], clock: deps.clock ?? realClock, readFile: deps.readFile ?? ((file) => fs.readFileSync(file, 'utf8')), removeFile: deps.removeFile ?? ((file) => fs.rmSync(file, { force: true })) };
  const subscription = vscode.window.onDidCloseTerminal((one) => { for (const listener of full.closeListeners) { listener(one); } });
  try {
    deps.ui.tell('Creds session measure: terminals open and close by themselves now. Watch the tab strip and answer the questions.');
    await measureCases(full, config, results);
    await measureEnvironment(full, results);
    results.finishedAt = new Date().toISOString();
  } finally {
    subscription.dispose();
    await deps.save();
  }
  return results;
}

/** The second command: after "Reload Window", the person says what the restored terminals show. Appends one row to the draft. */
async function recordRestored(deps, results) {
  const answer = await deps.ui.choose('After the reload: the terminals "creds-measure old" and "creds-measure new". What do they show?', [
    'No terminals came back',
    'They came back with no marker',
    'They came back with a mark that the environment changed',
    'They came back with another mark',
  ]);
  results.m5['restored terminals after Reload Window'] = answer === undefined ? 'no answer' : answer;
  await deps.save();
}

module.exports = { CASE_WAIT_MS, runMeasure, recordRestored };
