import type { BurnPolicy } from './entityExpiry';
import type { ConfigFormat } from './configFormat';
import type { PaymentForm } from './paymentForm';
import { McpAccess } from './mcpAccess';
import type { AgentKeyFacts, AgentWindow, LiveAgentWindow } from './agentBoard';
export type AuthProvider = 'microsoft' | 'google';

export type NodeType = 'folder' | 'entity';

/** Account profile as persisted (folders are derived from stored nodes). */
export interface StoredAccount {
  accountId: string;
  email: string;
  provider: AuthProvider;
}

/** Full profile shape used on the backup wire format. */
export interface AccountProfile extends StoredAccount {
  folders: TreeNode[];
}

/**
 * One argument of a CLI command, on its own row.
 *
 * <p>A row rather than a word in a string, because the thing people forget is not the
 * command — it is which value belongs to which environment and why. `note` is that
 * explanation; `disabled` keeps a flag you are not using now but will want back, instead
 * of making you retype it from memory.</p>
 */
export interface CommandArg {
  /** Script variables name their row (`${NAME}` in the body); terminal args have none. */
  name?: string;
  value: string;
  note?: string;
  disabled?: boolean;
}

/** Where a Terminal entry keeps Claude Code in tmux (#593): a typed host, not there when `sshEntityId` names the server, and a folder on it. */
export interface ClaudeTmux {
  host?: string;
  folder?: string;
}

/**
 * One port-forwarding rule — a ROW, like a command argument, for the same reason: it can be
 * kept and switched off without being retyped from memory next week.
 *
 * <p>`local` is ssh's `-L` (a port here reaches a service there); `remote` is `-R`
 * (a port there reaches a service here).</p>
 */
export interface PortForward {
  kind: 'local' | 'remote';
  /** Which local interface to bind. Absent means ssh's default (loopback). */
  bindAddress?: string;
  bindPort: number;
  host: string;
  hostPort: number;
  /** Kept, but not part of the connection. */
  disabled?: boolean;
  note?: string;
}

