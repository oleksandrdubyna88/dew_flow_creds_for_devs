import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandHoldsReference, commandReaderRefusal, joinedLine, planRefs, refsStandingIn, rewriteRefs, rewriteScriptRefs, shellReaderRefusal, valuesInLine, valuesInTexts } from '../runPlan';

/**
 * The fourth round of review of PR #467 on which references stand in a text and which shell reads it (CodeRabbit threads Czb9R, Czb8w, Czb9L).
 */

const LONG = 'creds://me@x.test/db/password/archive/password';
const SHORT = 'creds://me@x.test/db/password';

test('T54 a reference that is the start of another is a reference of the line only where it stands as itself: judged, read and rewritten by the same longest match (CodeRabbit thread Czb9R)', () => {
  const parts = { command: 'psql.exe', args: [{ value: SHORT, disabled: true }, { value: LONG }] } as never;
  const plan = planRefs(['psql.exe', SHORT, LONG]);
  assert.deepEqual(plan.refs, [SHORT, LONG], 'the disabled row comes first, so the plan lists the short reference first');
  const line = joinedLine(parts);
  const values: Record<string, string> = { [SHORT]: 'a"b', [LONG]: 'plain' };
  assert.deepEqual(refsStandingIn(line, plan), [LONG]);
  assert.deepEqual(valuesInLine(line, plan, (ref) => values[ref]), ['plain'], 'the value of the short reference is not judged: it is not in the line');
  assert.equal(commandHoldsReference({ command: 'tool', args: [{ value: LONG }, { value: SHORT, disabled: true }] } as never, planRefs(['tool', LONG, SHORT])), true);
  assert.equal(commandHoldsReference({ command: 'tool', args: [{ value: 'plain' }, { value: SHORT, disabled: true }] } as never, planRefs(['tool', 'plain', SHORT])), false);
  // The rewrite of a PowerShell line took the plan's order, so the short reference ate the start of the long one: another secret's value, plus "/archive/password".
  assert.equal(rewriteRefs(line, plan, 'win32', 'pwsh.exe'), 'psql.exe $env:CREDS_REF_2');
  assert.equal(rewriteScriptRefs(`Write-Output ${LONG}`, plan, 'powershell'), 'Write-Output $env:CREDS_REF_2');
  assert.equal(rewriteScriptRefs(`console.log("${SHORT} ${LONG}")`, plan, 'javascript'), 'console.log("process.env.CREDS_REF_1 process.env.CREDS_REF_2")');
  assert.deepEqual(refsStandingIn(`${SHORT} ${LONG} ${SHORT}`, plan), [SHORT, LONG], 'each one once, in the plan\'s order');
});

test('T55 only the values of the references that stand in the texts a script runs are judged: a disabled variable is not one of them (CodeRabbit thread Czb8w)', () => {
  const plan = planRefs([SHORT, 'Write-Output hello']);
  const values: Record<string, string> = { [SHORT]: 'a"b' };
  assert.deepEqual(valuesInTexts(['# ${OFF}\nWrite-Output hello'], plan, (ref) => values[ref]), [], 'the reference stands only in a disabled row');
  assert.deepEqual(valuesInTexts(['Write-Output hello', `Write-Output ${SHORT}`], plan, (ref) => values[ref]), ['a"b']);
});

test('T56 a Windows window that has not told which shell it uses is refused for a line with a reference: the rewrite and the launch would pick different shells (CodeRabbit thread Czb9L)', () => {
  const parts = { command: 'tool', args: [{ value: SHORT }] } as never;
  const plan = planRefs(['tool', SHORT]);
  for (const unknown of ['', undefined]) {
    assert.match(String(commandReaderRefusal('deploy', parts, plan, 'win32', unknown)), /not told which shell.*Nothing was run and no secret was read/s, String(unknown));
    assert.match(String(shellReaderRefusal('deploy', 'win32', unknown)), /not told which shell/);
  }
  const plain = { command: 'tool', args: [{ value: 'plain' }] } as never;
  assert.equal(commandReaderRefusal('deploy', plain, planRefs(['tool', 'plain']), 'win32', ''), undefined, 'a line with no reference runs as it always did');
  for (const known of ['pwsh.exe', 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'C:\\Program Files\\Git\\bin\\bash.exe']) {
    assert.equal(shellReaderRefusal('deploy', 'win32', known), undefined, known);
  }
  assert.equal(shellReaderRefusal('deploy', 'linux', ''), undefined, 'off Windows an empty shell is the system shell: a POSIX shell reads and starts the line');
  assert.equal(shellReaderRefusal('deploy', 'darwin', undefined), undefined);
  assert.match(String(shellReaderRefusal('deploy', 'win32', 'cmd.exe')), /would be read by cmd\.exe/, 'cmd.exe keeps its own sentence');
});
