import { EntityKind, EntityMetadata, TreeElement, TreeNode } from './types';
import { KeyCandidate } from './entityFormPanel';
import type { LauncherCandidate } from './entityFormShape';
import { executableLine } from './dependencyRun';
import { SelectedNode, describeSkips, resolveSelection } from './selectionResolver';
import { inheritedFolderType } from './defaultFolders';
import { StorageManager } from './storageManager';
import { NodeLookup, isLinkTarget, sshLinkOf } from './remoteLaunch';
import type { ClaudeTwin } from './claudeTmuxFormFields';
import { ClaudeEntry, folderOf } from './claudeTmux';
import { describeSshTarget } from './sshCommand';
import { isInTrash } from './trash';

/**
 * Turning what a command was INVOKED with into what it may act on.
 *
 * <p>Lifted out of `extension.ts` (audit A3). That file is wiring — it constructs the managers
 * and registers the commands — but these four were decisions living inside it, unexported and
 * therefore untestable, in a 3,500-line file nobody can load in a unit test. Nothing here
 * imports `vscode`, which is what makes the move worth doing rather than merely tidy: they are
 * now plain functions with plain inputs.</p>
 *
 * <p><b>`asElement` is the gate every command passes through</b>, and it is stricter than it
 * looks. VS Code hands a command whatever the invocation carried: a tree element for a context
 * menu, `undefined` for the palette, and — for a multi-select action — a second array that may
 * hold rows of any kind. Each shape is checked for the fields the commands will actually read,
 * so a malformed or unexpected argument becomes `undefined` here rather than a property access
 * on nothing several frames later.</p>
 */

/**
 * The kind a new entity inherits from the folder it is being created in.
 *
 * <p>`undefined` at the account root, where nothing constrains it — and `parentId` is compared
 * with `== null` on purpose, because a root parent arrives as `null` from a tree element and as
 * `undefined` from a palette invocation, and both mean the same thing.</p>
 */
export function folderKindOf(
  storage: StorageManager,
  accountId: string,
  parentId: string | null | undefined,
): EntityKind | undefined {
  if (parentId == null) {
    return undefined;
  }
  return inheritedFolderType(storage.getNode(accountId, parentId)?.folderType);
}

/**
 * What a bulk action acts on: the row that was clicked, widened to the selection it belongs to.
 *
 * <p>The clicked row is the ANCHOR and it decides the account — a selection spanning two
 * profiles is not a thing any of these commands can do, and `resolveSelection` drops the rest
 * rather than acting across a boundary. Anything that is not a plain node row yields no targets
 * at all, so a command invoked on a folder group or a shared item does nothing instead of
 * something surprising.</p>
 */
export function resolveBulkTargets(
  storage: StorageManager,
  clicked: unknown,
  selected: unknown,
): { targets: SelectedNode[]; skippedNote: string } {
  const anchor = asElement(clicked);
  if (anchor?.kind !== 'node') {
    return { targets: [], skippedNote: '' };
  }
  const rows = Array.isArray(selected) ? selected.map(asElement) : undefined;
  const resolved = resolveSelection(anchor, rows, storage.getNodes(anchor.accountId));
  return { targets: resolved.targets, skippedNote: describeSkips(resolved) };
}

/**
 * The entities this one could be pointed through as a jump host.
 *
 * <p>An entity cannot be its own bastion, and only something with a host and SSH enabled can be
 * one — offering anything else would produce a chain that fails at connect time with an error
 * about the wrong hop.</p>
 */
export function collectJumpCandidates(
  storage: StorageManager,
  accountId: string,
  excludeEntityId: string,
): KeyCandidate[] {
  return storage
    .getNodes(accountId)
    .filter((node) => canBeJumpHost(node, excludeEntityId))
    .map((node) => ({ id: node.id, name: node.name }));
}

/** A reachable SSH endpoint — which is what a hop has to be. */
function isSshReachable(details: TreeNode['details']): boolean {
  return details?.isSshEnabled === true && Boolean(details.host);
}

/** Named rather than inlined, so the conditions stay inside the complexity limit. */
function canBeJumpHost(node: TreeNode, excludeEntityId: string): boolean {
  if (node.type !== 'entity' || node.id === excludeEntityId) {
    return false;
  }
  return isSshReachable(node.details);
}

/**
 * The Terminal entries a VPN could be started by (issue #103) — the same shape as the jump-host
 * list, for the same reason: "point at another entity" is a `<select>`, never a place to type a
 * command. Only an entry with a command can launch anything.
 */
export function collectLauncherCandidates(
  storage: StorageManager,
  accountId: string,
  excludeEntityId: string,
): LauncherCandidate[] {
  return storage
    .getNodes(accountId)
    .filter((node) => canLaunch(node, excludeEntityId))
    .map((node) => ({ id: node.id, name: node.name, os: node.details?.terminalOs }));
}

function canLaunch(node: TreeNode, excludeEntityId: string): boolean {
  return node.type === 'entity' && node.id !== excludeEntityId && hasCommand(node.details);
}

/** A Terminal entry with something to run — the same test the dependency chain uses. One that keeps Claude Code in tmux starts nothing for a VPN (#593). */
function hasCommand(details: TreeNode['details']): boolean {
  return details !== undefined && details.claudeTmux === undefined && executableLine(details) !== undefined;
}

/**
 * The SSH entries a Terminal entry can run over (D13 of `PLAN_terminal_command_over_ssh.md`): never the entry itself, and
 * every other entry the composer's own decision accepts (`remoteLaunch.isLinkTarget`: live at any depth, of the SSH kind,
 * with a host `isSafeSshTarget` accepts). The decision is asked, not copied, so every entry offered here is one the
 * composer can use and a change to the decision changes this list.
 */
