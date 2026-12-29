import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { CHANGED_IN_PICKER } from '../folderRun';
import { escapeHtml } from '../webviewHtml';
import { RemotePlan, planLaunch, shownTrustLine, sshLinkOf } from '../remoteLaunch';
import type { EntityMetadata, TreeNode } from '../types';
import { FolderWorld, FolderWorldOptions, L, T, choose, clickAndWait, everyText, folderModals, folderWorld, held, named, session } from './folderWorld';
import { FakeRoad, RoadScript, fakeRoad, recordDialogs, sshNode } from './sshRoadWorld';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';

/**
 * E2.S2 of `PLAN_terminal_command_over_ssh_E2.md`: *Run All in Folder* with linked rows. The modal shows each linked row's
 * trust line; after the modal and the chain, every linked row is prepared in row order, before the synchronous send; a
 * refused or changed row fails alone; a stopped row stops the WHOLE run; the run's `finally` cleans every session it did
 * not hand to a terminal, also when a later preparation throws (E2.A A4). The seam is the fake road of `sshRoadWorld.ts`.
 */

const scope = cleanupScope();
after(() => scope.close());

const S1 = sshNode('s1');
const S2 = sshNode('s2', { name: 'stage box', host: 'stage.example' });
const S3 = sshNode('s3', { name: 'dev box', host: 'dev.example' });
const J1 = sshNode('j1', { name: 'jump one', host: 'jump1.example' });
const J2 = sshNode('j2', { name: 'jump two', host: 'jump2.example' });
const SSH_ENTRIES = [S1, S2, S3, J1, J2];

/** A Terminal row of the folder that runs over the SSH entry `ssh`. */
const linked = (name: string, ssh: string, extra: Partial<EntityMetadata> = {}): EntityMetadata => session(name, { sshEntityId: ssh, ...extra });

interface Setup {
  w: FolderWorld;
  road: FakeRoad;
  /** Dialogs, prepares, executions and sends, in the order they happened. */
  events: string[];
  /** What was already typed anywhere at each `prepare`, in call order. */
  sentAtPrepare: string[][];
  lookup: (id: string) => TreeNode | undefined;
  /** The plan of `row` over the vault as it is now. */
  planOf(row: EntityMetadata): RemotePlan;
  /** What the modal shows for `row`, read from the vault as it is now. */
  shown(row: EntityMetadata): string;
}

const sshDetails = (nodes: readonly TreeNode[] = SSH_ENTRIES): EntityMetadata[] => nodes.map((n) => n.details as EntityMetadata);

interface SetupOptions extends FolderWorldOptions {
  script?: RoadScript;
  /** The folder's modal waits for the test. */
  waiting?: boolean;
  /** SSH entries other than the default five, by id. */
  ssh?: readonly TreeNode[];
}

function setup(entries: readonly EntityMetadata[], options: SetupOptions = {}): Setup {
  const { script, waiting, ssh, outside, ...rest } = options;
  const events: string[] = [];
  const box: { w?: FolderWorld } = {};
  const lookup = (id: string): TreeNode | undefined => box.w?.nodes.find((n) => n.id === id);
  const road = fakeRoad(script, lookup, events);
  const sentAtPrepare: string[][] = [];
  const prepare = road.prepare;
  road.prepare = (accountId, entity) => {
    sentAtPrepare.push(box.w?.terminals.flatMap((t) => t.sent) ?? []);
    return prepare(accountId, entity);
  };
  const worldOptions: FolderWorldOptions = {
    outside: [...sshDetails(ssh), ...(outside ?? [])],
    sshRoad: road,
    onExecute: (line) => events.push(`execute: ${line}`),
    onSend: (name) => events.push(`send: ${name}`),
    ...rest,
  };
  const w = (waiting === true ? held : folderWorld)(entries, worldOptions);
  box.w = w;
  recordDialogs(w, events);
  const planOf = (row: EntityMetadata): RemotePlan => {
    const plan = planLaunch(row, sshLinkOf(row, lookup), { stayOpen: true });
    assert.equal(plan.kind, 'remote', `the plan of ${row.name} is not remote: ${JSON.stringify(plan)}`);
    return plan as RemotePlan;
  };
  const shown = (row: EntityMetadata): string => {
    const answer = shownTrustLine(planOf(row), lookup);
    assert.equal(answer.kind, 'shown');
    return (answer as { line: string }).line;
  };
  return { w, road, events, sentAtPrepare, lookup, planOf, shown };
}


const sentOf = (w: FolderWorld, name: string): string[] => named(w, name).flatMap((t) => t.sent);

/** Replace a node of the vault, as a sync that wrote a new record does while a modal sits. */
function replaceNode(w: FolderWorld, node: TreeNode): void {
  const at = w.nodes.findIndex((n) => n.id === node.id);
  assert.ok(at >= 0, `no node ${node.id}`);
  w.nodes[at] = node;
}


// ---- the modal and the order ----------------------------------------------------------------------------------

// F1
test('the_modal_shows_each_linked_rows_trust_line', async () => {
  const b = linked('b', 's1');
  const s = setup([session('a'), b]);
  await s.w.click();
  const modal = folderModals(s.w)[0];
  // The picker shows each row's line in its own block (#463): b's is its trust line, a's its own.
  const page = s.w.panels[0].html;
  assert.ok(page.includes(`<pre class="line">${escapeHtml(s.shown(b))}</pre>`), page);
  assert.ok(page.includes(`<pre class="line">${L('a')}</pre>`), page);
  assert.ok(page.includes('>over SSH<'), 'the linked row says it runs over SSH');
  assert.ok(!modal.includes('cannot run'), modal);
});

// F7
test('snapshot_a_host_changed_while_the_modal_was_open_is_not_typed', async () => {
  const s = setup([session('a'), linked('b', 's1')], { waiting: true });
  const { done, modal } = await clickAndWait(s.w);
  replaceNode(s.w, sshNode('s1', { host: 'moved.example' }));
  choose(modal, 'first');
  await done;
  assert.deepEqual(sentOf(s.w, 'b'), []);
  assert.ok(everyText(s.w).includes(CHANGED_IN_PICKER), everyText(s.w));
  assert.deepEqual(s.road.calls, [], 'the changed row is never prepared');
  assert.deepEqual(sentOf(s.w, 'a'), [L('a')]);
});

// ---- the owner ------------------------------------------------------------------------------------------------

// F8
test('owner_an_unsent_linked_row_is_cleaned_by_the_runs_finally', async () => {
  const s = setup([linked('b', 's1')], { waiting: true });
  const { done, modal } = await clickAndWait(s.w);
  s.w.list(s.w.open(T('b')));
  choose(modal, 'first');
  await done;
  assert.deepEqual(sentOf(s.w, 'b'), []);
  assert.ok(everyText(s.w).includes('Left alone, terminal already open: b'), everyText(s.w));
  assert.deepEqual(s.road.cleaned, ['s1#1']);
});

// ---- the plan: which local checks apply to a linked row (E2.A A3) ---------------------------------------------


