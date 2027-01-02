import { HIDDEN_DEPENDENCY } from './agentNaming';
import { McpAccess, McpRung, ResolvedMcpAccess, accessMask, ladderKey, mayDelete, resolveMcpInTree } from './mcpAccess';
import { isOpenFolder } from './mcpFolders';
import { ReferenceWall, foldersOpen, keepsReference, listedCommand } from './agentCommandText';
import { vaultRefLocator, viewableLocatorForOneListing } from './vaultRefLocator';
import { ConsentStamps, consentDue, remembersConsent, stampKey } from './mcpConsentPolicy';
import { EntityMetadata, TreeNode } from './types';
import { resolveKind } from './entityKind';
import { type CloudFields, cloudEngineOf } from './cloudStore';
import { cloudShown } from './cloudView';
import { engineWordOf } from './dbEngine';
import { withoutPassword } from './dbConnStringShown';
import { plainText } from './secretOpener';
import type { StoredSecret } from './storedSecret';

/**
 * What an agent is allowed to SEE — level 1 of the ladder, and the only place that decides it.
 *
 * <p>One function builds the whole answer, and it takes the entry apart field by field rather
 * than spreading it and deleting: a spread would carry every field a future release adds
 * straight onto the wire, and the field it carried would be whichever one nobody thought about.
 * Everything here is written out on purpose, and the absent ones are absent on purpose.</p>
 *
 * <p><b>What is deliberately NOT here.</b> No password, no private key, no VPN config, no TOTP
 * seed, no attachment — there is no field in this shape any of them could travel in, which is
 * the same structural guarantee `brokerProtocol.ts` keeps for the rest of the surface. A DB
 * connection string IS included, with the password stripped by `withoutPassword`, because
 * without it the agent cannot address the database at all; `hasPassword` says one exists
 * without saying what it is.</p>
 *
 * <p><b>Notes are not included, and that is a deviation from the plan.</b> The plan's example
 * answer carries the note text. Notes were moved out of plaintext metadata into SecretStorage
 * in 0.20 and are stripped from a shared entry, so the product treats them as a secret
 * everywhere else; a field that is a secret in every other path must not become readable in
 * this one. `hasNotes` says there is something to read, and a person who wants the text can put
 * it somewhere the product does not call a secret. Reversing this is a one-line change here.</p>
 *
 * <p>Pure — no `vscode`, no storage. It is handed what it needs and answers with data.</p>
 */

/** One visible entry, as the wire carries it. */
export interface McpEntry {
  id: string;
  name: string;
  kind: string;
  /**
   * The name of the folder that gave the entry its switches, or the entry's own folder when it has switches of its own — and only when the agent may
   * view that folder; `''` when it may not, and at the root. So an agent can tell two entries with one name apart when their folders are open to it.
   */
  folder: string;
  host?: string;
  port?: number;
  user?: string;
  dbType?: string;
  /** The connection string with the password removed — never the one that would connect. */
  connectionString?: string;
  vpnType?: string;
  /**
   * The command a terminal entry runs. Not a secret: it is what the person typed — but each `creds://` token that is not a reference to things the
   * agent may view is shown as `HIDDEN_REFERENCE`.
   */
  command?: string;
  scriptLanguage?: string;
  hasPassword: boolean;
  hasPrivateKey: boolean;
  hasNotes: boolean;
  hasTotp: boolean;
  /** Config entries only (T10): whether a code-access key was minted. "false" is the
   * actionable half — the agent tells the person to run Enable Code Access…; it can never
   * mint one itself. */
  codeAccessEnabled?: boolean;
  /**
   * The names of the entries this one needs to be usable that the agent may view, so an agent can bring up a VPN first; when it needs one
   * that it may not view, or an id that no node has, the list ends with ONE `HIDDEN_DEPENDENCY`.
   */
  dependsOn: string[];
  /** What may be done with it, from the ladder — beyond `view`, which it evidently has. */
  can: McpCapabilities;
}

/** The four rungs above `view`, said in the words a tool description uses. */
export interface McpCapabilities {
  use: boolean;
  edit: boolean;
  create: boolean;
  delete: boolean;
}

export interface McpEntriesBody {
  entries: McpEntry[];
}

