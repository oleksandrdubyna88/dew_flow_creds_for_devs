// The real-editor job's setup check (`scripts/host-preflight.cjs`, #501): every check stops the run with ONE plain sentence naming what is
// broken, the editor's download is the only thing tried again (three times), and a sound setup hands the editor on. Every seam is a value:
// nothing here downloads, spawns or writes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOWNLOAD_ATTEMPTS, preflight, type CommandResult, type PreflightSeams } from '../../scripts/host-preflight.cjs';

const VSIX = '/build/creds.vsix';
const EDITOR = '/cache/code/code';

/** A world where everything is sound; `over` replaces what a case breaks. Collects the lines, the waits and the exported env. */
function world(over: Partial<PreflightSeams> = {}) {
  const said: string[] = [];
  const errors: string[] = [];
  const waited: number[] = [];
  const exported: string[] = [];
  let downloads = 0;
  const ok = (stdout: string): CommandResult => ({ code: 0, stdout, stderr: '' });
  const seams: PreflightSeams = {
    argv: ['--vsix', VSIX, '--export-env', '/env'],
    importTestElectron: async () => ({
      downloadAndUnzipVSCode: async () => { downloads += 1; return EDITOR; },
      resolveCliArgsFromVSCodeExecutablePath: () => ['/cache/code/bin/code'],
    }),
    exists: () => true,
    nonEmpty: () => true,
    socketAnswers: async () => undefined,
    executable: () => undefined,
    run: async (_file, args) => (args.includes('--version') ? ok('1.151.1\nabc123\nx64') : ok(args.includes('--list-extensions') ? 'remsoftdev.creds-for-devs@1.29.0\n' : '')),
    sleep: async (ms) => { waited.push(ms); },
    makeTemp: () => '/tmp/pf',
    removeTemp: () => undefined,
    appendEnv: (_file, line) => { exported.push(line); },
    manifest: () => ({ publisher: 'remsoftdev', name: 'creds-for-devs', version: '1.29.0', main: './dist/extension.js' }),
    env: { DISPLAY: ':99' },
    platform: 'linux',
    waits: [10, 30],
    wallMs: 60_000,
    log: (line) => { said.push(line); },
    error: (line) => { errors.push(line); },
    ...over,
  };
  return { seams, said, errors, waited, exported, downloads: () => downloads };
}

test('a sound setup passes and hands the downloaded editor on to the scenarios', async () => {
  const w = world();
  assert.equal(await preflight(w.seams), 0);
  assert.deepEqual(w.exported, [`CREDS_HOST_VSCODE=${EDITOR}\n`]);
  assert.ok(w.said.some((line) => line.includes('remsoftdev.creds-for-devs@1.29.0 installs into VS Code 1.151.1, is listed and holds ./dist/extension.js')), w.said.join('\n'));
  assert.deepEqual(w.errors, []);
});

test('the download is tried three times with the waits between, then fails with one sentence', async () => {
  let tries = 0;
  const w = world({
    importTestElectron: async () => ({
      downloadAndUnzipVSCode: async () => { tries += 1; throw new Error('503 from the update server'); },
      resolveCliArgsFromVSCodeExecutablePath: () => ['/never'],
    }),
  });
  assert.equal(await preflight(w.seams), 1);
  assert.equal(tries, DOWNLOAD_ATTEMPTS);
  assert.deepEqual(w.waited, [10, 30]);
  assert.equal(w.errors[0], 'real-editor preflight: VS Code download failed after 3 attempts: 503 from the update server');
});

test('a download that fails once and then comes down is not a failure', async () => {
  let tries = 0;
  const w = world({
    importTestElectron: async () => ({
      downloadAndUnzipVSCode: async () => { tries += 1; if (tries === 1) throw new Error('reset'); return EDITOR; },
      resolveCliArgsFromVSCodeExecutablePath: () => ['/cache/code/bin/code'],
    }),
  });
  assert.equal(await preflight(w.seams), 0);
  assert.equal(tries, 2);
});

