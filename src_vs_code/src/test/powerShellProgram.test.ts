import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shimValueRefusal } from '../runPlan';
import { programTokenOf, startsAnotherProgram } from '../powerShellProgram';
import type { ProgramProbe } from '../programLookup';

/**
 * The program a PowerShell line starts is read as PowerShell reads it (code review of PR #467, CodeRabbit threads Czb9c and Czb9j).
 *
 * <p>The decision "provably an `.exe`" is made on the name the line writes. `& 'C:\Tools\good.exe''.cmd'` names `C:\Tools\good.exe'.cmd` (two
 * apostrophes are one), a `.cmd`, which Windows runs through cmd.exe, which reads a secret's `&` as a second command. The reading is checked by
 * what it decides (a refusal), as the parsers are Windows' own; an ambiguous name is refused, never guessed.</p>
 */

const probe: ProgramProbe = { pathValue: 'C:\\Tools', pathExt: undefined, exists: (candidate) => ['c:\\tools\\good.exe', 'c:\\tools\\tool.exe'].includes(candidate.toLowerCase()) };
const VALUE = 'x&echo.PWNED';
const refusal = (line: string): string | undefined => shimValueRefusal('deploy', line, [VALUE], probe);

test('T45 a program name PowerShell may read otherwise is refused, not guessed: expansions, escapes, mixed quote characters, a quote joined to more text, an unterminated quote', () => {
  const ambiguous = [
    "& 'C:\\Tools\\good.exe'.cmd creds-ref",
    "& 'C:\\Tools\\good.exe'x creds-ref",
    '& "C:\\Tools\\good`.exe" creds-ref',
    '& "$env:TEMP\\good.exe" creds-ref',
    "& 'C:\\Tools\\good.exe\u2019\u2018.cmd' creds-ref",
    "& 'C:\\Tools\\good.exe creds-ref",
    "C:\\Tools\\good.cmd'x.exe creds-ref",
    'C:\\Tools\\good.cmd;C:\\Tools\\good.exe creds-ref',
    'good.cmd&good.exe creds-ref',
    '$program.exe creds-ref',
    '& $program creds-ref',
    '& (Get-Command az) creds-ref',
    '#good.exe creds-ref',
    '&\u00a0\'C:\\Tools\\good.exe\' creds-ref',
  ];
  for (const line of ambiguous) {
    assert.match(String(refusal(line)), /Nothing was run/, JSON.stringify(line));
    assert.equal(programTokenOf(line).kind, 'ambiguous', `${JSON.stringify(line)} cannot be read exactly`);
  }
});

test('T46 a semicolon, a pipe or an ampersand INSIDE a quoted argument is data, not a second program; outside quotes it still is (CodeRabbit thread Czb9j)', () => {
  const data = [
    "tool.exe --label 'a;b' creds-ref",
    'tool.exe --label "a;b | c & d" creds-ref',
    "tool.exe --label 'it''s; fine' creds-ref",
    'tool.exe --label "say `"hi;`"" creds-ref',
    "tool.exe --label 'a(b)' creds-ref",
    "& 'C:\\Tools\\tool.exe' --label 'a;b' creds-ref",
  ];
  for (const line of data) {
    assert.equal(refusal(line), undefined, line);
  }
  const code = [
    "tool.exe --label 'a;b'; npm.cmd x creds-ref",
    "tool.exe 'a' | npm.cmd x creds-ref",
    "tool.exe 'a' & npm.cmd x creds-ref",
    "tool.exe 'a'\nnpm.cmd x creds-ref",
    'tool.exe "$(npm.cmd x)" creds-ref',
    "tool.exe 'unterminated; npm.cmd x creds-ref",
    "tool.exe @'\n;\n'@ creds-ref",
    "tool.exe 'a' (npm.cmd x) creds-ref",
  ];
  for (const line of code) {
    assert.match(String(refusal(line)), /more than one program.*Nothing was run/s, JSON.stringify(line));
  }
  assert.equal(startsAnotherProgram(" --label 'a;b'"), false);
  assert.equal(startsAnotherProgram(" --label 'a;b';"), true);
});