/** What the builder needs to know about one entry that it cannot read off the node. */
export interface McpEntryContext {
  /** The resolved access — the entry's own, or its folder's, or nothing. */
  resolved: ResolvedMcpAccess;
  folderName: string;
  /** True when a secret of that kind is stored. Read by the caller, which owns the keychain. */
  hasPassword: boolean;
  hasPrivateKey: boolean;
  hasNotes: boolean;
  hasTotp: boolean;
  /** The connection string, if any, as stored. Read (`plainText`) and stripped here rather than by the caller. */
  dbConnection?: StoredSecret;
  /** Is this `creds://` token of the command a reference to things that the agent may view? Required: a caller that forgets it does not compile. */
  keepsReference: (token: string) => boolean;
  /** The names this entry depends on that the agent may view, then `HIDDEN_DEPENDENCY` once if it depends on one more: already resolved from ids by the caller. */
  dependsOn: readonly string[];
}

/** Is this entry visible to an agent at all? Everything else follows from the answer. */
export function isVisibleToAgents(access: McpAccess): boolean {
  return access.view === true;
}

/**
 * The second wall, and it is written ONCE.
 *
 * <p>An entry protected with its own PIN is not refused to an agent — it is ABSENT. An agent that
 * can see an entry it can never open will keep trying, and every attempt is a door somebody has to
 * answer for a value that was never going to be handed over.</p>
 *
 * <p><b>Applied at the LOOKUP as well as at the listing</b> *(a reviewer's finding)*. Filtering
 * enumeration alone leaves the way in that matters: an agent holding an id from a listing taken
 * before the entry was protected can ask for it directly. So a protected entry answers a direct
 * lookup exactly the way an entry that does not exist answers it, because to an agent it does
 * not.</p>
 */
export function hiddenFromAgents(node: TreeNode | undefined): boolean {
  return node?.details?.pinProtected === true;
}

/**
 * The connection string an agent is shown: the stored one without its password — and nothing for a
 * SEALED, DAMAGED or woven one (`secretOpener.plainText`: a value the parser reads as a value, or
 * nothing). An entry carrying the mark is hidden already; one whose mark was lost while the value stayed
 * sealed handed the agent the envelope itself until the typed-secrets plan (T3), and a damaged wrap was
 * still passed through as text until the E2 security review (finding 4) — a wrap is no address.
 */
const NOT_SHOWN = '(a connection string that is not shown: its password could not be told apart from the rest)';

function shownConnection(stored: StoredSecret | undefined, details: TypedDetails): string | undefined {
  const text = plainText(stored);
  return text === undefined ? undefined : (shownText(text, details) ?? NOT_SHOWN);
}

type TypedDetails = CloudFields & { readonly cloudScope?: string };

function shownText(text: string, details: TypedDetails): string | undefined {
  const engine = cloudEngineOf(details);
  return engine === undefined ? withoutPassword(text) : cloudShown(engine, text, details.cloudScope);
}

export function capabilitiesOf(access: McpAccess): McpCapabilities {
  const [, use, edit, create, del] = accessMask(access);
  return { use, edit, create, delete: del };
}

/**
 * One entry, reduced to what an agent may see.
 *
 * <p>Returns `undefined` when the entry is not visible, rather than an empty record: the caller
 * builds a list by filtering on this, so "not visible" and "visible but empty" can never be
 * confused into a row that should not be there.</p>
 */
export function mcpEntryFor(node: TreeNode, context: McpEntryContext): McpEntry | undefined {
  const details = node.details;
  if (details === undefined || !isVisibleToAgents(context.resolved.access)) {
    return undefined;
  }
  return {
    id: node.id,
    name: node.name,
    kind: resolveKind(details),
    folder: context.folderName,
    ...visibleFields(details, context.keepsReference),
    connectionString: shownConnection(context.dbConnection, details),
    hasPassword: context.hasPassword,
    hasPrivateKey: context.hasPrivateKey,
    hasNotes: context.hasNotes,
    hasTotp: context.hasTotp,
    codeAccessEnabled: codeAccessOf(details),
    dependsOn: [...context.dependsOn],
    can: capabilitiesOf(context.resolved.access),
  };
}