export interface EntityMetadata {
  id: string;
  name: string;
  /**
   * What this entity IS — the discriminant (audit A4). Optional in the type only because
   * records written before it existed do not carry it; every write stamps it, and
   * `resolveKind` in `entityKind.ts` is the one place allowed to fall back to the flags
   * below. Read it through `resolveKind`, never directly.
   */
  kind?: EntityKind;
  host?: string;
  user?: string;
  port?: number;
  sshKeyPath?: string;
  /** Public key content — non-sensitive, kept in globalState metadata. */
  publicKey?: string;
  /**
   * Id of another entity (same account) whose key is used for SSH.
   * Takes priority over this entity's own key/path when connecting.
   */
  sshKeyEntityId?: string;
  isSshEnabled: boolean;
  /**
   * Id of another entity (same account) reached FIRST, as ssh's `-J`.
   *
   * <p>A typed reference rather than a `ProxyCommand` string, deliberately: a hostname that
   * can carry `-oProxyCommand=` is the injection `sshCommand.ts` exists to refuse.</p>
   */
  jumpHostEntityId?: string;
  /** `-L` / `-R` rules, each a row that can be switched off. */
  portForwards?: PortForward[];
  /** `-A`: let the remote host use this machine's SSH agent. */
  agentForward?: boolean;
  /**
   * The pinned host key, as `<algorithm> <base64>` (audit B10).
   *
   * <p>Its presence is what turns `StrictHostKeyChecking` from `accept-new` — which accepts
   * an impostor silently on first contact — into `yes` against a known_hosts file built from
   * exactly this line.</p>
   */
  hostKey?: string;
  /** Free labels, shown on the row and matched by the filter. */
  tags?: string[];
  /** Marks this entity as an SSH key pair (enables "Install to system"). */
  isSshKey?: boolean;
  /** Marks this entity as a VPN (type + uploaded config file). */
  isVpn?: boolean;
  vpnType?: VpnType;
  /** Marks this entity as a database (type + connection string secret). */
  isDb?: boolean;
  dbType?: DbType;
  /** A database that is no {@link DbType}; read it through `dbEngine.ts`, which says why. */
  dbEngine?: string;
  /** The bucket, container or table that an entry of a cloud storage is bound to, or `*` (`cloudStore.ts`). */
  cloudScope?: string;
  /** Where its secret leads (`cloudSite`): shown in the question and compared with the secret before a request. */
  cloudSite?: string;
  /** Original filename of the uploaded VPN config (content is a secret). */
  vpnConfigFileName?: string;
  /**
   * A same-account Terminal entry that starts this VPN instead of the built-in composition
   * (issue #103) — its command, with `{config}` replaced by the materialized config path. A typed
   * reference like `sshKeyEntityId`: it can dangle (sync, import), and a dangling one falls back to
   * the built-in launcher with a warning. Stripped from a share; remapped on import.
   */
  vpnLauncherEntityId?: string;
  /** Marks this entity as a CLI command (the `terminal` kind). */
  isTerminal?: boolean;
  /** Marks this entity as a stored script (the `script` kind). */
  isScript?: boolean;
  /** The script's language, for highlighting. */
  scriptLanguage?: string;
  /** The script body; `${NAME}` placeholders reference `scriptVars`. */
  script?: string;
  /** The changeable parts, pulled out of the body — named rows. */
  scriptVars?: CommandArg[];
  /** Marks this entity as a stored configuration file (the `config` kind). */
  isConfig?: boolean;
  /** What it is validated and assembled as — see `configFormat.ts` for why a format, not a language. */
  configFormat?: ConfigFormat;
  /** What materialising it writes, e.g. `appsettings.Development.json`. The body is a SECRET. */
  configFileName?: string;
  /**
   * SHA-256 of the key an application uses to read this config, or absent when nobody has opened
   * it to code. Never the key itself — see `configKey.ts` for why only the hash is kept.
   */
  configKeyHash?: string;
  /** Marks this entity as a payment instrument (the `payment` kind). */
  isPayment?: boolean;
  /**
   * Which set of fields this payment instrument shows. A field of the RECORD rather than a kind of
   * its own — the three forms differ only in their fields, while the tree, the folders, the sharing
   * and the trash are identical. The same shape as `dbType` on a database.
   *
   * <p>The values themselves are ONE JSON secret under one keychain key (`paymentFields.ts`), so
   * nothing here is the card number. This says which form to DRAW, and it is plaintext metadata on
   * purpose: somebody reading it learns that you keep a card, which they knew when they opened the
   * folder called `payments`.</p>
   *
   * <p>This comment was cut to one line when the file was at its 800-line ceiling, and the code
   * review quoted the plan's own rule back — the next story touching this file needed an EXTRACTION,
   * not a trimmed comment. `isBackupBundle` moved to `backupBundleType.ts`, and the words came back.</p>
   */
  paymentForm?: PaymentForm;
  /** The base command, e.g. `aws sso login`. Arguments live in `commandArgs`. */
  command?: string;
  /** Arguments, one per row, each with an optional explanation. */
  commandArgs?: CommandArg[];
  /** What the command is for, shown under the input. */
  commandNote?: string;
  /**
   * The OS this command is written for — `windows`, `macos` or `linux` (issue #103). Set, it runs
   * in that OS's native shell and is refused on any other; absent (every entry written before
   * it existed), it keeps the window's default profile. A LOOSE string, never a closed list, so a
   * value a newer build writes does not make this one reject the entity — see `hostShell.asOsName`.
   */
  terminalOs?: string;
  /**
   * A same-account SSH entry this Terminal entry runs over (`PLAN_terminal_command_over_ssh.md`). A typed
   * reference like `vpnLauncherEntityId`: it can dangle; it is stripped from a share and an export, and
   * remapped on a backup import. Not set (or `''`) means the entry runs on this machine.
   */
  sshEntityId?: string;
  /** *Keep in tmux and start Claude Code* (#593): its presence is the checkbox, and it decides over `command` (`claudeTmux.ts`). */
  claudeTmux?: ClaudeTmux;
  /**
   * When this entry stops existing (ms epoch). Absent means it lives until deleted.
   *
   * <p>Expiry is a real delete when it comes — tombstone, every SecretStorage key, the
   * revision history — never a flag that leaves the secret in place. See entityExpiry.ts.</p>
   */
  expiresAt?: number;
  /** What ends this entry's life: a clock, one agent use, or this window closing. */
  burnPolicy?: BurnPolicy;
  /** Secret field -> terminal env variable NAME (values never travel; see envBinding.ts). */
  envBindings?: Record<string, string>;
  /**
   * This entry's password is stored WOVEN with a decoy, under a method only its owner knows.
   *
   * <p><b>Why a field on the entry rather than a mark inside the secret.</b> The PIN wrap carries
   * its mark in the value (`secretEnvelope.ts`) because it must: a wrap whose mark is lost is
   * ciphertext nobody can identify. Weaving is not encryption and does not have that failure — a
   * lost mark leaves the value whole and merely mislabelled, and the person can set the mark again.
   * So it lives here, where it syncs with the entry, shows on the card and in the form, and where
   * every reader of the password goes on reading a plain string.</p>
   *
   * <p><b>There is no way to turn it off, and that is the point.</b> Unweaving needs the method,
   * which is stored nowhere; a build that offered "switch this off" would be claiming it could do
   * something it cannot. A password is replaced, never unwoven — see the form.</p>
   */
  passwordWoven?: boolean;
  /**
   * The woven password's second half is the person's OWN value, not a decoy this build made up.
   *
   * <p>Only ever true beside `passwordWoven`, and cleared with it — a mark describing a weave that no
   * longer exists is worse than none, because this one is read where a leak is counted: a woven
   * password whose partner half is real costs TWO secrets rather than one, and the share and the
   * export have to be able to know that.</p>
   */
  passwordSecondOwn?: boolean;
  /**
   * This entry's secrets are wrapped under a PIN of its own — a MIRROR of the wrap, not the truth
   * about it. The truth is inside each value, where `readSecret` finds it; this exists because the
   * agent surfaces answer synchronously and cannot read a keychain per entry per listing. It fails
   * closed: missing when it should be set (the only drift a crash makes) leaves the entry listed,
   * where every automatic path still refuses its values with a reason. See `entityPin.ts`.
   */
  pinProtected?: boolean;
  /**
   * The person who SENT this had it protected — an instruction to ask, never a claim about a value.
   * Separate from `pinProtected`, which would be FALSE on the arriving copy: the sender unwraps
   * every value at share time. Spent by the accept flow. Why, at length: `secretClaims.ts`.
   */
  pinAskOnImport?: boolean;
  /**
   * *Not for export* (issue #122): *Share with…* and *Export / Share Externally…* leave this entry
   * behind — refused when it is the whole selection, left out and named inside a folder. Agents,
   * backup, sync and local use are unaffected. See `exportScope.ts`.
   */
  notForExport?: boolean;
  /** Display name of the encrypted attachment (content in SecretStorage). */
  attachmentFileName?: string;
  /** Write-time stamps (T27) — they move only when the FILE does; see attachmentMeta.ts. */
  attachmentSize?: number; attachmentChangedAt?: number; attachmentChangedBy?: string;
  imageSize?: number; imageWidth?: number; imageHeight?: number;
  imageChangedAt?: number; imageChangedBy?: string;
  /** Display name of the encrypted image (content in SecretStorage). */
  imageFileName?: string;
  /**
   * Serve this key through the extension's own SSH agent, so `ssh` and `git` can use it
   * without it ever being written to disk. A PREFERENCE, not a secret — it syncs, so a key
   * marked on one machine is served on the next one that unlocks it.
   */
  sshAgent?: boolean;
  /**
   * Whether a TOTP seed is stored for this entity (the seed itself is in SecretStorage).
   * A plaintext flag so the tree can offer *Copy One-Time Code* without a keychain read
   * per row — the same trade `isVpn` and `isDb` make for their menus.
   */
  hasTotp?: boolean;
  /**
   * Show the NEXT one-time code beside the current one in the read-only viewer.
   *
   * <p>A PREFERENCE, not a secret, and it syncs — the same trade `sshAgent` above makes: an entry
   * marked on one machine shows the pair on the next one that unlocks it. Binding a virtual MFA
   * device asks for two consecutive codes (Huawei Cloud, AWS, Alibaba, Oracle), and one code cannot
   * satisfy that however long you wait for it.</p>
   *
   * <p>Per entry and off by default, because the need is per service: with it on, the page holds a
   * code valid for up to two periods instead of one, which is a real widening of the viewer's
   * documented exception and is worth only where somebody asked for it.</p>
   */
  totpShowNext?: boolean;
  /**
   * This entry has at least one field stored woven with a decoy.
   *
   * <p>A plaintext flag for exactly the reason `hasTotp` above is one: the tree cannot read the
   * keychain per row. Which fields are woven, and their values, stay in the record — this says only
   * that the entry must not be opened in the edit form, because there is no original to put in it.</p>
   *
   * <p>Not a secret: "this entry is protected" is not the protection. What it buys is the menu item
   * being HIDDEN rather than offered and then refused.</p>
   */
  hasMixedField?: boolean;
  /**
   * Same-account entities this one DEPENDS ON — an SSH host that is unreachable without a VPN,
   * a password that belongs to a database behind one.
   *
   * <p>A typed reference like `jumpHostEntityId`, and unlike the two above it belongs to no
   * particular kind: anything can depend on anything. Ids arrive by sync, import and accepted
   * shares, so an entry here CAN dangle and a pair CAN point at each other. Nothing walks it
   * more than one hop, which is why there is no depth cap the way `resolveJumpChain` needs one;
   * a target that no longer exists is skipped at render time, never thrown on.</p>
   */
  dependsOn?: string[];
  /**
   * Run this entry's EXECUTABLE dependencies (Terminal entries with a command) before using it —
   * installer before launcher, launcher before the VPN (issue #103). Transitive only through a
   * dependency that says the same; see `dependencyRun.ts`. Stripped from a share, so a chain can
   * only be armed by the vault's own owner.
   */
  runDependencies?: boolean;
  /**
   * The shared tint, stamped on the entity that is DEPENDED ON — never on the edge, and never
   * on the dependent.
   *
   * <p>That placement IS the feature's central promise: pointing a second entity at this one
   * inherits the colour with nothing to choose, and changing it once changes every row that
   * refers here — because there is no second copy to go and update. One of
   * `DEP_COLOR_KEYS` (depColors.ts); a value this build does not recognise is ignored when
   * painting rather than rejected, so a vault written by a newer one still opens.</p>
   */
  depColor?: string;
  /**
   * What an agent may do with this entry through MCP. See `mcpAccess.ts` for the ladder.
   *
   * <p>Absence and emptiness mean different things and the difference is load-bearing: the field
   * being ABSENT means "ask the folder", an object with everything off means "decided here, and
   * the answer is nothing". An entry closed on purpose must not start obeying its folder again
   * the next time the folder is opened up.</p>
   */
  mcp?: McpAccess;
  /**
   * The agent created this entry itself. Only such entries are reachable by a delete permission
   * scoped to `own` — so "tidy up after yourself" works and "delete my production key" does not.
   */
  mcpCreatedByAgent?: boolean;
  notes?: string;
}

