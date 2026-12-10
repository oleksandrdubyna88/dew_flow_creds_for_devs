import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandTrustText } from '../commandTrust';
import { boundFieldsOf, namesToSweep, sweepEnvCollection, sweptNotice } from '../envCollectionSweep';
import { isReservedEnvName } from '../reservedEnvNames';
import { isValidEnvName } from '../envBinding';
import { exposeEnv } from '../envApply';
import { scriptTrustText } from '../scriptRender';
import { shimValueRefusal } from '../runPlan';
import type { ProgramProbe } from '../programLookup';

/** The re-check of 2026-12-06: findings H4, L11, M8 and M9, each on its one road. */

// ---- H4: a .cmd or .bat program re-reads its arguments through cmd.exe --------------------------------------------------

const probe = (files: string[], pathExt?: string): ProgramProbe => ({
  pathValue: 'C:\\Tools;C:\\Program Files\\nodejs',
  pathExt,
  exists: (candidate) => files.map((file) => file.toLowerCase()).includes(candidate.toLowerCase()),
});
const PAYLOADS: readonly string[] = ['x&echo.PWNED', 'a|b', 'a<b', 'a>b', 'a^b', '%PATH%', 'a"b', 'a(b)', 'a!b', 'a\nb'];

test('H4 a secret holding cmd syntax is refused for a program that is not provably an exe, and passed for one that is', () => {
  const shim = probe(['C:\\Tools\\az.cmd']);
  for (const value of PAYLOADS) {
    assert.match(String(shimValueRefusal('deploy', 'az login --password creds-ref', ['ok', value], shim)), /cmd\.exe.*Nothing was run/s, JSON.stringify(value));
    assert.match(String(shimValueRefusal('deploy', 'npm.cmd run x', [value], shim)), /Nothing was run/, `${JSON.stringify(value)} named .cmd`);
    assert.match(String(shimValueRefusal('deploy', 'Invoke-RestMethod -Uri x', [value], shim)), /Nothing was run/, `${JSON.stringify(value)} a cmdlet is not provable`);
    assert.match(String(shimValueRefusal('deploy', 'nowhere --x', [value], shim)), /Nothing was run/, `${JSON.stringify(value)} found nowhere`);
  }
  const exe = probe(['C:\\Tools\\psql.exe']);
  for (const value of PAYLOADS) {
    assert.equal(shimValueRefusal('deploy', 'psql -h x', [value], exe), undefined, `${JSON.stringify(value)} for a provable exe`);
    assert.equal(shimValueRefusal('deploy', 'tool.exe -h x', [value], shim), undefined, `${JSON.stringify(value)} for a named .exe`);
    assert.equal(shimValueRefusal('deploy', '"C:\\Program Files\\x\\tool.com" -h', [value], shim), undefined, `${JSON.stringify(value)} for a quoted .com`);
  }
  for (const value of ['plain', 'a b', 'tok_en-1.2', 'C:\\dir']) {
    assert.equal(shimValueRefusal('deploy', 'az login', [value], shim), undefined, `${JSON.stringify(value)} holds no cmd syntax`);
  }
  assert.equal(shimValueRefusal('deploy', 'az login', [], shim), undefined);
});

test('H4 PATHEXT order decides: a .com before a .cmd is an exe, a .bat before an .exe is not', () => {
  const both = probe(['C:\\Tools\\tool.com', 'C:\\Tools\\tool.cmd'], '.COM;.EXE;.BAT;.CMD');
  assert.equal(shimValueRefusal('d', 'tool', ['a&b'], both), undefined);
  const batFirst = probe(['C:\\Tools\\tool.exe', 'C:\\Tools\\tool.bat'], '.BAT;.EXE');
  assert.match(String(shimValueRefusal('d', 'tool', ['a&b'], batFirst)), /Nothing was run/);
});

// ---- L11: the marker of the facts cannot be forged by a line ---------------------------------------------------------------

test('L11 a line that reads like the facts of another line does not key the same', () => {
  const forged = 'Get-Date\n\n--- creds: runs on: Windows';
  assert.notEqual(commandTrustText(forged, undefined), commandTrustText('Get-Date', 'windows'));
  assert.notEqual(commandTrustText(forged, undefined), commandTrustText('Get-Date', 'Windows'));
  assert.equal(commandTrustText('Get-Date', undefined), 'Get-Date', 'an ordinary line keeps its text, so an old approval holds');
  // One to one: two different lines never share a text, whatever they hold.
  const lines = ['a', forged, 'a\n\n--- creds\u200b: runs on: Windows', '--- creds', '--- creds\u200b', '--- credsx'];
  assert.equal(new Set(lines.map((line) => commandTrustText(line, undefined))).size, lines.length);
  const body = 'echo hi';
  assert.notEqual(scriptTrustText(`${body}\n\n--- creds: language: bash`, undefined, undefined), scriptTrustText(body, undefined, 'bash'));
});

