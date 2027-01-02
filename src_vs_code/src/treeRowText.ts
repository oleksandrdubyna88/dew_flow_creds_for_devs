import { DEFAULT_SSH_PORT } from './sshCommand';
import { describeRemaining, hasLifetime } from './entityExpiry';
import { clockUntil } from './requestTime';
import type { OpenWindow, WindowScope } from './allowWindows';
import { PROMPTS_PAUSED_ROW } from './sshAgentTexts';
import { normalizeTags } from './sshOptions';
import { EntityMetadata, FolderType, TreeNode } from './types';
import { canConnectSsh } from './entityKind';
import { plainLogin } from './entryLogin';
import { dbEngineOf } from './dbEngine';
import { hostIsAField } from './agentKindFields';
import { canStartVpn } from './vpnLauncher';

/**
 * The grey text beside an entity's name in the tree: what it connects to, and its tags.
 *
 * <p>Carved out of `treeDataProvider.ts` when tags pushed that file past the 800-line limit —
 * and the same reason `entityText.ts` was carved out of `dialogs.ts`: this is a pure function of
 * a node, so as a separate module it is a unit test instead of something only reachable through
 * a stubbed `vscode`.</p>
 *
 * <p>What it renders is the same text the tree filter matches on (`treeSearch.nodeHaystack`),
 * and that is not a coincidence — it is the rule: <b>if the row does not say it out loud, typing
 * it will not find it</b>. Nothing secret belongs in either.</p>
 *
 * <p>One exception, on purpose: the SSH key's open-window label ({@link signWindowLabel}) is LIVE state — whether
 * the agent signs without asking right now — not a property of the record. It is drawn on the row and is NOT
 * part of the filter text: a search for "without asking" must not find a row for a minute and then lose it.</p>
 */

/** `#prod #eu-west` — normalized, so a tag arriving by sync cannot render as anything else. */
export function tagLabel(node: TreeNode): string {
  return normalizeTags(node.details?.tags)
    .map((tag) => `#${tag}`)
    .join(' ');
}

/** What this entity connects to: `user@host:port`, or the kind when there is no host. */
// eslint-disable-next-line complexity -- one branch per entity kind; moved verbatim from treeDataProvider
export function baseTarget(node: TreeNode): string {
  const d = node.details;
  if (d?.isDb && !d.host) {
    return dbEngineOf(d) ?? 'db';
  }
  if (d?.isVpn && !d.host) {
    return d.vpnType ?? 'vpn';
  }
  // A host an agent put on a kind that has none is not what the entry connects to (§4.5).
  if (!d?.host || !(hostIsAField(d) || d.isDb === true)) {
    return '';
  }
  const target = d.user ? `${d.user}@${d.host}` : d.host;
  return d.port !== undefined && d.port !== DEFAULT_SSH_PORT ? `${target}:${d.port}` : target;
}

/** The whole description: the target, then the tags, separated so neither reads as the other. */
export function describeTarget(node: TreeNode): string {
  return [baseTarget(node), tagLabel(node)].filter((part) => part.length > 0).join('  ');
}

/** The phrase before the time, per scope: what the open window lets through without asking. */
const WINDOW_PHRASE: Readonly<Record<WindowScope, string>> = {
  all: 'signs without asking until',
  login: 'logins without asking until',
};

/**
 * What an open signing window says on its key's row: `signs without asking until 12:10`, and for a login window
 * `logins without asking until 18:40` — both, in that order, when both are open; nothing when none is (#197, E2.2).
 *
 * <p>Pure: `windows` is what `SshAgentManager.windowsFor` answered NOW (so it already holds only the windows the
 * gate would honour), and the zone is a number. The time is the window's end, which is stable until it passes —
 * the manager's expiry timer, not a clock in the tree, is what repaints the row when it does.</p>
 */
export function signWindowLabel(windows: Readonly<Partial<Record<WindowScope, Pick<OpenWindow, 'until'>>>>, now: number, offsetMinutes: number): string {
  return (['all', 'login'] as const)
    .flatMap((scope) => {
      const window = windows[scope];
      return window === undefined ? [] : [`${WINDOW_PHRASE[scope]} ${clockUntil(window.until, now, offsetMinutes)}`];
    })
    .join('  ·  ');
}