export type VpnType = 'openvpn' | 'wireguard' | 'ikev2' | 'l2tp' | 'other';

/** The entity kinds the form's Type selector offers. Adding one is a compile error in every
 * switch that must handle it — see `assertNever` in entityKind.ts. */
export type EntityKind = 'credential' | 'ssh' | 'sshkey' | 'vpn' | 'db' | 'terminal' | 'script' | 'config' | 'payment';

export const ENTITY_KINDS: readonly EntityKind[] = [
  'credential',
  'ssh',
  'sshkey',
  'vpn',
  'db',
  'terminal',
  'script',
  'config',
  'payment',
];


/**
 * How each kind is named and iconed in the UI.
 *
 * One table, because there were three: the entity form's type selector, the folder-type
 * picker, and the tree's icon chooser each carried their own copy. Adding `terminal`
 * reached two of them and the folder picker kept offering five types — so a folder of the
 * new kind could not be created at all, and the feature was unreachable for anyone whose
 * account already existed and therefore never got the new default folder.
 */
export const ENTITY_KIND_LABELS: Readonly<Record<EntityKind, { label: string; icon: string }>> = {
  credential: { label: 'Credential', icon: 'lock' },
  ssh: { label: 'SSH connection', icon: 'remote' },
  sshkey: { label: 'SSH key', icon: 'key' },
  vpn: { label: 'VPN', icon: 'shield' },
  db: { label: 'Database', icon: 'database' },
  terminal: { label: 'Terminal command', icon: 'terminal' },
  script: { label: 'Script', icon: 'file-code' },
  config: { label: 'Config file', icon: 'settings-gear' },
  payment: { label: 'Payment instrument', icon: 'credit-card' },
};

