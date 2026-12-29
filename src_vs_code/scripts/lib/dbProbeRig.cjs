'use strict';
// The shared part of the database rig of E1.7 (the spec `research/PLAN_remote_bridge_scoped_E1_S7_spec.md` §S7.3, rules R1-R6): one client run, bounded, and the version each `sqlcmd` client says.
//
// Nothing here logs the text of a password, and nothing is named for one: a credential of a rig is made at run time and is handed to a child by its
// environment, and a log line holds a fixed phrase (R5).
const { spawnSync } = require('node:child_process');

/** One client, run to its end under `env`, bounded. The answer is what the client printed; a client that could not start is a code that says so. */
function runSync(exe, args, env, timeoutMs = 20_000) {
  const answer = spawnSync(exe, args, { env, encoding: 'utf8', timeout: timeoutMs, windowsHide: true }); // NOSONAR: an absolute path chosen by the rig, with an argument list and no shell
  const code = answer.error === undefined ? answer.status : `spawn error ${answer.error.code ?? answer.error.message}`;
  return { code, stdout: answer.stdout ?? '', stderr: answer.stderr ?? '', text: `${answer.stdout ?? ''}${answer.stderr ?? ''}` };
}

/** The first non-empty line of `text`. */
const firstLine = (text) => text.split(/\r?\n/).find((line) => line.trim() !== '')?.trim() ?? '';

/**
 * Where each client family's own words put its version: never "the first dotted number of the line" (the first run read `8.4` from the install path of Oracle's client on Windows, and
 * `15.1`, the client protocol number, for MariaDB 10.x; and neither `sqlcmd` has the number on its first line).
 */
const VERSION_WORDS = {
  'go-sqlcmd': /^[ \t]*Version:[ \t]*v?(\d+(?:\.\d+)+)/m, // `Version: v1.10.0`, on the third line of `-?`
  'odbc-sqlcmd': /^[ \t]*Version[ \t]+v?(\d+(?:\.\d+)+)/m, // `Version 18.6.1.1 Linux`, on the second line of `-?`
};

/** The version a client says, read where its family puts it: `{ number, line }` (the line it was read from), or `undefined` when the words hold none. `text` is all that the client printed. */
function versionOfClient(family, text) {
  const pattern = VERSION_WORDS[family];
  const found = pattern === undefined ? null : pattern.exec(text);
  if (found === null) {
    return undefined;
  }
  const at = text.lastIndexOf('\n', found.index) + 1;
  const end = text.indexOf('\n', found.index);
  return { number: found[1] ?? found[2], line: text.slice(at, end < 0 ? text.length : end).trim(), after: text.slice(found.index + found[0].length, end < 0 ? text.length : end).trim() };
}

module.exports = { runSync, firstLine, versionOfClient };