/**
 * The whole grey description of an entity row: what it points at, then — for a short-lived entry — how long it
 * has, then a rotated value that is waiting, then an open SSH window, then *prompts paused* (#260).
 *
 * <p>Deliberately in the description rather than as a second icon tint: the tint already means "has previous
 * versions", and one channel carrying two meanings tells you neither. Same separator the account row uses.</p>
 */
export function entityDescription(node: TreeNode, now: number, waitingDescription: string, signWindow: string, promptsPaused = false): string {
  return [describeTarget(node), describeRemaining(node, now), waitingDescription, signWindow, promptsPaused ? PROMPTS_PAUSED_ROW : ''].filter(Boolean).join('  ·  ');
}

/**
 * A folder row's context value: `folder`, or `folder:trashed` inside the Trash (Restore leads), and `:runall` last on a
 * Terminal folder that is not in the Trash (the green arrow, `credSshManager.runFolder`).
 */
export function folderContextValue(
  trashed: boolean,
  asksForPin: boolean = false,
  /**
   * A corporate project folder this person may not rename, move or delete (epic 3).
   *
   * <p>The menu is DISCOVERABILITY: hiding the entries is what stops somebody reaching for one, and
   * it is not what stops the operation — F2, the Delete key and the command palette all reach the
   * handler without a menu, so the refusal lives there too (`moveGate.refuseProjectFolderChange`).</p>
   */
  locked: boolean = false,
  /**
   * The folder's type, which decides `:runall`. The type rather than a boolean, so that which folders run is decided
   * here, beside the other tokens. Optional with no default: a default value counts towards the complexity limit, and
   * this function is at it.
   *
   * <p>Discoverability too: F2 and the palette reach the handler with no menu, so `folderTarget` refuses there as well.</p>
   */
  folderType?: FolderType,
): string {
  // One token per fact, in a fixed order, so `folder`, `folder:trashed` and `folder:asksforpin`
  // stay byte-identical to what every `viewItem` clause in package.json already matches. `:runall`
  // is last, and the clauses that read a plain row exactly take `(:runall)?`, so a Terminal folder keeps every item of a plain one.
  return ['folder', flag('trashed', trashed), flag('asksforpin', asksForPin), flag('locked', locked), flag('runall', folderType === 'terminal' && !trashed)]
    .filter((token) => token !== '')
    .join(':');
}

/** The token when the fact is true, and nothing when it is not. */
function flag(token: string, on: boolean): string {
  return on ? token : '';
}

/**
 * The colon-joined capability tokens a row's context menu is keyed on — `entity:ssh:pwd`,
 * `entity:vpn:vpnrun:shareable`, and so on. Every `viewItem` regex in `package.json` reads this
 * string, so it decides which of the forty-odd commands are offered on a row.
 *
 * <p>Moved out of `getTreeItem` because an entity is about to be renderable in TWO places: its
 * own row, and again under whatever it is a dependency of. Those two rows must offer the same
 * menu — an entity you can Connect to is one you can Connect to wherever you are looking at it
 * from — and the only way to guarantee that is one implementation, not two ladders that agree
 * today. It is pure, so it is now a unit test rather than something reachable only through a
 * stubbed `vscode`.</p>
 */
/**
 * `:mixed` on a record with a woven field — what hides *Edit* from the menu.
 *
 * <p>The form would put the woven value where the original belongs and a save would weave it again.
 * `entityEditCommands` refuses as well; this only stops the person being OFFERED something that will
 * be refused. See `mixedFieldGuard.ts`.</p>
 */
function mixedToken(details: EntityMetadata | undefined): string {
  return details?.hasMixedField === true ? ':mixed' : '';
}

/**
 * `:noexport` on an entry marked *Not for export* (#122) — what hides *Share with…* and *Export /
 * Share Externally…* on its row. Only a hint: both handlers refuse on their own, since a
 * multi-selection anchored on an unmarked row reaches them anyway. A folder never wears it; the rest of it may still leave.
 */