/** Config entries only: whether a code-access key was minted. Other kinds say nothing. */
function codeAccessOf(details: EntityMetadata): boolean | undefined {
  return details.isConfig === true ? details.configKeyHash !== undefined : undefined;
}

/**
 * The fields taken off the stored record, named one by one.
 *
 * <p>Separate from the assembly above so the list of what crosses the wire reads as a list. A
 * new field on `EntityMetadata` does not appear here by itself, which is the intended
 * direction: adding one to this answer should be a decision somebody made.</p>
 */
function visibleFields(details: EntityMetadata, keepsReference: (token: string) => boolean): Partial<McpEntry> {
  return {
    host: blankToUndefined(details.host),
    port: details.port,
    user: blankToUndefined(details.user),
    dbType: blankToUndefined(engineWordOf(details)),
    vpnType: blankToUndefined(details.vpnType),
    command: shownCommand(blankToUndefined(details.command), keepsReference),
    scriptLanguage: blankToUndefined(details.scriptLanguage),
  };
}

/** The command as the agent reads it: a token that is not kept is the placeholder; no command stays no command. */
function shownCommand(command: string | undefined, keepsReference: (token: string) => boolean): string | undefined {
  return command === undefined ? undefined : listedCommand(command, keepsReference);
}

/** An empty string on the wire says "there is one, and it is nothing", which is never true here. */
function blankToUndefined(value: string | undefined): string | undefined {
  return value === undefined || value.trim().length === 0 ? undefined : value;
}

/**
 * Just the reads this needs — so the unit test does not build a StorageManager.
 *
 * <p>The same narrow-interface shape `maskEntries.ts` uses next door, and for the same reason:
 * a module that takes the whole storage manager is a module whose test has to build one.</p>
 */
export interface McpVaultSource {
  getAccounts(): readonly { accountId: string; email?: string }[];
  getNodes(accountId: string): readonly TreeNode[];
  getNode(accountId: string, id: string): TreeNode | undefined;
  getPassword(accountId: string, entityId: string): Thenable<StoredSecret | undefined>;
  getPrivateKey(accountId: string, entityId: string): Thenable<StoredSecret | undefined>;
  getNotes(accountId: string, entityId: string): Thenable<StoredSecret | undefined>;
  getTotp(accountId: string, entityId: string): Thenable<StoredSecret | undefined>;
  getDbConnection(accountId: string, entityId: string): Thenable<StoredSecret | undefined>;
}

/**
 * Every entry, in every account, that somebody opened to agents.
 *
 * <p><b>Filtered before it is read.</b> The keychain reads that answer `hasPassword` happen only
 * for entries that passed the switch, so a vault nobody has opened to agents costs zero of them
 * however large it is. An entry that IS open costs five, which is the same budget
 * `maskEntriesFor` spends per grant and for the same reason: they are the entries whose
 * existence the person deliberately disclosed.</p>
 *
 * <p>Resolution goes through `resolveMcpInTree`, which is the same road the tree row and the
 * card take — inheritance from the folder, and nothing at all inside the Trash.</p>
 */
export async function visibleMcpEntries(source: McpVaultSource): Promise<readonly McpEntry[]> {
  const found: McpEntry[] = [];
  const keepsReference = referenceKeeper(source);
  for (const { accountId } of source.getAccounts()) {
    const byId = (id: string): TreeNode | undefined => source.getNode(accountId, id);
    for (const node of source.getNodes(accountId)) {
      const entry = await entryIfVisible(source, accountId, node, byId, keepsReference);
      if (entry !== undefined) {
        found.push(entry);
      }
    }
  }
  return found;
}

/**
 * The details of ONE agent-visible CONFIG entry, by id — the snippet route's supplier (T10).
 *
 * <p>Beside `visibleMcpEntries` so there is one visibility wall, not two: the same
 * `resolveMcpInTree` + `shown` pair decides, and an entry the listing would not show cannot be
 * named here either. Not-found, not-visible and not-a-config are one `undefined`,
 * deliberately.</p>
 *
 * <p>The search goes on for each account that has no VISIBLE config with the id, as `findUsableEntry` and `findFolder`
 * go on past a node that they may not show. A hidden node in an earlier account therefore answers as an id that
 * the account does not hold, and so does a visible node that is not a config (D1):
 * the answer never depends on what an earlier account holds under the id.
 * The first account with a visible config wins, in the order of `getAccounts`.</p>
 */