/** A folder's declared content type; 'any' = unrestricted. */
/** `project` is a folder-only type: a folder that carries the whole default set inside. */
export type FolderType = EntityKind | 'any' | 'project';


export type DbType = 'postgres' | 'mysql' | 'mssql' | 'mongodb';

export const DB_TYPES: readonly DbType[] = ['postgres', 'mysql', 'mssql', 'mongodb'];

export const VPN_TYPES: readonly VpnType[] = [
  'openvpn',
  'wireguard',
  'ikev2',
  'l2tp',
  'other',
];

/**
 * One node of a profile's credentials tree. Nodes are persisted FLAT in
 * `globalState` (no `children` written to storage); the tree shape is
 * derived from `parentId` at render time.
 */
export interface TreeNode {
  id: string;
  name: string;
  type: NodeType;
  parentId?: string | null;
  details?: EntityMetadata;
  children?: TreeNode[];
  /** Last modification time (ms epoch) — tiebreak for concurrent edits, and shown to the user. */
  updatedAt?: number;
  /** When this node was first created here (ms epoch). Absent on nodes older than 0.53. */
  createdAt?: number;
  /** Version vector (deviceId -> seq) — causal conflict resolution. */
  v?: Record<string, number>;
  /** Folders only: the entity kind this folder holds ('any' = unrestricted). */
  folderType?: FolderType;
  /**
   * Folders only: the corporate project this folder IS — set by the sync cycle from the person's
   * assignments, never by hand.
   *
   * <p><b>Orthogonal to `folderType`, deliberately.</b> `folderType: 'project'` already exists and
   * means something else entirely: a client-side template that scaffolds a set of default
   * subfolders when a folder is created. Reusing that value for a corporate assignment would give
   * one field two meanings on machines that already have folders created with it.</p>
   *
   * <p>Its presence is what locks the folder for a developer (`moveGate.ts`) and what story 4 will
   * bind into a share's AAD. Absent on every folder a person made themselves.</p>
   */
  projectId?: string;
  /**
   * Folders only: entries created here are asked for a PIN — a PREFERENCE, never a claim that the
   * folder is protected. Whether an ENTRY is protected stays derived from the entry; this closes the
   * one case derivation cannot, a folder the command ran on while empty. See `pinOnCreate.ts`.
   */
  folderAsksForPin?: boolean;
  /**
   * Entries: how many protection DECISIONS this entry has seen — +1 for every *Protect with a PIN…*,
   * *Remove PIN Protection…* and sealed share import, never for the door's healing (entry-PIN plan
   * §5.9, R6). The sync merge settles two machines that disagree, concurrently, about whether the
   * entry is sealed by the later decision (`syncPinRule.ts`). On the node rather than in `details`,
   * because an older build's Edit rebuilds `details` from an allow-list but keeps unknown node fields.
   */
  pinEpoch?: number;
  /** Manual position among siblings (folders); lower comes first. */
  sortOrder?: number;
  /**
   * Folders only: an agent made this one.
   *
   * <p>The mark the narrow delete scope keys on, exactly as `mcpCreatedByAgent` on an entry's
   * metadata does. It lives on the node because a folder has no metadata record to carry it.</p>
   */
  mcpCreatedByAgent?: boolean;
  /**
   * This folder is the account's trash. One per account, created on the first delete rather
   * than seeded up front — an empty Trash in a brand-new vault is a question nobody asked.
   * A flag rather than a `folderType`, deliberately: `folderType` dictates what kind of entity a
   * folder may hold, and the trash holds whatever was deleted; teaching the kind machinery about
   * a folder that accepts everything would touch the picker, the locked kind and `folderKindOf`.
   */
  isTrash?: boolean;
  /** Where it was when moved to the Trash (`null` = root) — *Restore* goes back there. Absent pre-0.80.6. */
  trashedFrom?: string | null;
  /**
   * Days after which an entry in the trash is deleted for real. Absent means kept until
   * emptied by hand. Lives on the folder rather than in VS Code settings because each account
   * has its own trash, and the choice has to travel with the vault to another machine — an
   * editor setting is about a machine, not an account.
   */
  trashRetentionDays?: number;
  /**
   * Folders only: what an agent may do with everything in here that has no answer of its own.
   *
   * <p>Inherited rather than applied once, deliberately — an entry created in this folder next
   * week gets the same permissions. "Apply to all now" would leave half a folder configured and
   * half not, with nothing on screen to tell them apart.</p>
   */
  mcp?: McpAccess;
  /**
   * Folders only: the colour this folder wears — a key of the dependency palette (`depColors.ts`),
   * written once by `ensureFolderColor` or by the folder form, and then kept.
   *
   * <p>A `string`, not a `DepColorKey`, deliberately: a key minted by a newer build must survive
   * this build's guard and its sync merge instead of rejecting the folder. It is painted only through
   * `folderColorKeyOf` (`folderColors.ts`), which is where an unknown key stops counting.</p>
   */
  folderColor?: string;
}