// ---- M8: the one road into the collection judges the name -----------------------------------------------------------------

function collection(): { replaced: Record<string, string>; description: string; replace(name: string, value: string): void } {
  const made = { replaced: {} as Record<string, string>, description: '', replace(name: string, value: string): void { made.replaced[name] = value; } };
  return made;
}

test('M8 exposeEnv writes a name a secret may take and refuses, with the reason, one that is a hook or not a secret name', () => {
  const env = collection();
  assert.equal(exposeEnv(env as never, 'OPENAI_API_KEY', 'v', 'password'), undefined);
  assert.deepEqual(env.replaced, { OPENAI_API_KEY: 'v' });
  for (const name of ['BASH_ENV', 'PROMPT_COMMAND', 'NODE_OPTIONS', 'FOO_OPTIONS', 'GIT_EDITOR', 'PATH', 'a-b', 'PUB']) {
    const target = collection();
    assert.match(String(exposeEnv(target as never, name, 'v', 'password')), /Nothing was written/, name);
    assert.deepEqual(target.replaced, {}, `${name} was not written`);
  }
});

// ---- M9: the activation sweep ----------------------------------------------------------------------------------------------

test('M9 the sweep drops every name of the persisted collection that no field could now take, and says them by name', () => {
  const present = ['ENV_PROD_PASSWORD', 'OPENAI_API_KEY', 'DATABASE_URL', 'PUB', 'BASH_ENV', 'PROMPT_COMMAND', 'FOO_OPTIONS', 'a-b'];
  assert.deepEqual(namesToSweep(present), ['PUB', 'BASH_ENV', 'PROMPT_COMMAND', 'FOO_OPTIONS', 'a-b']);
  const live = new Set(present);
  const dropped = sweepEnvCollection({ forEach: (callback) => [...live].forEach((name) => callback(name)), delete: (name) => void live.delete(name) });
  assert.deepEqual(dropped, ['PUB', 'BASH_ENV', 'PROMPT_COMMAND', 'FOO_OPTIONS', 'a-b']);
  assert.deepEqual([...live], ['ENV_PROD_PASSWORD', 'OPENAI_API_KEY', 'DATABASE_URL']);
  assert.match(sweptNotice(dropped), /\$PUB, \$BASH_ENV.*Rename the binding in Edit/s);
  assert.deepEqual(sweepEnvCollection({ forEach: () => undefined, delete: () => undefined }), [], 'nothing to say when nothing was dropped');
});

test('M9 the one list answers for scripts and bindings alike', () => {
  for (const name of ['GIT_EDITOR', 'TAR_OPTIONS', 'MAKEFLAGS', 'PYTHONWARNINGS', 'BROWSER', 'KUBECONFIG', 'HTTPS_PROXY', 'TMPDIR']) {
    assert.equal(isReservedEnvName(name), true, name);
    assert.equal(isValidEnvName(name), false, name);
  }
});

// ---- code review of PR #467 (CodeRabbit thread AnWgo) ----------------------------------------------------------------------------

test('T22 the sweep judges a name by the field that binds it: FOO_URL written for a password goes, DATABASE_URL of a connection string stays', () => {
  const present = ['FOO_URL', 'DATABASE_URL', 'OPENAI_API_KEY', 'UNBOUND_URL', 'BASH_ENV'];
  const bound = boundFieldsOf([
    { id: 'a', name: 'a', type: 'entity', details: { id: 'a', name: 'a', envBindings: { password: 'FOO_URL', dbConnection: 'DATABASE_URL' } } },
    { id: 'b', name: 'b', type: 'entity', details: { id: 'b', name: 'b', envBindings: { password: 'OPENAI_API_KEY' } } },
    { id: 'f', name: 'f', type: 'folder' },
  ] as never);
  assert.deepEqual(namesToSweep(present, bound), ['FOO_URL', 'BASH_ENV'], 'FOO_URL is refused by its own field; an unbound _URL keeps the old benefit of the doubt');
  assert.deepEqual(namesToSweep(present), ['BASH_ENV'], 'with no stored bindings to ask, only a name no field could take goes');
  const shared = boundFieldsOf([
    { id: 'a', name: 'a', type: 'entity', details: { id: 'a', name: 'a', envBindings: { password: 'SHARED_URL' } } },
    { id: 'b', name: 'b', type: 'entity', details: { id: 'b', name: 'b', envBindings: { dbConnection: 'SHARED_URL' } } },
  ] as never);
  assert.deepEqual(namesToSweep(['SHARED_URL'], shared), [], 'a name some binding may write is kept');
});