export function collectSshCandidates(storage: StorageManager, accountId: string, excludeEntityId: string): KeyCandidate[] {
  const byId = (id: string): TreeNode | undefined => storage.getNode(accountId, id);
  return storage
    .getNodes(accountId)
    .filter((node) => node.id !== excludeEntityId && isLinkTarget(node, byId))
    .map((node) => ({ id: node.id, name: node.name }));
}

/**
 * Who else of the account has the tmux session of `entry` in another folder (#593): tmux knows a session by its name only, so the two would
 * share one. The same server is the same user, host and port, however it is given.
 */
export function claudeTwinIn(storage: StorageManager, accountId: string, excludeEntityId: string): ClaudeTwin {
  const byId: NodeLookup = (id) => storage.getNode(accountId, id);
  return (entry) => {
    const others = storage.getNodes(accountId).filter((node) => node.id !== excludeEntityId && !isInTrash(node, byId));
    const twin = others.find((node) => node.details !== undefined && isTwin(node.details, entry, byId));
    return twin === undefined ? undefined : parentName(twin, byId);
  };
}

function isTwin(other: EntityMetadata, entry: ClaudeEntry, byId: NodeLookup): boolean {
  const sameSession = other.claudeTmux !== undefined && other.name === entry.name && folderOf(other) !== folderOf(entry);
  return sameSession && placeOf(other, byId, 'other') === placeOf(entry, byId, 'this');
}

/** The target of a server that can be used; `unknown` of one that cannot, which is the same as no other. */
function placeOf(entry: ClaudeEntry, byId: NodeLookup, unknown: string): string {
  const link = sshLinkOf({ id: '', ...entry }, byId);
  return link.kind === 'linked' ? `ssh ${describeSshTarget(link.ssh)}` : unknown;
}

function parentName(node: TreeNode, byId: NodeLookup): string {
  const parent = node.parentId == null ? undefined : byId(node.parentId);
  return parent === undefined ? 'in this profile' : `in the folder "${parent.name}"`;
}

/**
 * What *Add to SSH Agent* warns about when the agent could not take the key: the reason, or NOTHING when the
 * reason is empty (it has been said already, or the person declined the PIN prompt). A list, so the caller shows each warning
 * and the empty case is not a branch in a command handler that is at the complexity limit.
 */
export function loadFailureWarnings(reason: string): string[] {
  return reason === '' ? [] : [reason];
}

// eslint-disable-next-line complexity
export function asElement(value: unknown): TreeElement | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const v = value as TreeElement;
  if (v.kind === 'account' && typeof v.account?.accountId === 'string') {
    return v;
  }
  if (v.kind === 'node' && typeof v.accountId === 'string' && typeof v.node?.id === 'string') {
    return v;
  }
  if (
    v.kind === 'revision' &&
    typeof v.accountId === 'string' &&
    typeof v.node?.id === 'string' &&
    typeof v.index === 'number'
  ) {
    return v;
  }
  if (v.kind === 'teamMember' && typeof v.member?.account?.accountId === 'string') {
    return v;
  }
  if (v.kind === 'teamScope' && typeof v.account?.accountId === 'string') {
    return v;
  }
  if (v.kind === 'sharedSender' && typeof v.email === 'string') {
    return v;
  }
  if (v.kind === 'sharedItem' && typeof v.share?.item?.id === 'string') {
    return v;
  }
  if (v.kind === 'sharedRoot') {
    return v;
  }
  // A shadow row IS its entity — narrowed to the plain node element so that every command
  // already reachable on the real row works here with no second code path. That is the whole
  // point of giving it the same `contextValue`: the sub-tree is a place to act, not a picture.
  if (
    v.kind === 'dependentEntity' &&
    typeof v.accountId === 'string' &&
    typeof v.node?.id === 'string'
  ) {
    return { kind: 'node', accountId: v.accountId, node: v.node };
  }
  // Kept as itself: it has its own command rather than any of an entity's. The account-root
  // group carries `folderId: null` and is deliberately NOT accepted — its `contextValue` is
  // `dependentsRoot`, which no command binds to, because "go to the original folder" has
  // nowhere to go from there.
  if (
    v.kind === 'dependentsFolder' &&
    typeof v.accountId === 'string' &&
    typeof v.folderId === 'string'
  ) {
    return v;
  }
  return undefined;
}

/** The key row a click on the agent's key commands stands for: its account, the row, and the details it carries. */
export interface KeyRow {
  readonly accountId: string;
  readonly keyNode: TreeNode;
  readonly details: EntityMetadata;
}

/** The node element behind a command's argument when it carries details — a palette call or another row is nothing. */
export function detailedNode(target: unknown): Extract<TreeElement, { kind: 'node' }> | undefined {
  const element = asElement(target);
  return element?.kind === 'node' && element.node.details !== undefined ? element : undefined;
}

/**
 * What to say after a withdrawal attempt.
 *
 * <p>"Already taken" is never dressed up as success. The point of asking was to stop a secret
 * reaching someone; being told it worked when it did not is worse than being told nothing, and
 * the honest answer names the only remaining move.</p>
 */
export function withdrawalMessage(outcome: 'withdrawn' | 'alreadyTaken' | 'notFound', name: string): string {
  if (outcome === 'withdrawn') {
    return `"${name}" was taken back before anyone accepted it.`;
  }
  if (outcome === 'alreadyTaken') {
    return `"${name}" had already been accepted or declined — it cannot be taken back. Rotate the secret instead.`;
  }
  return `"${name}" is no longer listed as sent; nothing to take back.`;
}