function noExportToken(details: EntityMetadata | undefined): string {
  return details?.notForExport === true ? ':noexport' : '';
}

/**
 * The tokens that come from the KEYCHAIN rather than the record — both through the flag walk's
 * caches, since a row cannot read a secret while it is drawn: `:pwd` (*Copy Password*) and, since
 * issue #104, `:url` (*Open Site in Browser*) — plus, since issue #242, `:login` (*Copy Login*), which a
 * credential's stored login earns through the walk and an SSH or VPN entry's `user` earns off the record.
 */
function secretTokens(hasPassword: boolean, hasUrl: boolean, hasLogin: boolean): string {
  return (hasPassword ? ':pwd' : '') + (hasUrl ? ':url' : '') + (hasLogin ? ':login' : '');
}

/**
 * An SSH key row's tokens: `:key`, then `:agenton` or `:agentoff`, then `:signwindow` while a window is open, then
 * `:promptspaused` while the agent has paused the key's prompts (#260).
 *
 * <p>Two tokens for the agent rather than one, so Add and Remove are each offered only when they mean something —
 * the same shape the VPN start/stop pair uses. `:signwindow` is only there while a window is open: the menu offers
 * *Ask for Every Use Again* exactly then, and an open window is not a thing the record knows — the manager's book
 * does, so it comes in as live state, like `:bridged`.</p>
 */
function keyTokens(details: EntityMetadata, signWindowOpen: boolean, promptsPaused: boolean): string {
  return `:key${details.sshAgent === true ? ':agenton' : ':agentoff'}${signWindowOpen ? ':signwindow' : ''}${promptsPaused ? ':promptspaused' : ''}`;
}

// eslint-disable-next-line complexity -- one branch per capability; moved verbatim from treeDataProvider
export function entityContextValue(
  details: EntityMetadata | undefined,
  hasPassword: boolean,
  /** Whether a bridge is open to this entry right now — see the `:bridged` pair below. */
  bridged: boolean = false,
  /** In the Trash: *Restore* leads the menu (the owner, 2026-08-28). */
  trashed: boolean = false,
  /** A URL that would open, per the flag walk (issue #104) — `:url`, *Open Site in Browser*. */
  hasUrl: boolean = false,
  /**
   * An SSH signing window is open on this key right now (#197, E2.2) — `:signwindow`, *Ask for Every Use Again*.
   * Live state like `:bridged`, never the persisted `:agenton`.
   */
  signWindowOpen: boolean = false,
  /** A credential's stored login, per the flag walk (#242) — `:login`, *Copy Login*; an SSH or VPN `user` needs no flag. */ hasLogin: boolean = false,
  /** The agent paused this key's prompts (#260) — `:promptspaused`, *Resume SSH Agent Prompts*; live, like `:signwindow`. */ promptsPaused: boolean = false,
  /** A fingerprint or a security key opens the entry too, per the flag walk (#290) — `:authenticator`, *Remove Fingerprints and Security Keys…*. */ hasAuthenticator: boolean = false,
): string {
  let contextValue = trashed ? 'entity:trashed' : 'entity';
  // One named predicate instead of two spellings of "is this SSH?" — the tree used to ask
  // `details.host` here while `kindOf` asked `isSshEnabled` (audit S5).
  if (canConnectSsh(details)) {
    contextValue += ':ssh';
    // Two tokens, the same shape as the agent pair above, and for the same reason: the menu
    // must offer *Open Remote Bridge…* or *Close Remote Bridge*, never both and never the
    // wrong one. It used to offer "open" while a bridge was running — the command toggled and
    // the title did not, so somebody looking for "close" found nothing and had to click
    // "open" on an open bridge to reach the choice hidden behind it.
    //
    // A single `:bridged` would leave the open item needing "ssh and NOT bridged", which VS
    // Code expresses awkwardly and which shows BOTH items on any row whose value is stale.
    contextValue += bridged ? ':bridged' : ':nobridge';
  }
  if (details?.isSshKey) {
    contextValue += keyTokens(details, signWindowOpen, promptsPaused);
  }
  if (details?.isVpn) {
    contextValue += ':vpn';
    // A launcher makes ANY type startable (issue #103) — that is what naming one is for.
    if (canStartVpn(details)) {
      contextValue += ':vpnrun';
    }
  }
  if (details?.isDb) {
    contextValue += ':db';
  }
  if (details?.isTerminal) {
    contextValue += ':cmd';
  }
  if (details?.isScript) {
    contextValue += ':script';
  }
  if (details?.isConfig) {
    contextValue += ':config';
    // Two tokens rather than one, so Enable and Revoke are each offered only when they mean
    // something — the same shape the SSH-agent and VPN start/stop pairs use.
    contextValue += details.configKeyHash === undefined ? ':codeoff' : ':codeon';
  }
  if (details?.isPayment) {
    contextValue += ':payment';
  }
  contextValue += secretTokens(hasPassword, hasUrl, hasLogin || plainLogin(details) !== undefined);
  // From the plaintext flag, never from SecretStorage: the seed's presence is metadata,
  // the seed is not.
  if (details?.hasTotp === true) {
    contextValue += ':totp';
  }
  // Two tokens, the shape the agent/VPN/bridge pairs use: the menu offers *Protect with a PIN…* or
  // *Remove PIN Protection…*, never both. Read from the METADATA mirror, never from the keychain —
  // a tree row is drawn hundreds of times and a secret read per row per draw is not a tree.
  contextValue += mixedToken(details) + noExportToken(details) + protectionTokens(details, hasAuthenticator);
  // Burn Now… is offered on exactly these rows (the owner, 2026-08-28).
  contextValue += hasLifetime(details ?? {}) ? ':burnable' : '';
  return isShareable(details, hasPassword) ? `${contextValue}:shareable` : contextValue;
}

