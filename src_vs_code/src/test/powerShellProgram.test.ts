import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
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

test('T45 a doubled apostrophe or quote inside a quoted program name is one quote of the name: the .exe check judges the whole name (CodeRabbit thread Czb9c)', () => {
  const smuggled = [
    "& 'C:\\Tools\\good.exe''.cmd' creds://me@x.test/db/password",
    "'C:\\Tools\\good.exe''.cmd' creds://me@x.test/db/password",
    '& "C:\\Tools\\good.exe"".cmd" creds://me@x.test/db/password',
    '& \u2018C:\\Tools\\good.exe\u2019\u2019.cmd\u2019 creds://me@x.test/db/password',
    "&   'C:\\Tools\\good.exe''.bat' creds",
  ];
  for (const line of smuggled) {
    assert.match(String(refusal(line)), /Nothing was run/, JSON.stringify(line));
  }
  assert.equal(programTokenOf(smuggled[0]).kind, 'word');
  assert.deepEqual(programTokenOf(smuggled[0]), { kind: 'word', word: "C:\\Tools\\good.exe'.cmd", rest: ' creds://me@x.test/db/password' });
  assert.equal((programTokenOf("& 'C:\\Tools\\it''s.exe' a") as { word: string }).word, "C:\\Tools\\it's.exe", 'an apostrophe of the name is read, not dropped');
});

test('T45 a plain quoted program name stays allowed, and so does a doubled quote that leaves an .exe', () => {
  const allowed = [
    "& 'C:\\Tools\\good.exe' --a creds-ref",
    '& "C:\\Program Files\\x\\tool.exe" --a creds-ref',
    "'C:\\Tools\\good.exe' --a creds-ref",
    "& 'C:\\Tools\\it''s.exe' --a creds-ref",
    'tool.exe --a creds-ref',
  ];
  for (const line of allowed) {
    assert.equal(refusal(line), undefined, line);
  }
});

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

test('T59 a comment holding an apostrophe, a --% line and any line break do not hide a second command (CodeRabbit threads on lines 152 and 154)', () => {
  const hidden = [
    "tool.exe # '\nnpm.cmd x creds://me@x.test/db/password # '",
    "tool.exe --% '\nnpm.cmd x creds://me@x.test/db/password # '",
    "tool.exe 'a\nb' creds-ref",
    "tool.exe 'a'\r\nnpm.cmd x creds-ref",
    "tool.exe 'a'\u2028npm.cmd x creds-ref",
    "tool.exe 'a'\u0085npm.cmd x creds-ref",
    "tool.exe <# ' #> ; npm.cmd x creds-ref <# ' #>",
    "tool.exe a\u00a0# ' ; npm.cmd x creds-ref # '",
    "tool.exe --% a",
    "tool.exe 'a' --%",
  ];
  for (const line of hidden) {
    assert.match(String(refusal(line)), /more than one program.*Nothing was run/s, JSON.stringify(line));
  }
  assert.match(String(refusal("& 'C:\\Tools\\good.exe\n.cmd' creds")), /Nothing was run/, 'a line break in a quoted program name is not read');
  // Still data or a comment: the positives of the same rules.
  assert.equal(startsAnotherProgram(" --label 'a#b' # a note with 'a quote and ; a semicolon"), false, 'a comment ends the scan');
  assert.equal(startsAnotherProgram(" --label 'a--%b' x#y"), false, '--% inside quotes and a # inside a word are data');
  assert.equal(refusal("& 'C:\\Tools\\good.exe' creds # it's fine"), undefined, 'a plain exe line with a trailing comment stays allowed');
});

/** Source files that decide something from the program a command line starts. */
const SRC = path.join(__dirname, '..', '..', 'src');

/** The shapes that read a program word on a quote's first match or on the first blank (the readers this review replaced). */
const WORD_READERS = /\bquotedWord\b|\.indexOf\(\s*\w+\[0\]\s*,\s*1\s*\)|\.split\(\s*\/\\s\/\s*\)\s*\[0\]/;

function readersIn(files: readonly string[]): string[] {
  return files.flatMap((file) => fs.readFileSync(file, 'utf8').split('\n').flatMap((line, index) => (WORD_READERS.test(line) ? [`${path.basename(file)}:${index + 1}: ${line.trim()}`] : [])));
}

test('T47 sweep: no source file reads the program word of a command line by its first closing quote or its first blank; the one reader is powerShellProgram.ts (mechanical scan, with its companion)', () => {
  const sources = fs.readdirSync(SRC).filter((name) => name.endsWith('.ts')).map((name) => path.join(SRC, name));
  assert.deepEqual(readersIn(sources), [], "a program word is read where PowerShell's quoting rules are followed");
  const known = ['  const close = text.indexOf(text[0], 1);', "  return text.split(/\\s/)[0] ?? '';", 'function quotedWord(text: string): string {'];
  assert.deepEqual(known.filter((line) => WORD_READERS.test(line)), known, 'the companion: the scan still finds each shape it forbids');
});
