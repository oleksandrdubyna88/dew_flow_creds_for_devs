/**
 * The one editor of the Windows user PATH: the PowerShell that adds one folder to it, or takes one out (#159). The copied install
 * line and the copied remove line are built on it.
 *
 * <p><b>The value is read and written as it is stored.</b> `[Environment]::GetEnvironmentVariable` answers it with every
 * `%VAR%` already expanded, and writing that back fixes the expansion for good. So the registry value is read unexpanded and
 * written with the kind it had: a `REG_SZ` stays one, or a literal `%…%` in it would start to be expanded. A missing value is
 * created as `REG_EXPAND_SZ`, the kind Windows makes it.</p>
 *
 * <p><b>Whole entries, never a substring</b>: `…\creds-old` is not `…\creds`. Case, a trailing `\` and quotes around an entry
 * do not make another folder; `%VAR%` is expanded for the comparison only where Windows would expand it.</p>
 *
 * <p><b>One statement, `& { … }`</b>, for the reason `installCommand.ts` gives (#526): pasted line by line, a read that failed
 * would be followed by the write. No double quote appears in it, so it also survives being handed to `powershell.exe -Command`.</p>
 *
 * <p>Pure text. The block answers one word: `added` or `present`; `removed` or `absent`; for `check`, which writes nothing, `present`
 * or `absent`.</p>
 */

export type PathEdit = 'add' | 'remove' | 'check';

/**
 * Tell the running programs that the user environment changed, so that one started from Explorer afterwards gets the new PATH.
 * Removing a variable that does not exist changes nothing, and .NET sends `WM_SETTINGCHANGE` after it; `[NullString]` because
 * PowerShell turns `$null` into an empty string here, which newer .NET stores as an empty variable.
 */
const BROADCAST = "[Environment]::SetEnvironmentVariable(('creds-path-' + [guid]::NewGuid().ToString('N')), [NullString]::Value, 'User')";

/** The branch of one edit, after `$others` (the entries naming another folder) is known. */
const BRANCHES: Readonly<Record<PathEdit, readonly string[]>> = {
  add: [
    "if ($others.Count -lt $entries.Count) { 'present' } else {",
    "if ([string]$kind -eq 'ExpandString' -and [Environment]::ExpandEnvironmentVariables($folder) -ne $folder) { throw 'Windows would read that folder as another one. Your user PATH was not changed.' }",
    "$new = if ($path.EndsWith(';')) { $path + $folder + ';' } elseif ($path) { $path + ';' + $folder } else { $folder }",
    "$key.SetValue('Path', $new, $kind)",
    BROADCAST,
    "'added' }",
  ],
  remove: [
    "if ($others.Count -eq $entries.Count) { 'absent' } else {",
    "$key.SetValue('Path', ($others -join ';'), $kind)",
    BROADCAST,
    "'removed' }",
  ],
  // The same matching, writing nothing: what the move asks before it claims an entry as its own.
  check: ["if ($others.Count -lt $entries.Count) { 'present' } else { 'absent' }"],
};

/**
 * The block for one edit. `folder` is a PowerShell EXPRESSION, not a path: a variable of the script around it, or a path the
 * caller has quoted.
 */
export function userPathEdit(edit: PathEdit, folder: string): string {
  return [
    '& {',
    "$ErrorActionPreference = 'Stop'",
    `$folder = ${folder}`,
    "if (-not $folder -or $folder.Contains(';')) { throw 'That folder cannot be a PATH entry. Your user PATH was not changed.' }",
    "$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')",
    "$stored = $key.GetValueNames() -contains 'Path'",
    '$kind = [Microsoft.Win32.RegistryValueKind]::ExpandString',
    "if ($stored) { $kind = $key.GetValueKind('Path') }",
    "if (@('String', 'ExpandString') -notcontains [string]$kind) { throw 'Your user PATH is not a text value. It was not changed.' }",
    // A read that fails answers the default without an error, and an empty default would read as an empty PATH.
    "$path = $key.GetValue('Path', $null, 'DoNotExpandEnvironmentNames')",
    "if ($stored -and $null -eq $path) { throw 'Your user PATH could not be read. It was not changed.' }",
    '$path = [string]$path',
    '$name = {',
    'param($entry)',
    '$text = $entry.Trim().Trim([char]34)',
    "if ([string]$kind -eq 'ExpandString') { $text = [Environment]::ExpandEnvironmentVariables($text) }",
    '$text.TrimEnd([char]92)',
    '}',
    // The folder is a path on disk, never a reference: a `%…%` in a profile's name is not a variable.
    '$wanted = $folder.TrimEnd([char]92)',
    "$entries = @($path -split ';')",
    '$others = @($entries | Where-Object { (& $name $_) -ne $wanted })',
    ...BRANCHES[edit],
    '}',
  ].join('\n');
}
