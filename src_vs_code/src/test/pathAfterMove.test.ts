import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { sweepEnvCollection } from '../envCollectionSweep';
import { pathAnswer, shellAdvice } from '../pathAnswer';
import { followMovedBinary } from '../relayStarter';
import { loginFinds } from '../systemPath';
import { repointInDistro } from '../wslCliSteps';
import { ProbeResult } from '../wslCliInstall';

/**
 * After `creds` moved (#159): what a person is told about their PATH, the terminals this window opens, and the WSL side that
 * still names the old place.
 */

const scope = cleanupScope();
after(() => scope.close());

test('a fresh read answers one of four: absent, not on PATH, shadowed, on PATH', () => {
  const at = 'C:\\Users\\u\\AppData\\Local\\Programs\\creds\\creds.exe';
  assert.deepEqual(
    [
      pathAnswer(at, false, at, 'win32'),
      pathAnswer(at, true, undefined, 'win32'),
      pathAnswer(at, true, 'C:\\tools\\creds.exe', 'win32'),
      pathAnswer(at, true, at.toUpperCase(), 'win32'),
    ],
    [{ kind: 'absent' }, { kind: 'offPath' }, { kind: 'shadowed', by: 'C:\\tools\\creds.exe' }, { kind: 'onPath' }],
  );
});

test('the line shown for bash puts ~/.local/bin on a login shell’s PATH, and nothing writes it for the person', { skip: !fs.existsSync('/bin/bash') && 'no bash here' }, async () => {
  const home = ownedDir(scope, 'loginHome');
  const program = path.join(home, '.local', 'bin', 'creds');
  fs.mkdirSync(path.dirname(program), { recursive: true });
  fs.writeFileSync(program, '#!/bin/sh\n', { mode: 0o755 });
  const env = { HOME: home, SHELL: '/bin/bash' };
  assert.notEqual(await loginFinds(env), program);
  assert.deepEqual(fs.readdirSync(home), ['.local'], 'looking wrote no profile');
  fs.writeFileSync(path.join(home, '.profile'), `${shellAdvice(env.SHELL).line}\n`);
  assert.equal(await loginFinds(env), program);
});

test('the activation sweep keeps the folder appended to PATH, and still drops a PATH an earlier build replaced', () => {
  const dropped = (type: number): string[] =>
    sweepEnvCollection({ forEach: (each) => each('PATH', { type }), delete: () => undefined });
  assert.deepEqual([dropped(2), dropped(1)], [[], ['PATH']]);
});

/** A distribution whose pointers hold `held`; answers what was written into them. */
async function repoint(...held: string[]): Promise<{ kind: string; written: string[] }> {
  const written: string[] = [];
  const pointers = held.map((_, at) => `/home/u/${at}/creds/windows-binary`);
  const answers: Record<string, string> = { wslpath: '/mnt/c/new/creds.exe\n' };
  const run = (argv: readonly string[], _ms: number, input?: string): Promise<ProbeResult> => {
    const program = argv[argv.indexOf('-e') + 1];
    written.push(...(program === 'tee' ? [String(input)] : []));
    const cat = `${held[pointers.indexOf(argv[argv.length - 1])]}\n`;
    const stdout = program === 'mktemp' ? argv[argv.length - 1].replace('XXXXXX', 'aaaaaa') : (answers[program] ?? cat);
    return Promise.resolve({ kind: 'exited', code: 0, stdout, stderr: '' });
  };
  const install = { linuxBinary: '/home/u/.local/bin/creds', pointers, windowsBinary: '/mnt/c/old/creds.exe' };
  const outcome = await repointInDistro(run, 'Ubuntu', install, 'C:\\new\\creds.exe');
  return { kind: outcome.kind, written };
}

test('a pointer is rewritten only while it names what this extension wrote', async () => {
  assert.deepEqual(await repoint('/mnt/c/old/creds.exe'), { kind: 'written', written: ['/mnt/c/new/creds.exe\n'] });
  assert.deepEqual(await repoint('/mnt/c/somebody/else/creds.exe'), { kind: 'elsewhere', written: [] });
  assert.deepEqual(await repoint('/mnt/c/somebody/else/creds.exe', '/mnt/c/old/creds.exe'), { kind: 'elsewhere', written: ['/mnt/c/new/creds.exe\n'] });
});

test('a running relay is restarted when the Windows program moved, by whichever window moved it', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let at = 'storage';
  let restarts = 0;
  const watch = followMovedBinary(() => at, () => true, () => void (restarts += 1), 10);
  t.mock.timers.tick(10);
  at = 'stable';
  t.mock.timers.tick(30);
  watch.dispose();
  assert.equal(restarts, 1);
});
