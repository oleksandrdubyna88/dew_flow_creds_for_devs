import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  wslBinary,
} from '../wslProcess';

// `runWsl` never rejects, which is right for "which distributions are there" — and it also never
// gives up. On the path of a button click that is an editor that has stopped answering, with no
// error anywhere. These tests drive the bounded variant through a fake `wsl.exe`, because CI is
// Linux and a test that only runs on a Windows machine with WSL installed is a test that never runs.






// --- which binary is actually launched (CWE-426) -----------------------------------------------
//
// `spawn(name, …, { shell: false })` resolves a relative name the way CreateProcess does, and
// CreateProcess searches the CURRENT DIRECTORY before PATH. A `wsl.exe` left in the extension host's
// working directory would then run with our arguments. `sshProgram.ts` records the same defect for
// `ssh.exe`; SonarCloud flagged it here (typescript:S4036) on a new call site.

test('the launcher is named by its full path, never by a name Windows would search for', () => {
  // CWE-426: spawn(name, …, { shell: false }) resolves a relative name the way CreateProcess does,
  // and CreateProcess searches the CURRENT DIRECTORY before PATH. A wsl.exe left in the extension
  // host working directory would then run with our arguments. sshProgram.ts records the same defect
  // for ssh.exe; SonarCloud flagged it here (typescript:S4036) on one new call site.
  assert.equal(wslBinary({ SystemRoot: 'C:\\Windows' }), 'C:\\Windows\\System32\\wsl.exe');
});

// --- a step: stdin in, stderr kept (E2.1 of PLAN_creds_cli_reachable_from_every_caller_E2.md) --------------------------