/** A person discovered on a vault location (folder or server). */
/**
 * Everyone in a team list except the account whose team is being shown.
 *
 * The list a transport returns is every vault owner it can see, INCLUDING the caller —
 * neither the server's `/api/team` nor the folder scan excludes you, because neither of
 * them knows which of your accounts is being looked at. So the account you are looking
 * at appeared under its own Team, offering to share a credential with itself.
 *
 * Your OTHER accounts deliberately stay. Sending a credential from a work vault to a
 * personal one is a real thing people do, and it is the only way to move one between
 * them; they keep `isSelf`, so the UI still marks them "(you)".
 *
 * Matched on the account id OR on email+provider, and both are needed: the folder
 * transport reports the real local account id, while the server transport keys members
 * by email and reports THAT as the id, so the ids never line up for it. Email alone
 * would be wrong in the other direction — the same address signed in through two
 * providers is two vaults, not one.
 */
export function teamOthers(account: StoredAccount, members: TeamMember[]): TeamMember[] {
  const sameEmail = (other: StoredAccount) =>
    other.email.toLowerCase() === account.email.toLowerCase();

  return members.filter(
    (m) =>
      m.account.accountId !== account.accountId &&
      !(sameEmail(m.account) && m.account.provider === account.provider),
  );
}

export interface TeamMember {
  account: StoredAccount;
  /** Vault file name — folder transport only. */
  fileName?: string;
  /** The location (folder path or server URL) this member was found in. */
  location: string;
  /**
   * What a share to this person is cryptographically bound to:
   * the accountId (folder transport) or the email (server transport).
   */
  shareKeyId: string;
  isSelf: boolean;
  /**
   * The projects this person is on, as the server reported them (epic 3).
   *
   * <p><b>Absent means "not told", never "none".</b> A folder or a git remote has no roster to ask,
   * and a server below contract 3 answers a row of one field — so `shareRule` treats an absent list
   * as no facts and refuses nothing on it. An EMPTY array is a fact: the server said this person is
   * on no project the caller can see.</p>
   */
  projectIds?: readonly string[];
}

