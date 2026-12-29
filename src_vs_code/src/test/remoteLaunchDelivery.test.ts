import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { loginShellCommand, stayOpenWrapper } from '../remoteLaunch';
import { CORPUS } from './remoteCorpus';
import { SHELL_TIMEOUT_MS, fakeSsh, has, lineFor } from './remoteShellHarness';

/**
 * The remote command through REAL shells (E1.S2 spec §S2.8): no stub of the quoting. A fake `ssh` records its argv, so
 * what the typed line delivers is observed byte for byte; a second real shell stands in for the remote side
 * (`<shell> -c <element>`, the parse `sshd` gives the one argument); the stay-open wrapper and the secrets script run
 * for real. A real sshd round trip and Windows' own native re-quoting are hand checks (spec §S2.12).
 *
 * <p>Since PLAN_ssh_line_runs_in_login_shell.md every element is delivered in THREE forms: the line itself, the login form
 * `loginShellCommand(line)` (the chain step and the agent's run) and `loginShellCommand(stayOpenWrapper(line))` (the arrow, the folder run,
 * the VPN launcher). Every real-shell run of the remote side uses an owned `HOME` (`remoteShellHarness.ts`).</p>
 */

/** A Linux or macOS machine without bash FAILS; only a Windows machine without it skips. */
const NO_BASH = process.platform === 'win32' && !has('bash', ['-c', 'true']) ? 'no bash on this Windows machine' : false;
const NO_PWSH = has('pwsh', ['-NoProfile', '-Command', '1']) ? false : 'no pwsh on this machine';

/** The three remote commands the composer makes of one element. */
const FORMS = (command: string): readonly string[] => [command, loginShellCommand(command), loginShellCommand(stayOpenWrapper(command))];

function assertDelivered(argv: Buffer[], command: string, via: string): void {
  const text = (b: Buffer): string => b.toString('utf8');
  assert.equal(text(argv[0]), '-t', `${via}: ${JSON.stringify(command)}`);
  const dashes = argv.findIndex((b) => text(b) === '--');
  assert.ok(dashes >= 0, `${via}: no -- in ${JSON.stringify(argv.map(text))}`);
  assert.equal(text(argv[dashes + 1]), 'deploy@host', `${via}: ${JSON.stringify(command)}`);
  const rest = argv.slice(dashes + 2);
  assert.equal(rest.length, 1, `${via}: ${JSON.stringify(command)} arrived as ${JSON.stringify(rest.map(text))}`);
  assert.ok(rest[0].equals(Buffer.from(command, 'utf8')), `${via}: ${JSON.stringify(command)} arrived as ${JSON.stringify(text(rest[0]))}`);
}

test('bash_delivers_one_remote_element_byte_equal', { skip: NO_BASH }, (t) => {
  for (const element of CORPUS) {
    for (const command of FORMS(element)) {
      const fake = fakeSsh(t);
      const run = spawnSync('bash', ['-c', lineFor(command, 'linux')], { env: fake.env, timeout: SHELL_TIMEOUT_MS });
      assert.equal(run.error, undefined, String(run.error));
      assert.equal(run.status, 0, `${JSON.stringify(command)}: ${run.stderr.toString('utf8')}`);
      assertDelivered(fake.read(), command, 'bash');
    }
  }
});

test('pwsh_delivers_one_remote_element_byte_equal', { skip: NO_PWSH }, (t) => {
  for (const element of CORPUS) {
    for (const command of FORMS(element)) {
      const fake = fakeSsh(t);
      const run = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', lineFor(command, 'win32')], { env: fake.env, timeout: SHELL_TIMEOUT_MS });
      assert.equal(run.error, undefined, String(run.error));
      assert.equal(run.status, 0, `${JSON.stringify(command)}: ${run.stderr.toString('utf8')}`);
      assertDelivered(fake.read(), command, 'pwsh');
    }
  }
});