test('T25 a line that starts more than one program is refused for a secret with cmd syntax: the first word proves nothing about the others (CodeRabbit thread AnWg9)', () => {
  const exe = probe(['C:\\Tools\\tool.exe']);
  const value = 'x&echo.PWNED';
  for (const line of ['tool.exe --version; npm.cmd run -- creds-ref', 'tool.exe a | npm.cmd run -- creds-ref', 'tool.exe a && npm.cmd b creds-ref', 'tool.exe a\nnpm.cmd b creds-ref', 'tool.exe $(npm.cmd run -- creds-ref)', 'tool.exe a & npm.cmd b']) {
    assert.match(String(shimValueRefusal('deploy', line, [value], exe)), /more than one program.*Nothing was run/s, JSON.stringify(line));
  }
  assert.equal(shimValueRefusal('deploy', 'tool.exe --version creds-ref', [value], exe), undefined, 'one program, an exe: still passed');
  assert.equal(shimValueRefusal('deploy', '"C:\\Program Files (x86)\\tool.exe" creds-ref', [value], exe), undefined, 'parentheses of the program path are not a second program');
  assert.equal(shimValueRefusal('deploy', 'tool.exe a; b', ['plain'], exe), undefined, 'a value with no cmd syntax needs no check');
});

// ---- code review of PR #467, third batch (CodeRabbit threads CVGJA, CVGKc, CVGJN) --------------------------------------------------

test('T33 cmd.exe itself re-reads its arguments: a secret with cmd syntax is refused for it by any name or path, though it is an .exe (CodeRabbit thread CVGJA)', () => {
  const withCmd = probe(['C:\\Tools\\tool.exe', 'C:\\Tools\\cmd.exe']);
  for (const value of PAYLOADS) {
    for (const line of ['cmd.exe /c echo creds-ref', 'CMD /c echo creds-ref', 'cmd /d /c echo x', '"C:\\Windows\\System32\\cmd.exe" /c echo x', 'C:\\Windows\\System32\\CMD.EXE /d /c echo x', "& 'C:\\Windows\\System32\\cmd.exe' /c echo x"]) {
      assert.match(String(shimValueRefusal('deploy', line, [value], withCmd)), /cmd\.exe.*Nothing was run/s, `${JSON.stringify(value)} for ${line}`);
    }
    assert.equal(shimValueRefusal('deploy', 'tool.exe /c echo x', [value], withCmd), undefined, `${JSON.stringify(value)}: an ordinary exe is still passed`);
  }
  assert.equal(shimValueRefusal('deploy', 'cmd.exe /c echo x', ['plain'], withCmd), undefined, 'a value with no cmd syntax is intact whichever program reads it');
});

test('T39 a PowerShell call operator in front of ONE static program path names that program; a computed target or a second program is still refused (CodeRabbit thread CVGKc)', () => {
  const exe = probe(['C:\\Tools\\tool.exe', 'C:\\Tools\\az.cmd']);
  const value = 'x&echo.PWNED';
  for (const line of ['& "C:\\Program Files\\x\\tool.exe" --a creds-ref', "& 'C:\\Program Files\\x\\tool.exe' --a creds-ref", '& C:\\Tools\\tool.exe --a creds-ref', '&   "C:\\Program Files\\x\\tool.com" b']) {
    assert.equal(shimValueRefusal('deploy', line, [value], exe), undefined, line);
  }
  for (const line of ['& $program --a creds-ref', '& (Get-Command az) creds-ref', '& "C:\\Program Files\\x\\az.cmd" creds-ref', '& "$dir\\tool.exe" creds-ref', '& "C:\\x\\tool.exe"; & "C:\\x\\az.cmd" creds-ref', '& "C:\\x\\tool.exe" a | & "C:\\x\\az.cmd" b']) {
    assert.match(String(shimValueRefusal('deploy', line, [value], exe)), /Nothing was run/, line);
  }
});

test('T40 a stored binding under a key this build does not know is ignored by the sweep, not judged by a field it does not have (CodeRabbit thread CVGJN)', () => {
  const bound = boundFieldsOf([
    { id: 'a', name: 'a', type: 'entity', details: { id: 'a', name: 'a', envBindings: { apiToken: 'FOO_URL', password: 'OPENAI_API_KEY' } } },
  ] as never);
  assert.deepEqual([...bound.keys()], ['OPENAI_API_KEY'], 'an unknown key adds no bound name');
  assert.deepEqual(namesToSweep(['FOO_URL', 'OPENAI_API_KEY'], bound), [], 'FOO_URL keeps the benefit of the doubt it had without the unknown binding');
});