export function visibleConfigDetails(
  source: McpVaultSource,
  entityId: string,
): EntityMetadata | undefined {
  for (const { accountId } of source.getAccounts()) {
    const node = source.getNode(accountId, entityId);
    const details = node === undefined ? undefined : visibleConfigOf(node, (id) => source.getNode(accountId, id));
    if (details !== undefined) {
      return details;
    }
  }
  return undefined;
}

function visibleConfigOf(node: TreeNode, byId: (id: string) => TreeNode | undefined): EntityMetadata | undefined {
  const resolved = resolveMcpInTree(node, byId);
  return shown(node, resolved) && node.details?.isConfig === true ? node.details : undefined;
}

async function entryIfVisible(
  source: McpVaultSource,
  accountId: string,
  node: TreeNode,
  byId: (id: string) => TreeNode | undefined,
  keepsReference: (token: string) => boolean,
): Promise<McpEntry | undefined> {
  const resolved = resolveMcpInTree(node, byId);
  if (!shown(node, resolved)) {
    return undefined;
  }
  return mcpEntryFor(node, {
    resolved,
    folderName: folderNameOf(resolved, byId),
    keepsReference,
    ...(await storedSecrets(source, accountId, node.id)),
    dependsOn: dependencyNames(node, source, accountId, byId),
  });
}

/**
 * The one function that decides a `creds://` token in a listed command, built once for a listing: the product's own locator, given the candidates of §2.4 (the entries
 * that the agent may view, of each account with the token's address, whose folders that the token names exist and are open: `agentMayView` and `isOpenFolder`), and
 * `agentMayView` again, in the account of the entry that is found, as the second lock.
 */
function referenceKeeper(source: McpVaultSource): (token: string) => boolean {
  const nodes = { nodeOf: (accountId: string, id: string): TreeNode | undefined => source.getNode(accountId, id) };
  const wall: ReferenceWall = {
    locator: viewableLocatorForOneListing(vaultRefLocator(source), (accountId, entityId) => agentMayView(source, accountId, entityId), (accountId, entityId, count) => foldersOpen(nodes, accountId, entityId, count)),
    mayViewEntry: (accountId, entityId) => agentMayView(source, accountId, entityId),
  };
  return (token) => keepsReference(token, wall);
}

/** A folder is not an entry, and an entry nobody opened is not shown. */
function shown(node: TreeNode, resolved: ResolvedMcpAccess): boolean {
  return node.type === 'entity' && isVisibleToAgents(resolved.access) && !hiddenFromAgents(node);
}

/**
 * May the agent view this entry? The list's own question (`shown`), asked of one id in ONE account.
 *
 * <p>It reads the node in that account only and resolves the tree with a lookup bound to that account, so a folder walk
 * never leaves it. A missing node answers `false`. It has no reader in the lookups of rule A (they ask `shown` through
 * `verdictFor`); a refusal that is about a SECOND entry asks it.</p>
 */
export function agentMayView(source: Pick<McpVaultSource, 'getNode'>, accountId: string, entityId: string): boolean {
  const byId = (id: string): TreeNode | undefined => source.getNode(accountId, id);
  const node = byId(entityId);
  return node !== undefined && shown(node, resolveMcpInTree(node, byId));
}

/**
 * The name of the folder that the access came from, when the agent may view that folder (`isOpenFolder`); in each other case `''`, which is also
 * the answer for an entry at the root and for a parent id that points to no node.
 */
function folderNameOf(resolved: ResolvedMcpAccess & { folder?: TreeNode }, byId: (id: string) => TreeNode | undefined): string {
  const folder = resolved.folder;
  return folder !== undefined && isOpenFolder(folder, byId) ? folder.name : '';
}

/**
 * The five keychain reads, as five booleans and one string.
 *
 * <p>Read together rather than one at a time: they are independent, and a serial chain of five
 * cross-process reads per visible entry is the cost class this product has already removed from
 * the tree once. The connection string is the one value that comes back rather than a flag,
 * because the shaper strips its password and hands it on.</p>
 */