/** A pending share addressed to one of MY accounts. */
export interface OwnedShare {
  /** The LOCAL account profile an accepted item is imported into. */
  accountId: string;
  /** The value the item's encryption is bound to (see TeamMember). */
  shareKeyId: string;
  item: ShareItem;
}

/** Element type of the sidebar tree. */
/** One bridge of the Bridges section (`bridgesSection.ts`): the board's entry, and whether THIS window holds it. */
export interface BridgeRowData {
  readonly key: string;
  readonly accountId: string;
  readonly nodeId: string;
  /** A `SessionState` of `bridgeSession.ts` other than `closed`. */
  readonly state: string;
  readonly here: boolean;
  /** A Close of it from the Bridges section is still running (absent: not). */
  readonly closing?: boolean;
}

export type TreeElement =
  /** The Bridges section, above the filter row (the owner, 2026-12-02): every bridge held on this PC, whichever window holds it. */
  | { kind: 'bridgesRoot' }
  /** One row of that section; `row: undefined` is its inert "No bridge is open" row. */
  | { kind: 'bridgeRow'; row: BridgeRowData | undefined }
  /** The SSH Agents section below it (#468): one row for each VS Code window whose agent has started, its keys inside. */
  | { kind: 'agentsRoot' }
  | { kind: 'agentWindow'; window: AgentWindow }
  | { kind: 'agentKey'; window: LiveAgentWindow; key: AgentKeyFacts }
  /** An inert row of that section: nothing serves an agent, keys not listed, a marked key that is not loaded. */
  | { kind: 'agentNote'; id: string; label: string; description?: string }
  /** The filter row, pinned above the first account. Carries no data — the term lives on
   *  the provider, so typing does not rebuild the element identity. */
  | { kind: 'search' }
  /** A blank, inert row between two roots (T29/T35) — VS Code's tree has no real separators.
   *  `beforeRowId` is the account it sits ABOVE — whether the row above it is another account
   *  or the shared root — and it exists to make the row's id unique. Two separators sharing an
   *  id would collapse into one row, because VS Code keys a row on its id. */
  | { kind: 'separator'; beforeRowId: string }
  | { kind: 'account'; account: StoredAccount }
  | { kind: 'node'; accountId: string; node: TreeNode }
  /** One kept previous version of an entity, addressed by its POSITION in that
   *  entity's history — the list is capped and rewritten in place, so an index stays
   *  valid where a copy of the revision would go stale. */
  | { kind: 'revision'; accountId: string; node: TreeNode; index: number }
  /** The "Depended on by" sub-tree root under a TARGET entity. A SIBLING of the revision rows,
   *  never a replacement: an entity may have both kept versions and dependents, and the two
   *  must be expandable at the same time. */
  | { kind: 'dependents'; accountId: string; node: TreeNode }
  /** One folder holding at least one dependent, listing ONLY those — not the folder's other
   *  contents. `folderId: null` is the account root, which has no folder to jump to, which is
   *  why it is told apart by that field rather than by a separate kind: the "go to folder"
   *  button is bound to `contextValue`, and this row simply never carries the one that has it. */
  | {
      kind: 'dependentsFolder';
      accountId: string;
      targetId: string;
      folderId: string | null;
      name: string;
      entities: readonly TreeNode[];
    }
  /** A dependent entity, at a SECOND position in the tree. The same record as its own row, a
   *  different row IDENTITY — the same trick `revision` plays, and for the same reason: VS Code
   *  keys expansion and selection on `TreeItem.id`, so two positions must not share one. */
  | { kind: 'dependentEntity'; accountId: string; targetId: string; node: TreeNode }
  | { kind: 'teamScope'; account: StoredAccount }
  /** The deployment itself — the second corporate section, above Team and only for an
   *  administrator. Each row carries the whole account rather than an id, for the reason
   *  `teamScope` does: `accountPick.ts` resolves a command target straight off the element, and a
   *  row that carried an id would send a right-click through a QuickPick asking which server. */
  | { kind: 'serverScope'; account: StoredAccount }
  | { kind: 'serverVersion'; account: StoredAccount }
  | { kind: 'serverVaults'; account: StoredAccount }
  | { kind: 'serverBackup'; account: StoredAccount }
  | { kind: 'teamMember'; member: TeamMember; viaAccountId: string }
  | { kind: 'sharedRoot' }
  | { kind: 'sharedSender'; email: string }
  | { kind: 'sharedItem'; share: OwnedShare };