function protectionTokens(details: EntityMetadata | undefined, hasAuthenticator: boolean): string {
  if (details?.pinProtected !== true) {
    return ':pinoff';
  }
  return hasAuthenticator ? ':pinon:authenticator' : ':pinon';
}

/**
 * One suffix the menu can test, rather than a lookahead regex in `package.json` doing the
 * inclusion AND the sshkey exclusion — which nothing could test and nobody could read.
 */
// eslint-disable-next-line complexity -- a disjunction over the kinds that can be shared
function isShareable(details: EntityMetadata | undefined, hasPassword: boolean): boolean {
  return (
    details !== undefined &&
    details.isSshKey !== true &&
    (Boolean(details.host) ||
      details.isDb === true ||
      (details.isVpn === true && canStartVpn(details)) ||
      details.isTerminal === true ||
      details.isScript === true ||
      // Named explicitly rather than left to follow from `hasPassword`: a config HAS no password,
      // and until the body travelled, an entry that became shareable through a leftover one
      // delivered the password and left the document behind.
      details.isConfig === true ||
      // Named for the same reason `config` is: a payment instrument HAS no password
      // (`keepsPassword` refuses one), so it would never become shareable through `hasPassword`
      // — and a card is exactly the thing somebody sends a colleague. The CVV and the PIN are
      // stripped on the way out; that is `paymentRedaction.ts`'s job, not this predicate's.
      details.isPayment === true ||
      hasPassword)
  );
}

/**
 * A config whose body does not parse, said in the one channel a tree row has left.
 *
 * <p>`!!!` in front of the name. The icon already carries the agent-access ladder and the row
 * decoration already carries dependency colour, and `depDecorations.ts` states the rule both of
 * those follow: one channel carrying two meanings tells you neither. The label is what remains,
 * and three marks read as an alarm at any width, in any theme, without a colour that a
 * high-contrast theme might flatten.</p>
 *
 * <p>Pure, so what the row says is a unit test rather than something seen by clicking.</p>
 */
export function markInvalid(name: string, invalid: boolean): string {
  return invalid ? `!!!-${name}` : name;
}