async function storedSecrets(
  source: McpVaultSource,
  accountId: string,
  entityId: string,
): Promise<Pick<McpEntryContext, 'hasPassword' | 'hasPrivateKey' | 'hasNotes' | 'hasTotp' | 'dbConnection'>> {
  const [password, privateKey, notes, totp, dbConnection] = await Promise.all([
    source.getPassword(accountId, entityId),
    source.getPrivateKey(accountId, entityId),
    source.getNotes(accountId, entityId),
    source.getTotp(accountId, entityId),
    source.getDbConnection(accountId, entityId),
  ]);
  return {
    hasPassword: password !== undefined,
    hasPrivateKey: privateKey !== undefined,
    hasNotes: notes !== undefined,
    hasTotp: totp !== undefined,
    dbConnection,
  };
}

/**
 * What an entry id means to an agent asking to USE it.
 *
 * <p>Three answers, because the middle one is the one worth having: an entry that the agent may
 * VIEW and may not use is a sentence a person can act on ("turn on Usable by agents"), while
 * collapsing it into "no such entry" would make the product look broken exactly when it is
 * working. An entry that the agent may not view is not in that class: it answers `undefined`, as
 * an id that does not exist does, so a refusal never names an entry that is not in the agent's list.</p>
 *
 * <p>Searched across every account, because an id is unique to a vault and an agent has no
 * account to name — it got the id from a list that had already merged them.</p>
 */
export type UsableEntry =
  // `action` is carried rather than passed again: the verdict was reached FOR an action, and a
  // caller that resolved a delete and then asked about a use would otherwise get an answer about
  // neither. Binding them makes that mismatch unrepresentable instead of merely unlikely.
  | { kind: 'usable'; accountId: string; node: TreeNode; access: McpAccess; action: string }
  | { kind: 'closed'; node: TreeNode; needed: McpRung }
  | undefined;

/** The usable arm, named, so a guard can narrow to it without restating its fields. */
export type UsableFound = Extract<UsableEntry, { kind: 'usable' }>;

/**
 * Find an entry by id and say whether an agent may use it.
 *
 * <p>Resolution goes through `resolveMcpInTree`, the same road the tree row, the card and the
 * list take — inheritance from the folder, and nothing at all inside the Trash. A synchronous
 * lookup on purpose: this runs before a consent modal, and nothing here reads a secret.</p>
 */
