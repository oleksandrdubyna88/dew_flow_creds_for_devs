'use strict';
// The version a database client says (E1.7 spec §S7.4 PA1-a), read from what it answers, never from its name: `sqlcmd` is two clients under one program word.
const { runSync, firstLine, versionOfClient } = require('./dbProbeRig.cjs');

/** The answer of `exe` to one flag, bare: the version line and where it came from. */
function versionOf(exe, flag = '--version') {
  const answer = runSync(exe, [flag], { PATH: process.env.PATH, HOME: process.env.HOME, SYSTEMROOT: process.env.SYSTEMROOT });
  return { code: answer.code, line: firstLine(answer.stdout !== '' ? answer.stdout : answer.stderr), stream: answer.stdout !== '' ? 'stdout' : 'stderr', stdout: answer.stdout, stderr: answer.stderr };
}

/**
 * The version a client says (rule R1), read where its family puts it: both `sqlcmd` clients print no version on their first line (the tool's name), so theirs is read from the answer to
 * `-?`. `{ line, number }`; with no version in any answer, the first line of `--version` and no number.
 */
function realVersion(client) {
  const flags = client.family.endsWith('sqlcmd') ? ['-?', '--version'] : ['--version'];
  for (const flag of flags) {
    const answer = versionOf(client.exe, flag);
    const read = versionOfClient(client.family, `${answer.stdout}\n${answer.stderr}`);
    if (read !== undefined) {
      return { line: read.line, number: read.number };
    }
  }
  return { line: versionOf(client.exe).line, number: undefined };
}

module.exports = { realVersion };
