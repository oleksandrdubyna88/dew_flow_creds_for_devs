import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { buildCommandLineWithRefs, cmdReaderRefusal, commandReaderRefusal, joinedLine, legacyNativeValueRefusal, planRefs, posixReferenceRefusal, rewritePosixRefs, rewriteRefs, rewriteScriptRefs, valuesInLine } from '../runPlan';
import { scanPosixRefs } from '../posixRefScan';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * A resolved `creds://` value must stay inside the argument it was written in (security review 2026-12-06, finding 3).
 *
 * <p>The reference is rewritten into the shell's read of an environment variable and the VALUE goes to the child's environment,
 * so the value is never parsed by the line. That promise failed in three places: the POSIX read was `"$X"` even when the person had
 * written the reference INSIDE double quotes (`"Bearer creds://…"` became `"Bearer "$X""`, the value bare, so a space split it and
 * a `;` or `*` reached the shell); cmd.exe expands `%X%` before it parses (`x&calc.exe&rem ` ran a program); and Windows PowerShell
 * 5.1 passes a native argument with a `"` as several arguments. The POSIX case is run on a real bash here; the other two are
 * refusals, tested on their decisions (the parsers are Windows').</p>
 */

const scope = cleanupScope();
after(() => scope.close());

const REF = 'creds://work@corp.com/prod-db/password';
const HOSTILE: readonly string[] = ['a b', 'a;touch MARK', 'a$(touch MARK)b', 'a`touch MARK`b', 'a*b', 'a"b', "a'b", 'a\\b', '-n', '', 'a\nb', '$HOME', 'x --upload-file /etc/passwd'];
const ON_LINUX = process.platform === 'linux' && fs.existsSync('/bin/bash');

/**
 * What the argv of a call of `show <rewritten word(s)>` was, read back from a real bash given the value in its environment. `show` prints one
 * `<…>` per argument it GETS, so one empty argument (`<>`) and no argument (nothing) differ (CodeRabbit thread Czb9y).
 */
function argsAfterRewrite(text: string, value: string, dir: string): string[] {
  const plan = planRefs([text]);
  const line = `show() { for word in "$@"; do printf '<%s>\\0' "$word"; done; }; show ${rewriteRefs(text, plan, 'linux', '/bin/bash')}`;
  const ran = spawnSync('/bin/bash', ['-c', line], { cwd: dir, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', CREDS_REF_1: value }, encoding: 'utf8', timeout: 20_000 });
  assert.equal(ran.status, 0, `${line}: ${ran.stderr}`);
  return ran.stdout.split('\0').filter((part) => part.length > 0).map((part) => part.slice(1, -1));
}

test('T53 posix the_reading_of_the_arguments_tells_one_empty_argument_from_none (CodeRabbit thread Czb9y)', { skip: ON_LINUX ? false : 'skipped: needs bash on Linux' }, () => {
  const dir = ownedDir(scope, 'refEmptyOrNone');
  assert.deepEqual(argsAfterRewrite(REF, '', dir), [''], 'an empty value is ONE argument');
  assert.deepEqual(argsAfterRewrite('', 'x', dir), [], 'no word is no argument');
  assert.deepEqual(argsAfterRewrite(`${REF} ${REF}`, '', dir), ['', ''], 'two empty values are two arguments');
  // The blind spot of the reading this replaced, kept as its companion: `printf '<%s>\\0'` prints the same bytes for no argument and for one empty argument.
  const printed = (args: string): string => spawnSync('/bin/bash', ['-c', `printf '<%s>\\0' ${args}`], { cwd: dir, encoding: 'utf8', timeout: 20_000 }).stdout;
  assert.equal(printed(''), printed("''"), 'the old reading cannot tell none from one empty argument');
});

test('T3 posix a_reference_alone_in_a_word_is_one_argument_whatever_the_value', { skip: ON_LINUX ? false : 'skipped: needs bash on Linux' }, () => {
  for (const [index, value] of HOSTILE.entries()) {
    const dir = ownedDir(scope, `refAlone${index}`);
    fs.writeFileSync(path.join(dir, 'a.txt'), '');
    assert.deepEqual(argsAfterRewrite(REF, value, dir), [value], JSON.stringify(value));
    assert.equal(fs.existsSync(path.join(dir, 'MARK')), false, `${JSON.stringify(value)} ran a command`);
  }
});

test('T3 posix a_reference_inside_double_quotes_stays_inside_them', { skip: ON_LINUX ? false : 'skipped: needs bash on Linux' }, () => {
  for (const [index, value] of HOSTILE.entries()) {
    const dir = ownedDir(scope, `refQuoted${index}`);
    fs.writeFileSync(path.join(dir, 'a.txt'), '');
    assert.deepEqual(argsAfterRewrite(`"Bearer ${REF}"`, value, dir), [`Bearer ${value}`], JSON.stringify(value));
    assert.deepEqual(argsAfterRewrite(`--token="${REF}"`, value, dir), [`--token=${value}`], JSON.stringify(value));
    assert.equal(fs.existsSync(path.join(dir, 'MARK')), false, `${JSON.stringify(value)} ran a command`);
  }
});

test('T3 posix an_escaped_quote_and_an_escaped_space_do_not_move_the_state', { skip: ON_LINUX ? false : 'skipped: needs bash on Linux' }, () => {
  const dir = ownedDir(scope, 'refEscapes');
  assert.deepEqual(argsAfterRewrite(`"say \\"hi\\" ${REF}"`, 'a b', dir), ['say "hi" a b']);
  assert.deepEqual(argsAfterRewrite(`a\\ b ${REF}`, 'x y', dir), ['a b', 'x y']);
});

/** A whole script, rewritten and run in a real bash with the value in the environment: the standard output, one argument per NUL. */
function runScript(script: string, value: string, dir: string): string[] {
  const plan = planRefs([script]);
  const ran = spawnSync('/bin/bash', ['-c', rewritePosixRefs(script, plan)], { cwd: dir, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', CREDS_REF_1: value }, encoding: 'utf8', timeout: 20_000 });
  assert.equal(ran.status, 0, `${script}: ${ran.stderr}`);
  return ran.stdout.split('\0').filter((part) => part.length > 0).map((part) => part.slice(1, -1));
}

const SHOW = "printf '<%s>\\0'";

test('T14 posix the_scan_keeps_its_place_across_comments_here_documents_ansi_quotes_and_substitutions', { skip: ON_LINUX ? false : 'skipped: needs bash on Linux' }, () => {
  const value = "a b;c*'d";
  const dir = ownedDir(scope, 'refPlace');
  const cases: readonly (readonly [string, string[]])[] = [
    [`${SHOW} x # don't\n${SHOW} ${REF}`, ['x', value]],
    [`cat <<'EOF' >/dev/null\nit's here\nEOF\n${SHOW} ${REF}`, [value]],
    [`cat <<-EOF >/dev/null\n\tit's "here\n\tEOF\n${SHOW} "${REF}"`, [value]],
    [`${SHOW} $'it\\'s' ${REF}`, ["it's", value]],
    [`${SHOW} "$(printf '<%s>' ${REF})"`, [`<${value}>`]],
    [`${SHOW} "a $(printf %s "${REF}") b"`, [`a ${value} b`]],
    [`${SHOW} "a $(printf %s ${REF}) b" ${REF}`, [`a ${value} b`, value]],
    [`${SHOW} "q\\"" ${REF}`, ['q"', value]],
    [`echo $# >/dev/null; ${SHOW} ${REF}`, [value]],
  ];
  for (const [script, expected] of cases) {
    assert.deepEqual(runScript(script, value, dir), expected, script);
  }
});

test('T14 posix a_reference_where_no_read_is_safe_is_refused_and_one_where_a_read_is_safe_is_not', () => {
  const plan = planRefs([REF]);
  const refused: readonly string[] = [
    `'${REF}'`, `sh -c 'curl -H "Authorization: ${REF}"'`, `python3 -c 'print("${REF}")'`, `$'x${REF}'`, `echo \`echo ${REF}\``, `"a \`echo ${REF}\`"`,
    `cat <<EOF\n${REF}\nEOF`, `cat <<'EOF'\n${REF}\nEOF`, `echo $((${REF} + 1))`, `echo \\${REF}`, `echo "\\${REF}"`,
  ];
  for (const text of refused) {
    assert.match(String(posixReferenceRefusal('deploy', [text], plan)), /Nothing was run and no secret was read/, JSON.stringify(text));
  }
  const fine: readonly string[] = [REF, `"Bearer ${REF}"`, `a=${REF}`, `echo x # '${REF} and don't`, `echo "$(echo ${REF})"`, `echo $'a' ${REF}`, `cat <<EOF >/dev/null\nplain\nEOF\necho ${REF}`];
  for (const text of fine) {
    assert.equal(posixReferenceRefusal('deploy', [text], plan), undefined, JSON.stringify(text));
  }
  // The refused text is returned with the reference as written: no value, no variable, and nothing the road may run.
  assert.equal(rewritePosixRefs(`'${REF}'`, plan), `'${REF}'`);
});

test('T3 posix the_rewritten_text_names_the_variable_in_braces_and_never_holds_the_value', () => {
  const plan = planRefs([REF]);
  assert.equal(rewritePosixRefs(`"Bearer ${REF}"`, plan), '"Bearer ${CREDS_REF_1}"');
  assert.equal(rewritePosixRefs(REF, plan), '"${CREDS_REF_1}"');
  assert.equal(rewriteScriptRefs(`curl -H "Authorization: Bearer ${REF}"`, plan, 'bash'), 'curl -H "Authorization: Bearer ${CREDS_REF_1}"');
});

test('T3 cmd the_cmd_family_never_reads_a_reference', () => {
  for (const shell of ['C:\\WINDOWS\\System32\\cmd.exe', 'cmd', 'C:\\Windows\\system32\\CMD.EXE']) {
    const said = cmdReaderRefusal('deploy', 'win32', shell);
    assert.match(String(said), /cmd\.exe/, shell);
    assert.match(String(said), /Nothing was run/, shell);
  }
  for (const shell of ['C:\\Program Files\\PowerShell\\7\\pwsh.exe', 'powershell.exe', '/bin/bash', 'C:\\Program Files\\Git\\bin\\bash.exe', undefined]) {
    assert.equal(cmdReaderRefusal('deploy', 'win32', shell), undefined, String(shell));
  }
  assert.equal(cmdReaderRefusal('deploy', 'linux', '/bin/zsh'), undefined);
});

test('T3 powershell a_value_a_legacy_parse_would_split_is_refused_before_anything_starts', () => {
  const ps51 = { shellPath: 'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' };
  const bad = ['a b" --upload-file C:\\x "c', 'a"b', 'two words\\', 'C:\\my dir\\'];
  for (const value of bad) {
    assert.match(String(legacyNativeValueRefusal('deploy', ['fine', value], ps51)), /Nothing was run/, JSON.stringify(value));
    for (const shellPath of ['pwsh.exe', 'C:\\Program Files\\PowerShell\\7\\pwsh.exe']) {
      assert.match(String(legacyNativeValueRefusal('deploy', [value], { shellPath })), /Nothing was run/, `pwsh ${shellPath} ${JSON.stringify(value)}: a profile can set the old mode back, so a newer one is not trusted either`);
    }
  }
  for (const value of ['plain', 'a b', 'C:\\dir\\file', 'C:\\dir\\', '', 'tab\there', "it's"]) {
    assert.equal(legacyNativeValueRefusal('deploy', [value], ps51), undefined, JSON.stringify(value));
    assert.equal(legacyNativeValueRefusal('deploy', [value], { shellPath: 'pwsh.exe' }), undefined, `${JSON.stringify(value)} does not depend on the argument mode`);
  }
});

// ---- code review of PR #467 (CodeRabbit threads AnWgu, AnWhD) ---------------------------------------------------------------------

test('T23 a case pattern or a ")" inside ${…} in a $( ) cannot be followed, so a reference in that text is refused before any read', () => {
  const unsafe = [
    `printf '[%s]' "$(case x in x) printf '[%s]' ${REF};; esac)"`,
    `echo "$(case $y in a|b) echo ok;; esac; echo ${REF})"`,
    `echo $(echo \${v#)} ) ${REF}`,
  ];
  for (const text of unsafe) {
    assert.match(String(posixReferenceRefusal('deploy', [text], planRefs([text]))), /Nothing was run and no secret was read/, text);
  }
  const safe = [`echo "$(echo \${HOME})" ${REF}`, `case x in x) echo ok;; esac; echo ${REF}`, `echo "$(printf %s case)" ${REF}`];
  for (const text of safe) {
    assert.equal(posixReferenceRefusal('deploy', [text], planRefs([text])), undefined, text);
  }
  const noRef = `echo "$(case x in x) echo ok;; esac)"`;
  assert.equal(posixReferenceRefusal('deploy', [noRef], planRefs([noRef])), undefined, 'with no reference there is nothing to protect');
});

test('T24 the command and its arguments are judged and rewritten as the ONE line the shell gets', { skip: ON_LINUX ? false : 'skipped: needs bash on Linux' }, () => {
  const parts = { command: `printf '<%s>\\0' "prefix`, args: [{ value: `suffix" ${REF}` }] } as never;
  const plan = planRefs([`printf '<%s>\\0' "prefix`, `suffix" ${REF}`]);
  assert.equal(commandReaderRefusal('deploy', parts, plan, 'linux', '/bin/bash'), undefined);
  const line = buildCommandLineWithRefs(parts, plan, 'linux', '/bin/bash');
  assert.match(line, /suffix" "\$\{CREDS_REF_1\}"$/, 'the reference stands outside the quotes the join closed, so it is read as one word');
  const dir = ownedDir(scope, 'joined');
  const ran = spawnSync('/bin/bash', ['-c', line], { cwd: dir, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', CREDS_REF_1: 'a b' }, encoding: 'utf8', timeout: 20_000 });
  assert.equal(ran.stdout, '<prefix suffix>\0<a b>\0');
  // Safe in each part alone, unsafe once joined: the reference ends up inside single quotes.
  const inQuote = { command: 'echo \'', args: [{ value: `${REF}'` }] } as never;
  assert.match(String(commandReaderRefusal('deploy', inQuote, planRefs(['echo \'', `${REF}'`]), 'linux', '/bin/bash')), /Nothing was run and no secret was read/);
});

// ---- code review of PR #467, third batch (CodeRabbit threads CVGJl, CVGJu, CVGJ3, CVGKE, CVGKL) -------------------------------------

test('T28 the scan of a long $( ) with no closing brace is linear: the text of the whole run is read once, not once per character', () => {
  const plan = planRefs([REF]);
  const unclosed = `echo "$(${'a'.repeat(1024 * 1024)}`;
  const manyOpenings = `echo $(${'${x'.repeat(600_000)}`; // 1.8 MB: the old search for "}" at every opening took seconds here, the single search under half a second
  for (const text of [unclosed, manyOpenings]) {
    const started = Date.now();
    scanPosixRefs(text, plan);
    const took = Date.now() - started;
    assert.ok(took < 3000, `${text.length} characters took ${took} ms: a search for "}" runs again at every character`);
  }
});

test('T29 posix an_escaped_space_before_a_hash_is_part_of_the_word_and_a_hash_after_a_real_blank_still_starts_a_comment', { skip: ON_LINUX ? false : 'skipped: needs bash on Linux' }, () => {
  const dir = ownedDir(scope, 'refEscapedHash');
  assert.deepEqual(runScript(`${SHOW} a\\ #b ${REF}`, 'v 1', dir), ['a #b', 'v 1'], 'the escaped space keeps a #b in the word, so the reference after it is read');
  assert.deepEqual(runScript(`${SHOW} a \\ #b ${REF}`, 'v 1', dir), ['a', ' #b', 'v 1'], 'a word that starts with an escaped space: the hash is inside it');
  assert.deepEqual(runScript(`${SHOW} x #b ${REF}`, 'v 1', dir), ['x'], 'a hash after a real blank starts a comment, and what follows is not read');
  assert.equal(rewritePosixRefs(`${SHOW} x #b ${REF}`, planRefs([REF])), `${SHOW} x #b ${REF}`, 'a reference in a comment is left as written');
});

test('T30 posix a_here_string_is_not_a_here_document: the command after it is read, and a real here-document still swallows its body', { skip: ON_LINUX ? false : 'skipped: needs bash on Linux' }, () => {
  const dir = ownedDir(scope, 'refHereString');
  assert.deepEqual(runScript(`cat <<< hello >/dev/null\n${SHOW} ${REF}`, 'v 1', dir), ['v 1']);
  assert.deepEqual(runScript(`cat <<<hello >/dev/null\n${SHOW} ${REF}`, 'v 1', dir), ['v 1']);
  const plan = planRefs([REF]);
  assert.match(String(posixReferenceRefusal('deploy', [`cat <<EOF\n${REF}\nEOF`], plan)), /here-document/, 'a real here-document body with a reference is still refused');
  assert.equal(posixReferenceRefusal('deploy', [`cat <<-EOF >/dev/null\n\tx\n\tEOF\n${SHOW} ${REF}`], plan), undefined);
});

test('T31 an arithmetic expansion that holds no reference does not refuse a reference elsewhere; one inside it is refused', () => {
  const plan = planRefs([REF]);
  for (const text of [`echo $((1+2)) ${REF}`, `echo $(( (1+2)*3 )); echo "${REF}"`, `${SHOW} ${REF} $((4))`]) {
    assert.equal(posixReferenceRefusal('deploy', [text], plan), undefined, text);
  }
  for (const text of [`echo $((${REF} + 1))`, `echo $(( 1 + ${REF} )) ${REF}`, `echo ${REF} $(( (2) + ${REF} ))`]) {
    assert.match(String(posixReferenceRefusal('deploy', [text], plan)), /\$\(\( … \)\)/, text);
  }
  assert.equal(rewritePosixRefs(`echo $((1+2)) ${REF}`, plan), 'echo $((1+2)) "${CREDS_REF_1}"');
});

test('T32 posix a_here_document_delimiter_with_quotes_anywhere_in_the_word_ends_where_bash_ends_it', { skip: ON_LINUX ? false : 'skipped: needs bash on Linux' }, () => {
  const dir = ownedDir(scope, 'refDelimiter');
  for (const delimiter of ['E"OF"', "E'O'F", '"E"OF', '\\EOF', 'EO\\F', "'EOF'", '"EOF"', 'EOF']) {
    assert.deepEqual(runScript(`cat <<${delimiter} >/dev/null\nit's here\nEOF\n${SHOW} ${REF}`, 'v 1', dir), ['v 1'], `<<${delimiter}`);
  }
  const plan = planRefs([REF]);
  assert.match(String(posixReferenceRefusal('deploy', [`cat <<E"OF"\n${REF}\nEOF`], plan)), /here-document/, 'a reference in the body of a mixed-quote document is refused, as before');
});

// ---- code review of PR #467, third batch (CodeRabbit threads CVGKU, CVGIY) --------------------------------------------------------------

test('T34 cmd.exe is refused only for a line that holds a reference it would expand: a plain line, or a reference only a disabled row holds, runs unchanged', () => {
  const CMD = 'C:\\Windows\\System32\\cmd.exe';
  const parts = (command: string, args: { value: string; disabled?: boolean }[]): never => ({ command, args }) as never;
  const refused = (command: string, args: { value: string; disabled?: boolean }[]): string | undefined => {
    const given = parts(command, args);
    return commandReaderRefusal('deploy', given, planRefs([command, ...args.map((arg) => arg.value)]), 'win32', CMD);
  };
  assert.equal(refused('dir', [{ value: 'C:\\' }]), undefined, 'a line with no reference has nothing for cmd to expand');
  assert.equal(refused('tool', [{ value: REF, disabled: true }, { value: 'plain' }]), undefined, 'the reference stands in a row that is left out of the line');
  assert.match(String(refused('tool', [{ value: REF }])), /would be read by cmd\.exe.*Nothing was run and no secret was read/s);
  assert.match(String(refused(`tool ${REF}`, [])), /cmd\.exe/);
  assert.equal(commandReaderRefusal('deploy', parts('tool', []), planRefs([REF]), 'win32', 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'), undefined);
});

test('T38 only the values of the references that stand in the line the shell gets are judged: a disabled row never reaches it', () => {
  const DISABLED = 'creds://me@x.test/db/token';
  const parts = { command: 'psql.exe', args: [{ value: REF }, { value: DISABLED, disabled: true }] } as never;
  const plan = planRefs([REF, DISABLED]);
  const values: Record<string, string> = { [REF]: 'plain', [DISABLED]: 'a"b' };
  assert.deepEqual(valuesInLine(joinedLine(parts), plan, (ref) => values[ref]), ['plain']);
  assert.deepEqual(valuesInLine('psql.exe', plan, (ref) => values[ref]), [], 'a line with no reference reads no value');
  const pwsh = { shellPath: 'pwsh.exe' };
  assert.equal(legacyNativeValueRefusal('deploy', valuesInLine(joinedLine(parts), plan, (ref) => values[ref]), pwsh), undefined);
  assert.match(String(legacyNativeValueRefusal('deploy', Object.values(values), pwsh)), /Nothing was run/, 'the control: judged together, the disabled row\'s value refuses the run');
});
