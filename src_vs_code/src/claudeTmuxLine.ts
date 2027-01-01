import type { ClaudeSession } from './claudeTmux';
import { isSessionFolder, isSessionName } from './sessionWords';

/**
 * The remote command of a Terminal entry that keeps Claude Code in tmux (#593): `tmux new-session -A -s <name> -- /bin/sh -c '<script>'`.
 * A session that is there is attached, and the script does not run. Pure.
 *
 * <p>In a new session the script goes to the folder, looks for the conversation that has the entry's name, and resumes it. It never
 * replaces an old conversation with an empty one: when nothing is found, or Claude Code has the conversation open elsewhere, the tab asks.</p>
 *
 * <p>It looks where Claude Code says that it keeps a conversation, `<config>/projects/<folder, each other character as ->/<id>.jsonl`, and
 * takes the newest file that records this folder and whose LAST title is the name. The title record and the files of running sessions are
 * not documented: when they change, nothing is found and the tab asks.</p>
 *
 * <p><b>No quote of any kind, no line break, no tab</b> in the script, so it is one single-quoted word for the local shell, for ssh and for
 * any login shell, and `/bin/sh` is the only one that reads it. So a `"` of a record is taken from the file itself (`q`, its second byte), a
 * space is written `\ `, and `IFS=` keeps a value with spaces whole. Claude Code starts in the account's login shell, which has its PATH.</p>
 */
export function claudeTmuxLine({ name, folder }: ClaudeSession): string {
  if (!isSessionName(name) || !(folder === undefined || isSessionFolder(folder))) {
    throw new Error('claudeTmuxLine: a name or a folder that was not checked');
  }
  return `tmux new-session -A -s ${name} -- /bin/sh -c '${scriptOf(name, folder)}'`;
}

function scriptOf(name: string, folder: string | undefined): string {
  return [
    `IFS=; n=${name}; s=\${SHELL:-sh}; case $s in *csh) s=sh;; esac`,
    // Resume, and when that ends with an error, leave its message and a shell.
    'r() { $s -l -c claude\\ $1\\ --name\\ $n && exit; echo creds: Claude Code ended with an error, nothing new was started.; exec $s; }',
    folder === undefined ? 'cd' : `cd ${folder.replace(/ /g, '\\ ')} || exec $s`,
    'w=$(pwd -P); d=$($s -l -c env | sed -n s/^CLAUDE_CONFIG_DIR=//p); d=${d:-$HOME/.claude}',
    // b: the newest conversation of this name and folder.
    'while :; do b=; o=',
    'for f in $d/projects/$(echo $w | sed s/[^A-Za-z0-9]/-/g)/*.jsonl; do q=$(head -c2 $f 2>&- | tail -c1); ' +
      'grep -aF {${q}type$q:${q}custom-title $f 2>&- | tail -n1 | grep -qF customTitle$q:$q$n$q && grep -qaF cwd$q:$q$w$q $f || continue; ' +
      '[ $b ] && [ $b -nt $f ] || b=$f; done',
    'i=${b##*/}; i=${i%.jsonl}',
    // o: a running Claude Code has it open.
    'for f in $d/sessions/*.json; do [ $i ] && grep -q $i $f && p=${f##*/} && ps -o args= -p ${p%.json} | grep -q claude && o=1; done 2>&-',
    'if [ $o ]; then echo creds: $n is open in another Claude Code here. Close it there, then press Enter. s = shell; ' +
      'elif [ $i ]; then r --resume\\ $i; ' +
      'else echo creds: no conversation $n in this folder. n = new, r = list of Claude Code, s = shell; fi',
    'read k || exit; case $k$o in n) $s -l -c claude\\ --name\\ $n\\ Hello; exit;; r) r --resume\\ $n;; s*) exec $s;; esac; done',
  ].join('; ');
}
