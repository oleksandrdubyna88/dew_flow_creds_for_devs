import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NAME_REFUSAL } from '../commandName';
import {
  FolderFacts,
  FolderRow,
  planFolderRun,
} from '../folderRun';
import { CommandArg, EntityMetadata, TreeNode } from '../types';

/**
 * The pure half of the folder run. Importing `../folderRun` directly, with no `vscode` stub, is the proof that it holds none.
 */

const FACTS: FolderFacts = { shellRefusal: () => undefined, isOpen: () => false, lookup: () => undefined };

const ARGS: CommandArg[] = [{ value: '-t {name}' }];

/** A Terminal entry as a node of the tree; `extra` overrides the details (and so the id, when it holds one). */
function term(name: string, command = 'tmux attach', args: CommandArg[] | undefined = ARGS, extra: Partial<EntityMetadata> = {}): TreeNode {
  const details: EntityMetadata = { id: name, name, isSshEnabled: false, isTerminal: true, command, commandArgs: args, ...extra };
  return { id: details.id, name, type: 'entity', details };
}



/** A row reduced to what a test compares. */
function summary(row: FolderRow): string {
  return row.kind === 'notRun' ? `notRun ${row.name}: ${row.reason}` : `${row.kind} ${row.name}: ${row.line}`;
}


const CONTROL_REASON = 'its name holds a control character: rename it to run it here';


test('every_reason_in_order_first_match_wins', () => {
  const children: TreeNode[] = [
    term('pw', 'x', [], { isTerminal: false }),
    term('empty', '  ', []),
    term('a b'),
    term('c\nd', 'ls', []),
    term('cfg', 'openvpn {config}', []),
    term('os', 'ls', [], { terminalOs: 'plan9' }),
    term('dup', 'tmux attach', ARGS, { id: 'dup1' }),
    term('dup', 'tmux attach', ARGS, { id: 'dup2' }),
    term('ok'),
  ];
  const facts: FolderFacts = { ...FACTS, shellRefusal: (name, os) => (os === 'plan9' ? `"${name}" is written for plan9.` : undefined) };

  const plan = planFolderRun(children, facts);

  assert.deepEqual(plan.rows.map(summary), [
    'notRun pw: not a Terminal entry',
    'notRun empty: no command',
    `notRun a b: ${NAME_REFUSAL}`,
    `notRun c\nd: ${CONTROL_REASON}`,
    'notRun cfg: uses {config}, which only a VPN\'s "Started by" fills in',
    'notRun os: "os" is written for plan9.',
    'notRun dup: another direct entry has the same name, and they would share one terminal',
    'notRun dup: another direct entry has the same name, and they would share one terminal',
    'run ok: tmux attach -t ok',
  ]);
});
