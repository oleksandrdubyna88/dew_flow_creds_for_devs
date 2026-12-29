// Integration test: the REAL server binary taking, checking and opening a REAL backup archive.
//
//   npm run itest:backup-archive
//   CVBK_SERVER=/path/to/CredVaultServer npm run itest:backup-archive   # a published AOT binary
//
// What it proves that nothing else does. The unit suite drives `BackupArchive` and
// `BackupArchiveCommand` in-process, which answers "is the format right" and says nothing about
// whether the SHIPPED thing can be run at all. The archive verbs are the recovery kit: the moment
// anybody needs them, the server is gone and there is an image, a key, and no second chance to
// discover that the entry point never wired them up. That is exactly the shape of failure this
// family has already had once — a route unreachable in every released build while both sides'
// contract tests were green.
//
// So this drives the binary the way a person would: seal a tree, open it somewhere else, compare
// what came out byte for byte, and refuse a wrong key. Nothing is stubbed; the only thing faked is the tree.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { execFile } = require('child_process');
// The extension's leftovers wrapper (a layer over the mounted shared rules) and its exit module: every folder is an owned folder,
// removed on every way out. Both are required by path from the extension's tree (D1: one wrapper, no copy).
const { ownedDir } = require('../../src_vs_code/scripts/lib/leftovers.cjs');
const harnessScope = require('../../src_vs_code/scripts/lib/harnessScope.cjs');

// In the SERVER's tree, not the extension's: this is the server's flow, and the pipeline that must
// re-run it is the one a server-only change triggers. It is still in `run-itests.mjs` and still has
// an `itest:backup-archive` alias, because a catalogue with a hole in it is how a harness comes to
// prove nothing.
const SERVER_DIR = path.join(__dirname, '..', 'src');

let fails = 0;
function check(what, ok, detail) {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}`);
  if (!ok) {
    fails += 1;
    if (detail !== undefined) console.log(`      ${detail}`);
  }
}

function tempDir(scope, tag) {
  return ownedDir(scope, `backup-${tag}`);
}

/** The owned folder a server child gets as its `TMPDIR`, `TEMP` and `TMP`; set in `main`. */
let childTemp;

// ---- how the binary is reached ---------------------------------------------
// A published AOT binary when one is named or lying about, otherwise the framework-dependent dll
// through `dotnet`. Both are the real entry point — Program.cs top-level statements — which is the
// thing under test; the AOT path is what ships, so CI should point at it once story 5 builds one.
function serverCommand() {
  const named = process.env.CVBK_SERVER;
  if (named && fs.existsSync(named)) return { exe: named, lead: [] };
  // NEWEST wins, and that is not a detail. The first run of this harness picked a published binary
  // from an earlier build, and every check about the new verb failed for a reason that had nothing to
  // do with the code under test. A stale artefact quietly under test is worse than no artefact.
  const candidates = [];
  for (const rid of ['win-x64', 'linux-x64', 'linux-arm64', 'osx-arm64']) {
    for (const name of ['CredVaultServer.exe', 'CredVaultServer']) {
      const p = path.join(SERVER_DIR, 'bin', 'Release', 'net10.0', rid, 'publish', name);
      if (fs.existsSync(p)) candidates.push({ exe: p, lead: [], at: fs.statSync(p).mtimeMs });
    }
  }
  for (const config of ['Debug', 'Release']) {
    const dll = path.join(SERVER_DIR, 'bin', config, 'net10.0', 'CredVaultServer.dll');
    if (fs.existsSync(dll)) candidates.push({ exe: 'dotnet', lead: [dll], at: fs.statSync(dll).mtimeMs });
  }
  candidates.sort((a, b) => b.at - a.at);
  return candidates[0];
}

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd.exe, [...cmd.lead, ...args], { timeout: 120000, env: harnessScope.tempEnv(childTemp) }, (error, stdout, stderr) =>
      resolve({ code: error && typeof error.code === 'number' ? error.code : error ? 1 : 0, stdout, stderr }));
  });
}

// ---- the tree that goes in --------------------------------------------------
const FILES = {
  'vaults/alice.json': crypto.randomBytes(4096),
  'vaults/bob.json': Buffer.from('{"vault":"bob"}'),
  'deep/nested/further/one.bin': crypto.randomBytes(20000),
  'empty.json': Buffer.alloc(0),
  'org/events/2026-09-07.ndjson': Buffer.from('{"kind":"share.sent"}\n'),
};

function plant(root, files) {
  for (const [relative, bytes] of Object.entries(files)) {
    const p = path.join(root, relative);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, bytes);
  }
}

harnessScope.run(async (scope) => {
  const cmd = serverCommand();
  if (!cmd) {
    console.log('SKIP: no CredVaultServer build found. Build it first:');
    console.log('  dotnet build src_minimalapi_server/src/CredVaultServer.csproj -m:4');
    console.log('  (or set CVBK_SERVER to a published binary)');
    return 0;
  }
  console.log(`server: ${cmd.exe}${cmd.lead.length ? ' ' + cmd.lead[0] : ''}\n`);

  const source = tempDir(scope, 'source');
  plant(source, FILES);
  const work = tempDir(scope, 'work');
  childTemp = work;
  const archive = path.join(work, 'archive.cvbk');
  const keyFile = path.join(work, 'key.b64');
  fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('base64'));

  // ---- seal -----------------------------------------------------------------
  const sealed_ = await run(cmd, ['--create-archive', source, archive, keyFile]);
  check('the binary seals a tree', sealed_.code === 0, sealed_.stderr || sealed_.stdout);

  // ---- open -----------------------------------------------------------------
  const restored = path.join(work, 'restored');
  const opened = await run(cmd, ['--decrypt-archive', archive, restored, keyFile]);
  check('the binary opens it', opened.code === 0, opened.stderr);
  let identical = true;
  for (const [relative, bytes] of Object.entries(FILES)) {
    const got = fs.existsSync(path.join(restored, relative)) ? fs.readFileSync(path.join(restored, relative)) : null;
    if (!got || !got.equals(bytes)) {
      identical = false;
    }
  }
  check('every file came back byte for byte', identical);

  // ---- a wrong key ----------------------------------------------------------
  const wrongKeyFile = path.join(work, 'wrong.b64');
  fs.writeFileSync(wrongKeyFile, crypto.randomBytes(32).toString('base64'));
  const wrongKey = await run(cmd, ['--verify-archive', archive, wrongKeyFile]);
  check('a wrong key is refused', wrongKey.code === 1, `code ${wrongKey.code}`);

  console.log(fails === 0 ? '\nall checks passed' : `\n${fails} check(s) failed`);
  return fails === 0 ? 0 : 1;
});
