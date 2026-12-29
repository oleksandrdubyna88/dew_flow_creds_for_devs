// Integration test: the scoped Remote Bridge on a REAL topology (change 11.1, the 72-hour slice, S1 and S2).
//
//   npm run compile && dotnet build ../src_cli/src/CredsCli.csproj && dotnet build ../src_mcp/src/CredsMcp.csproj
//   node scripts/bridge-note-itest.cjs
//
// The laptop: the real broker with E1's wall (`out/test/bridgeWallWorld.js`): `prod` (alias `one`) is in the bridge's scope, `leak-target`
// (alias `leaky`) is in the same vault, open to agents, and is not. The server: throwaway `sshd -d` runs on loopback, reached by REAL
// `ssh -R` whose argv is the product's own (`buildBridgeArgv`); each note is written by the product's own one-shot ssh (`buildNoteArgv` +
// `writeBridgeNote`) into a home of the rig's (an sshd whose ForceCommand sets HOME, so the person's own home is never written). The
// product's `BridgeSession` keeps the bridge (`itestBridgeNoteRig.cjs`). Then the REAL .NET `creds` and `creds-mcp`, with an EMPTY
// announcement folder and no socket variable, must find the bridge by the note alone:
//
//   N3  `creds ssh one -- …` runs, by name, through the forward (cause D2: the old client said port 1 and the door refused it);
//   N5  `creds-mcp`'s `creds_list` shows the entry in scope (cause D1: creds-mcp found nothing on the server).
//
// RED first (S1): against binaries built before the note was read (`CREDS_ITEST_CLI` / `CREDS_ITEST_MCP` name them), N3 and N5 fail.
// POSIX only. With `CI=true` a missing sshd or binary FAILS: a skipped live check on the runner proves nothing.
const fs = require('node:fs');
const path = require('node:path');
const { SSHD } = require('./itestSshd.cjs');
const harnessScope = require('./lib/harnessScope.cjs');
const { run, mcpProcess, makeRig, sessionOf } = require('./itestBridgeNoteRig.cjs');

const ROOT = path.join(__dirname, '..', '..');
const CLI = process.env.CREDS_ITEST_CLI ?? path.join(ROOT, 'src_cli', 'src', 'bin', 'Debug', 'net10.0', 'creds');
const MCP = process.env.CREDS_ITEST_MCP ?? path.join(ROOT, 'src_mcp', 'src', 'bin', 'Debug', 'net10.0', 'creds-mcp');

let fails = 0;
/** One check's line. `extra` says why it failed; no caller hands it a note's text (the note holds the listener's key). */
const check = (what, ok, extra) => {
  const why = ok || extra === undefined ? '' : '  (' + extra + ')';
  console.log((ok ? '  ok' : 'FAIL') + '  ' + what + why);
  if (!ok) fails += 1;
};

/** A prerequisite that is missing: a FAIL on CI, a SKIP elsewhere. `true` when the run may go on. */
function needs(what, present, fix) {
  if (present) {
    return true;
  }
  if (process.env.CI === 'true') {
    check(`${what} is there`, false, `${fix} — a skipped live check on the runner proves nothing`);
  } else {
    console.log(`SKIP  ${what} is missing: ${fix}`);
  }
  return false;
}

const ranOn = (rig, entityId) => rig.ww.w.ran.filter((r) => r.entityId === entityId).length;

/** N3 and N5: the two binaries, by the note alone. */
async function clientsByNote(rig, agent) {
  const before = ranOn(rig, 'e1');
  const byName = await run(CLI, ['ssh', 'one', '--', 'id'], rig.clientEnv);
  check('N3: `creds ssh one` runs by name through the forward', byName.code === 0 && ranOn(rig, 'e1') === before + 1, `code ${byName.code}: ${byName.stderr.trim()}`);

  const listing = await agent.call('creds_list');
  check('N5: `creds-mcp` lists the entry in scope by the note', listing.includes('prod'), listing.slice(0, 400));
}

harnessScope.run(async (scope) => {
  if (process.platform === 'win32') {
    console.log('SKIP  the bridge note is a file of a Linux login: POSIX only');
    return 0;
  }
  const ready = [
    needs('sshd', fs.existsSync(SSHD), 'install openssh-server'),
    needs('the creds CLI', fs.existsSync(CLI), 'dotnet build ../src_cli/src/CredsCli.csproj -m:4'),
    needs('creds-mcp', fs.existsSync(MCP), 'dotnet build ../src_mcp/src/CredsMcp.csproj -m:4'),
  ];
  if (!ready.every(Boolean)) {
    return fails === 0 ? 0 : 1;
  }
  const rig = await makeRig(scope);
  const session = sessionOf(rig);
  scope.after(() => session.close());
  const opened = await session.begin();
  check('the product\'s session opened the bridge and published its note', opened !== undefined && rig.connections[0]?.published === true);
  if (opened !== undefined) {
    const agent = mcpProcess(scope, MCP, rig.clientEnv);
    await clientsByNote(rig, agent);
  }
  console.log(fails === 0 ? '\nall checks passed' : `\n${fails} check(s) failed`);
  return fails === 0 ? 0 : 1;
});