test('a download that runs out of its wall clock is final: not tried again, one sentence', async () => {
  let tries = 0;
  const w = world({
    wallMs: 5,
    importTestElectron: async () => ({
      downloadAndUnzipVSCode: () => { tries += 1; return new Promise<string>(() => undefined); },
      resolveCliArgsFromVSCodeExecutablePath: () => ['/never'],
    }),
  });
  assert.equal(await preflight(w.seams), 1);
  assert.equal(tries, 1);
  assert.deepEqual(w.waited, []);
  assert.ok(w.errors[0]?.includes('VS Code download failed: attempt 1/3 did not finish within'), w.errors.join(' / '));
});

test('a retry downloads into a cache folder of its own, never into what the failed attempt half wrote', async () => {
  const caches: string[] = [];
  const w = world({
    root: '/repo/src_vs_code',
    importTestElectron: async () => ({
      downloadAndUnzipVSCode: async (options) => { caches.push(String(options['cachePath'])); if (caches.length < 3) throw new Error('reset'); return EDITOR; },
      resolveCliArgsFromVSCodeExecutablePath: () => ['/cache/code/bin/code'],
    }),
  });
  assert.equal(await preflight(w.seams), 0);
  assert.deepEqual(caches, ['/repo/src_vs_code/.vscode-test', '/repo/src_vs_code/.vscode-test/retry-2', '/repo/src_vs_code/.vscode-test/retry-3']);
});

test('each broken setup stops at its own check, says what is broken, and downloads nothing it does not need', async () => {
  const cases: readonly [string, Partial<PreflightSeams>, string, number][] = [
    ['no package', { exists: (path) => path !== VSIX }, `the extension package is missing: ${VSIX} does not exist or is empty`, 0],
    ['no bundle', { exists: (path) => !path.endsWith('extension.js') }, 'the extension\'s compiled output is missing', 0],
    ['no display', { env: {} }, 'the virtual display is not up: DISPLAY is not set', 0],
    ['dead display', { socketAnswers: async () => 'ECONNREFUSED' }, 'the virtual display is not up: nothing answers on /tmp/.X11-unix/X99', 0],
    ['no dependency', { importTestElectron: async () => { throw new Error('Cannot find module'); } }, 'node dependencies are not installed', 0],
    ['bad editor', { run: async () => ({ code: 127, stdout: '', stderr: 'not found' }) }, 'the downloaded VS Code is not valid', 1],
    ['not pinned', { argv: ['--vsix', VSIX, '--vscode-version', '1.150.0'] }, 'the downloaded VS Code is not the pinned one: it says 1.151.1, and 1.150.0 was asked for', 1],
    ['no main in the package', { exists: (path) => !path.includes('/e/remsoftdev.creds-for-devs-1.29.0/') }, 'the extension did not install whole: the installed package has no ./dist/extension.js', 1],
    ['not listed', { run: async (_f, args) => ({ code: 0, stdout: args.includes('--version') ? '1.151.1\nabc' : 'other.ext@1.0.0', stderr: '' }) }, 'remsoftdev.creds-for-devs@1.29.0 is not listed by the editor', 1],
  ];
  for (const [what, over, sentence, downloads] of cases) {
    const w = world(over);
    assert.equal(await preflight(w.seams), 1, what);
    assert.ok(w.errors[0]?.startsWith('real-editor preflight: ') && w.errors[0].includes(sentence), `${what}: ${w.errors.join(' / ')}`);
    assert.equal(w.downloads(), downloads, `${what}: downloads`);
    assert.deepEqual(w.exported, [], `${what}: nothing handed on`);
  }
});

test('anywhere but Linux it refuses: the isolation of the editor is Linux-only', async () => {
  const w = world({ platform: 'darwin' });
  assert.equal(await preflight(w.seams), 64);
  assert.equal(w.downloads(), 0);
  assert.ok(w.errors[0]?.includes('Linux-only'), w.errors.join(' / '));
});

test('on GitHub Actions the sentence is also an annotation titled real-editor setup', async () => {
  const w = world({ env: { GITHUB_ACTIONS: 'true' } });
  assert.equal(await preflight(w.seams), 1);
  assert.equal(w.errors[1], '::error title=real-editor setup::the virtual display is not up: DISPLAY is not set (run this, and the scenarios, under xvfb-run)');
});