/** One entity shared to this vault's owner (lives PLAINTEXT in the
 * envelope's `shares` array; salt/iv/tag/data encrypt the SharePayload
 * with scrypt(recipientAccountId + one-time share PIN)). */
export interface ShareItem {
  id: string;
  /** Sender email — stamped by the server, or taken from `from` on folders. */
  fromEmail: string;
  fromName?: string;
  /** Full sender account (folder transport; absent on server items). */
  from?: StoredAccount;
  entityName: string;
  entityKind: EntityKind;
  createdAt: number;
  salt: string;
  iv: string;
  tag: string;
  data: string;
  /** scrypt params of the sealed payload; absent = legacy N=2^15. */
  kdfN?: number;
  kdfR?: number;
  kdfP?: number;
  /** 2 = the label is GCM additional authenticated data (0.82); absent = a legacy, unbound share. */
  format?: number;
  /**
   * The corporate project this entity came out of (epic 3, format 4).
   *
   * <p>Optional for the reason `format` is: every share sent before this existed carries none, and a
   * share from outside every project folder still does. Bound into the AAD by the project form, and
   * carried verbatim by the server so its share rule can decide on it.</p>
   */
  projectId?: string;
  /**
   * Ed25519 signature over the share's transcript, and the key that made it.
   *
   * <p>Both optional, and that is the compatibility story: a share from an older
   * build has neither and is judged `unsigned` rather than rejected. `id` doubles
   * as the transcript's `shareId` — it is already a fresh UUID per share, so
   * there was no reason to add a second one.</p>
   *
   * <p>Only meaningful on the folder transport. The server stamps the sender from
   * a verified token, which is strictly stronger and needs no key distribution.</p>
   */
  signature?: string;
  senderPublicKey?: string;
}