export function findUsableEntry(
  source: Pick<McpVaultSource, 'getAccounts' | 'getNode'>,
  entryId: string,
  action: string,
): UsableEntry {
  for (const { accountId } of source.getAccounts()) {
    const found = lookedUp(source, accountId, entryId, action);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/**
 * The same source with `getAccounts` answering one row, or none: how a Remote Bridge's lookup is kept to the
 * account of its context. `findUsableEntry` searches every account because an id is unique to a vault, and a
 * bridge has no business in an account that is not its own.
 */
export function accountOnly(
  source: Pick<McpVaultSource, 'getAccounts' | 'getNode'>,
  accountId: string,
): Pick<McpVaultSource, 'getAccounts' | 'getNode'> {
  return {
    getAccounts: () => source.getAccounts().filter((account) => account.accountId === accountId),
    getNode: (account, id) => source.getNode(account, id),
  };
}

/**
 * One account's answer.
 *
 * <p>Each entry that is not shown (`shown`: no `view`, in the Trash, a PIN of its own, not an entry) answers
 * `undefined` — the same answer a made-up id gets — rather than `closed`. "Closed" would tell an agent the
 * entry exists, name it, and say which switch to ask for. The test is `shown`, in `verdictFor`.</p>
 */
function lookedUp(
  source: Pick<McpVaultSource, 'getAccounts' | 'getNode'>,
  accountId: string,
  entryId: string,
  action: string,
): UsableEntry {
  const node = source.getNode(accountId, entryId);
  return node === undefined ? undefined : verdictFor(accountId, node, (id) => source.getNode(accountId, id), action);
}

/**
 * Which switch an action needs.
 *
 * <p>Not every action sits on the same rung, and the ladder is the whole point: `rotate`
 * replaces a stored secret, which is <b>edit</b>, while running a command or opening a terminal
 * is <b>use</b>. Deciding this per action rather than once per call is what stops a rotation
 * riding in on a permission somebody granted for a read-only query.</p>
 *
 * <p>An action this table does not know asks for the HIGHEST rung it could be, not the lowest.
 * A verb added to the broker and forgotten here should fail closed.</p>
 */
export function switchForAction(action: string): McpRung {
  if (action === 'rotate') {
    return 'edit';
  }
  return KNOWN_USE_ACTIONS.has(action) ? 'use' : 'delete';
}

/** The verbs that are plain USE. Written out, so an unknown one falls through to the top rung. */
const KNOWN_USE_ACTIONS = new Set([
  'exec',
  'terminal',
  'endSession',
  'putImage',
  'query',
  'run',
  'exportEnv',
  'up',
  'down',
]);

function verdictFor(
  accountId: string,
  node: TreeNode,
  byId: (id: string) => TreeNode | undefined,
  action: string,
): UsableEntry {
  const resolved = resolveMcpInTree(node, byId);
  // Rule A: a node that the list would not show is not here either (the rung is asked only of a node that is shown).
  if (!shown(node, resolved)) {
    return undefined;
  }
  const needed = switchForAction(action);
  // The access is carried out rather than recomputed by whoever needs it next: the consent policy
  // and the ladder fingerprint both come from this same resolve, and a second walk is a second
  // chance to resolve it differently.
  return granted(resolved.access, needed, node)
    ? { kind: 'usable', accountId, node, access: resolved.access, action }
    : { kind: 'closed', node, needed };
}

/**
 * Has this call's dialog already been answered — and may it be skipped at all?
 *
 * <p>Here rather than in `mcpHooks.ts`, which imports `vscode` and so cannot be a unit test. This
 * decides whether a credential is used with nobody watching, which is exactly the kind of rule this
 * repository keeps on the testable side of that line.</p>
 *
 * <p><b>A delete is never pre-consented, and the answer is not COMPUTED for one.</b> Deleting always
 * asks whatever the policy says, and `switchForAction` answers `'delete'` both for the delete verb
 * and for every verb it has never heard of — so a route added to the broker and forgotten in that
 * table fails closed here too, rather than inheriting a quiet path nobody meant to give it.</p>
 */
export function preConsentedFor(found: UsableEntry, stamps: ConsentStamps | undefined, now: number, serverEntityId?: string): boolean {
  if (!mayBeQuiet(found) || stamps === undefined) {
    return false;
  }
  const key = stampKey(found.accountId, found.node.id, serverEntityId);
  return !consentDue(found.access.ask ?? 'always', stamps.get(key, now), ladderKey(found.access), now);
}

/** Is this even a call a policy may speak for? A delete — and an unknown verb — never is. */
function mayBeQuiet(found: UsableEntry): found is UsableFound {
  return found?.kind === 'usable' && switchForAction(found.action) !== 'delete';
}

/**
 * The access one entry resolves to right now — for the side that WRITES a stamp.
 *
 * <p>The reader gets its answer from the lookup it already made; the writer runs after a dialog and
 * has only ids, so it resolves again. The same road either way, which is the point: a stamp
 * recorded against a ladder resolved differently from the one the next call resolves would ask
 * again forever, and one resolved more loosely would cover a grant nobody agreed to.</p>
 */
export function entryAccessFor(
  source: Pick<McpVaultSource, 'getNode'>,
  accountId: string,
  entityId: string,
): McpAccess | undefined {
  const node = source.getNode(accountId, entityId);
  return node === undefined ? undefined : resolveMcpInTree(node, (id) => source.getNode(accountId, id)).access;
}

/**
 * Is this rung on for this entry?
 *
 * <p>Four of the five are a boolean. Deleting is not: the `own` scope means "only what the agent
 * itself created", so the answer depends on the ENTRY as well as the switch — which is what
 * `mayDelete` is for, and why a plain `access.delete !== undefined` would have let an agent bin
 * a production key on a permission granted for tidying up after itself.</p>
 */
function granted(access: McpAccess, needed: McpRung, node: TreeNode): boolean {
  if (needed !== 'delete') {
    return access[needed] === true;
  }
  return mayDelete(access, node.details?.mcpCreatedByAgent === true);
}

/**
 * Dependencies as NAMES, never ids, and only the names of entries that the agent may view.
 *
 * <p>An id means nothing to an agent — it cannot look one up, because the only thing that
 * resolves ids is the vault it is not allowed to enumerate. A name is what appears in the
 * consent modal it will trigger next, so the two halves of the conversation match.</p>
 *
 * <p><b>A dependency that the agent may not view is not named</b>: an entry with no
 * switch, a PIN of its own or in the Trash, and a folder, are not `shown`. They give ONE `HIDDEN_DEPENDENCY`, at the end, for any number,
 * so the list does not tell how many or where. <b>An id that no node has gives it too</b> (D2): if it stayed dropped, an agent could tell a
 * hidden dependency from a deleted one, and rule A says it must not. The wall is `agentMayView`, the account-aware question that the references of a command ask too, in the entry's own account.</p>
 */
function dependencyNames(node: TreeNode, source: Pick<McpVaultSource, 'getNode'>, accountId: string, byId: (id: string) => TreeNode | undefined): readonly string[] {
  const ids = node.details?.dependsOn ?? [];
  const named = ids.flatMap((id) => viewableName(id, source, accountId, byId));
  return named.length < ids.length ? [...named, HIDDEN_DEPENDENCY] : named;
}

/** The name of the entry that this id points to when the agent may view it, as a list of one; no node, a folder and a hidden entry give none. */
function viewableName(id: string, source: Pick<McpVaultSource, 'getNode'>, accountId: string, byId: (id: string) => TreeNode | undefined): string[] {
  const target = byId(id);
  return target !== undefined && agentMayView(source, accountId, id) ? [target.name] : [];
}

/**
 * A person answered a dialog for this entry. Record it — but only where it will be read, and only
 * for the grant they were actually shown.
 *
 * <p>Here rather than in `mcpHooks.ts` for the same reason `preConsentedFor` is, and it is the
 * writing half of the same rule: both decide whether a later call goes quiet, and both are reached
 * by `node:test` because this module imports no `vscode`.</p>
 *
 * <p>Only under a policy that remembers anything — asked through `remembersConsent` rather than
 * compared here, so a fourth cadence added to `consentDue` cannot become one whose dialog is
 * answered and never recorded.</p>
 *
 * <p><b>`expected` is the ladder the LOOKUP resolved, and a mismatch refuses the write.</b> A
 * person can be looking at the dialog while a sync, or another window, widens that entry — and
 * resolving again at this moment would stamp the WIDER grant, so a later call could go quiet for
 * access nobody was ever asked about. When the two disagree the answer is simply not remembered,
 * which costs one more dialog and is the only direction that cannot grant anything.</p>
 *
 * <p><b>`serverEntityId` is the Remote Bridge the dialog was answered through</b> (E1.4), and the stamp lands under that
 * server's key and no other: an answer given through one server is not an answer given to another, nor to local use.
 * Absent, the key is the local one, byte for byte.</p>
 *
 * <p>Returns the write rather than dropping it: a rejected update would otherwise be an unobserved
 * failure, and a window closing straight after the answer could lose it.</p>
 */
export function rememberMcpConsent(
  source: Pick<McpVaultSource, 'getNode'>,
  stamps: ConsentStamps,
  accountId: string,
  entityId: string,
  expected: string,
  now: number,
  serverEntityId?: string,
): Promise<void> {
  const access = entryAccessFor(source, accountId, entityId);
  if (!worthRemembering(access, expected)) {
    return Promise.resolve();
  }
  return stamps.remember(stampKey(accountId, entityId, serverEntityId), expected, now);
}

/**
 * Does an Allow on this entry write a stamp? The one expression the side that WRITES a stamp
 * (`worthRemembering`) and the side that SAYS one will be written (the dialog's coverage) both read.
 */
export function remembersFor(access: McpAccess): boolean {
  return remembersConsent(access.ask ?? 'always');
}

/** A policy that consults a stamp, on a grant that still reads the way it did when it was shown. */
function worthRemembering(access: McpAccess | undefined, expected: string): boolean {
  return access !== undefined && remembersFor(access) && ladderKey(access) === expected;
}