/** What a share item decrypts to. */
export interface SharePayload {
  node: TreeNode;
  secrets: {
    password?: string;
    privateKey?: string;
    vpnConfig?: string;
    dbConnection?: string;
    notes?: string;
    /** The canonical `otpauth://` URI — the seed and its parameters, one string. */
    totp?: string;
    /** A config file's contents. What stays behind is `configKeyHash` — see `shareFormat.ts`. */
    config?: string;
    /** A credential's login/URL, as the JSON the vault stores. */
    fields?: string;
    /**
     * A payment instrument's fields, as the JSON the vault stores — **carrying only what
     * `SHARE_SAFE` names**. `paymentRedaction.ts` owns that allowlist and the reason a share is the
     * only stripping direction of the six.
     *
     * <p>An ALLOWLIST rather than "minus the CVV and the PIN", because an exclusion list leaks by
     * default: the next sensitive field added to a payment record would travel because nobody
     * remembered to exclude it. Sharing a card IS the feature — a colleague needs the number and the
     * expiry — and what stays behind is what is only ever proof the holder is present, plus a woven
     * phrase, which a recipient could not unweave anyway.</p>
     *
     * <p>Redacted at BOTH ends through that one function: this field arrives from somebody else's
     * process, so the guarantee has to hold for what arrives and not merely for what we send.</p>
     */
    payment?: string;
  };
  /** Folder chain (shared folder inclusive) recreated on accept. */
  folderPath?: Array<{ name: string; folderType?: FolderType }>;
}

/**
 * The sender's receipt for one share they posted, as the server returns it.
 *
 * <p>A receipt, never a second copy: no `salt`, `iv`, `tag` or `data`. The sealed payload exists
 * once, in the recipient's inbox — putting it here too would double the exposure of every share
 * to buy a listing that does not need it.</p>
 */
export interface SentShare {
  id: string;
  toEmail: string;
  entityName: string;
  entityKind: string;
  createdAt: number;
}

/**
 * The runtime guards live in `typeGuards.ts` and are re-exported here.
 *
 * <p>That file was created the FIRST time this one hit its ceiling, for the small shape checks the
 * big guards are built from; the big guards followed the second time. Everything above this line
 * is a type and is erased at build; everything there is a function that RUNS, against data another
 * build or another person wrote. No caller had to move.</p>
 */
export * from './typeGuards';

/**
 * And `withOwnId`, for the same reason and by the same route.
 *
 * <p>It is not a guard — it repairs one thing a guard cannot see, a node whose record names a
 * different id — but it runs at the same door, on the same data another build wrote, and its
 * callers are `storageManager` and `shareInbox`, both of which already import from here. Re-exported
 * rather than imported directly because `storageManager.ts` is under the size ratchet
 * (`.size-baseline.json`): an exempted file may shrink and never grow, and an import line is growth.
 * The rationale lives at the definition, in `nodeOwnId.ts`.</p>
 */
export * from './nodeOwnId';
