import { dbEngineOf } from './dbEngine';
import { zoomControlHtml, zoomScript } from './zoomControl';
import { COPY_ICON as SHARED_COPY_ICON, escapeHtml, jsonForScript } from './webviewHtml';
import { cliCommandFor } from './cliCommandText';
import { urlRow } from './siteUrlView';
import * as crypto from 'node:crypto';
import { describeMcpSource } from './viewerOptions';
import { mcpBarHtml } from './mcpSwitches';
import { DbConnParts } from './dbConnString';
import { CommandArg, EntityMetadata } from './types';
import { commandRowLabel, normalizeArgs } from './commandLine';
import { CopiedLine, claudeRowsHtml, commandRowsOf, noteRowOf } from './entityCommandRows';
import { highlightScript, resolveScriptEnv } from './scriptRender';
import { configCodePanel, depthNote, highlightSnippet } from './configCodePanel';
import {
  DEFAULT_SNIPPET_LANGUAGE,
  SnippetContext,
  SnippetVariant,
  snippetFor,
  snippetLanguage,
} from './configSnippet';
import { CONFIG_KEY_ENV } from './configKey';
import { configFileNameFor } from './configFile';
import { FORM_SECTIONS } from './formSections';
import { AgentDoors, agentDoorRows } from './agentDoors';
import { WINDOWS_OPENSSH_DIR } from './sshProgram';
import { describeAttachment } from './attachmentMeta';
import { Revision, summarizeRevision } from './revisionHistory';
import { BINDABLE_FIELDS, BindableField } from './envBinding';
import { TotpSnapshot } from './totp';
import { PaymentFields } from './paymentFields';
import { PaymentCardView } from './paymentViewMessages';
import { SECOND_LABELS, SecondValues } from './secondValues';
import { viewWeaveScripts } from './viewWeaveScripts';
import { paymentCardMarkup } from './paymentViewCard';
import { notForExportViewNote, wovenViewNote } from './generalNotes';
import { PAYMENT_FIELD_LABELS } from './paymentFields';
import { WOVEN_ROW_NOTE, wovenRowMarkup } from './wovenRow';
import { methodOrder } from './phraseLayout';
import { entityViewStyles } from './entityViewStyles';
import { normalizeForwards, normalizeTags, renderForward } from './sshOptions';
import { EntityFields } from './entityFields';
import { hostIsAField } from './agentKindFields';

/**
 * The read-only entity viewer as PURE markup: options in, one HTML string out.
 *
 * <p>Split from `entityViewPanel.ts` the way `entityFormPage.ts` is split from
 * `entityFormPanel.ts`, and for the same reason — repo rule 3. Everything here is `vscode`-free,
 * so the page it builds can be asserted on directly instead of through a webview nobody can open
 * in a test. The `vscode.postMessage` calls below are the BROWSER-side api from
 * `acquireVsCodeApi()`, inside a script string; they are not this module importing anything.</p>
 *
 * <p>What made the split worth doing rather than merely tidy: the viewer grew a second column in
 * 0.77.0 and kept the one-column body width, so every column rendered at half width and no test
 * could see it. A layout that only a person can check is a layout that regresses between the
 * times a person looks.</p>
 */

export interface EntityViewOptions {
  details: EntityMetadata;
  keySourceName?: string;
  /** A second line under the title — the revision viewer's "version replaced at …". */
  subtitle?: string;
  /** A credential's login and URL — encrypted at rest, in clear here (the owner, 2026-08-28). */
  fields?: EntityFields;
  /** The tree's own words for a short-lived entry — "expires in 3 h", "until VS Code closes". */
  lifetime?: string;
  /** CLI aliases pointing at this entry (T23a) — the reverse of the alias map, caller-resolved. */
  cliAliases?: readonly string[];
  /** Every other door an agent has to this entry (T24b) — shown beside the switches' summary. */
  agentDoors?: AgentDoors;
  /** The text-zoom offset (T28), from `credSshManager.uiScale`. */
  uiScale?: number;
  hasPassword: boolean;
  /** Whether a SECOND password is stored (#52) — the fact, never the value. */
  hasSecondPassword?: boolean;
  hasPrivateKey: boolean;
  hasVpnConfig: boolean;
  hasDbConnection: boolean;
  /** Resolved note (from SecretStorage), shown read-only with copy. */
  notes?: string;
  /**
   * The config file's contents (from SecretStorage), shown read-only with copy.
   *
   * <p>A secret, and it reaches the viewer the same way `notes` does. That is a deliberate
   * exception to "the read-only viewer never receives a secret value", and it is the same
   * exception notes already are: this entry's whole content IS the thing somebody opened it to
   * look at, and a viewer that showed a config entry as a name and two dates — which is what it
   * did — is a viewer that cannot view the one kind it was opened for.</p>
   */
  config?: string;
  /** Parsed parts of the stored connection string (password not included). */
  dbParts?: DbConnParts;
  /** The shown port is the type's default, not explicit in the string. */
  dbPortIsDefault: boolean;
  dbHasPassword: boolean;
  sshCommand?: string;
  /** The NAME of the jump-host entity, resolved by the caller — the id means nothing to a reader. */
  jumpHostName?: string;
  /** The NAME of the SSH entry a Terminal entry runs over, resolved by the caller. */
  sshLinkName?: string;
  /** What the command rows show for a Terminal entry, read by the caller with storage (E2.S1): the line, the trust line and its note, or why not. */
  sshCopy: CopiedLine;
  /** `SHA256:…` of the pinned host key, the string a server prints about itself (audit B10). */
  hostKeyFingerprint?: string;
  /**
   * What an agent may do with this entry, already resolved — and WHERE that answer came from.
   *
   * <p>The source is the half the form does not need. There you can see whether the switches
   * were touched; here there are no switches, so "visible · usable" reads identically whether
   * somebody chose it on this entry or its folder decided it. Said in words, or the card lies
   * the same way in both cases.</p>
   */
  mcp?: { summary: string; source: 'entity' | 'folder' | 'none'; folderName?: string; mask: boolean[] };
  resolveSecret: (
    field: 'password' | 'privateKey' | 'vpnConfig' | 'dbConnection' | 'dbPassword' | 'totp',
  ) => Thenable<string | undefined>;
  /**
   * The live one-time code — the SECOND deliberate exception to "the viewer never receives a
   * secret", for the same reason as the image preview: a code that has to be READ cannot
   * round-trip through the host. What travels is the derived code, which expires within the
   * period; the seed it was derived from never does. Undefined when there is no seed.
   */
  totp?: () => Thenable<TotpSnapshot | undefined>;
  /**
   * Draw the NEXT code beside the current one — the entry's own preference (`totpShowNext`).
   *
   * <p>Binding a virtual MFA device asks for two consecutive codes. With this on the page holds a
   * code valid for up to two periods rather than one, which widens the exception above; it is per
   * entry and off by default for exactly that reason.</p>
   */
  totpShowNext?: boolean;
  /** The payment card's shape — names only; every value it shows arrives by message. */
  payment?: PaymentCardView;
  /** The whole payment record, host-side only. The page never receives it. */
  resolvePayment?: () => Thenable<PaymentFields>;
  /** The entry's second values, read per request for the same reason the record is (#52). */
  resolveSecond?: () => Thenable<SecondValues>;
  copyAllText: () => Promise<string>;
  /** Save-As flow for the VPN config (the row's button is a download). */
  saveVpnConfig: () => Promise<void>;
  hasAttachment: boolean;
  /** Creation / last-change times of the node, shown as dates rather than raw numbers. */
  createdAt?: number;
  updatedAt?: number;
  /** Previous versions, newest first. Empty when nothing has been changed yet. */
  history: Revision[];
  /**
   * A history row's Copy: that version's value, opened through the entry's door and read through the
   * silent gated reader (typed-secrets plan T3) — never the kept string as stored. Absent where there is no history.
   */
  resolveRevision?: (index: number) => Promise<string | undefined>;
  /** data: URI for the stored image — the one secret deliberately SENT to the webview,
   * because a preview cannot round-trip through the host. */
  imageDataUri?: string;
  /** Save-As for the stored attachment / image. */
  saveAttachment: (which: 'attachment' | 'image') => Promise<void>;
  /** Write one bindable field into the terminal env collection under `name`. */
  setEnv: (field: BindableField, name: string) => Promise<boolean>;
  /** Open a fresh terminal and echo `name`, so the variable is SEEN rather than trusted. */
  checkEnv: (name: string) => void;
}

export interface CopyMessage {
  type:
    | 'copy' | 'download' | 'env' | 'envcheck' | 'close' | 'totp' | 'snippet' | 'open'
    // The payment card's own five — answered by `paymentViewHost.ts`, which owns them together.
    | 'payment' | 'reveal' | 'reassemble' | 'copyReading' | 'paymentClose';
  field: string;
}

/**
 * A language change, answered.
 *
 * <p>`field` carries `language|variant`, which is the shape the viewer's one message already has
 * — adding a second payload field would have meant a wider message for every other button too.
 * Both halves are untrusted input from a `<select>`; `snippetFor` falls back rather than
 * throwing, which is why nothing here validates them first.</p>
 */
export function snippetAnswer(options: EntityViewOptions, field: string): Record<string, unknown> {
  const parts = field.split('|');
  const snippet = snippetFor(parts[0], parts[1], snippetContextFor(options.details));
  return {
    type: 'snippet',
    html: highlightSnippet(snippet),
    where: snippet.where,
    does: snippet.does,
    depth: depthNote(snippet),
    variants: variantsOf(parts[0]),
  };
}

/** Shared by the first render and every later change, so the two cannot describe different files. */
function snippetContextFor(details: EntityMetadata): SnippetContext {
  return {
    envVar: CONFIG_KEY_ENV,
    fileName: configFileNameFor(details.configFileName, details.configFormat ?? 'json', details.name),
  };
}

function variantsOf(languageId: string): readonly SnippetVariant[] {
  return snippetLanguage(languageId)?.variants ?? [];
}

/**
 * The second column, for a config entry and nothing else.
 *
 * <p>Other kinds have no code story worth a column: an SSH host is used through the broker, a
 * password is copied. A config is the one thing an application READS, so it is the one that needs
 * to say how.</p>
 */
/** The command of each name, each distinct command once, in the names' order. */
function distinctCliCommands(details: EntityMetadata, aliases: readonly string[]): string[] {
  return [...new Set(aliases.map((alias) => cliCommandFor(details, alias)))];
}

function codePanelFor(options: EntityViewOptions): string {
  const details = options.details;
  if (details.isConfig !== true) {
    return '';
  }
  const language = DEFAULT_SNIPPET_LANGUAGE;
  const variant = variantsOf(language)[0].id;
  return configCodePanel({
    snippet: snippetFor(language, variant, snippetContextFor(details)),
    languageId: language,
    variantId: variant,
    hasKey: details.configKeyHash !== undefined,
    envVar: CONFIG_KEY_ENV,
  });
}




/**
 * A viewer group frame, coloured from the FORM's section catalog (T19).
 *
 * <p>The owner asked for the viewer's flat run of rows to wear the same framed groups the edit
 * form has — three of them: the main fields, dates-and-history, and the code panel column. The
 * colours are looked up by section id rather than spelled here, so the viewer's "main" frame is
 * the same colour as the form's General section on every kind, and a colour renamed in
 * `formSections.ts` fails this file's tests instead of silently unframing the page.</p>
 */
const NO_DOORS: AgentDoors = { cliAliases: [], codeAccess: false, bridgeOpen: false, wslRelay: false, standingConsent: false };

/**
 * A woven password: the two-column row it is read through, in a host of its own.
 *
 * <p>The host element carries `data-woven-host`, which is what the card's page script binds to —
 * so a credential's woven password reads through that script rather than a second copy of it. A
 * payment has no password and a credential has no card, so exactly one host exists per entry.</p>
 */
function wovenPasswordRow(entityId: string): string {
  return `<div data-woven-host="" data-entity="${escapeHtml(entityId)}">${wovenRowMarkup({
    key: 'password',
    label: 'Password',
    methods: methodOrder(Math.random),
    note: WOVEN_ROW_NOTE,
  })}</div>`;
}

function viewFrame(sectionId: string, legend: string, body: string): string {
  if (body.trim().length === 0) {
    return '';
  }
  const section = FORM_SECTIONS.find((candidate) => candidate.id === sectionId);
  if (section === undefined) {
    throw new Error(`viewFrame: unknown section id "${sectionId}"`);
  }
  return `<fieldset class="sec ${section.color}"><legend>${escapeHtml(legend)}</legend>
${body}
</fieldset>`;
}


/**
 * The same ssh command with the bare word, for pasting on another machine (T20).
 *
 * <p>Returns undefined when the shown command already IS the bare word — which, after the PATH
 * probe, is the common case — so the second row appears only when the two genuinely differ:
 * when an MSYS ssh shadows the built-in and the full path had to be used. Same flags, same
 * order; only the program word changes, because the flags are the part worth carrying.</p>
 */
export function portableSshCommand(sshCommand: string | undefined): string | undefined {
  if (sshCommand === undefined) {
    return undefined;
  }
  const prefix = `${WINDOWS_OPENSSH_DIR}/ssh.exe `;
  return sshCommand.startsWith(prefix) ? `ssh ${sshCommand.slice(prefix.length)}` : undefined;
}

export { copyValueFor } from './entityViewCopy';


const COPY_ICON = SHARED_COPY_ICON;

const DOWNLOAD_ICON =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">' +
  '<path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 13h10"/></svg>';

const CHECK_ICON =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8">' +
  '<path d="M3 8.5 6.5 12 13 4.5"/></svg>';

// eslint-disable-next-line complexity, max-lines-per-function
export function renderEntityViewHtml(options: EntityViewOptions): string {
  const nonce = crypto.randomBytes(16).toString('base64url');
  const d = options.details;

  // Render ONLY fields that actually hold a value — the viewer must never
  // show empty rows or capabilities the entity does not have.
  /**
   * A read-only block of CODE: highlighted, with the same Copy the plain rows carry.
   *
   * <p>It existed once, hand-written, for the stored script — while the same script "as it runs"
   * and the whole config body went through `row` and came out as flat text. Two blocks of the
   * same JSON, one coloured and one grey, is a difference that means nothing; a config is read
   * here far more often than it is edited, and a wall of one-coloured JSON is the version nobody
   * can scan.</p>
   */
  const codeRow = (label: string, field: string, text: string | undefined, language: string): string =>
    text === undefined || text.length === 0
      ? ''
      : `<div class="row"><label>${escapeHtml(label)}</label>
      <div class="line"><pre class="code">${highlightScript(text, language)}</pre>
        <button data-field="${field}" data-action="copy" class="icon" title="Copy ${escapeHtml(label)} (raw)" aria-label="Copy ${escapeHtml(label)}">${COPY_ICON}</button>
      </div></div>`;

  const row = (
    label: string,
    field: string,
    value: string | undefined,
    masked = false,
    action: 'copy' | 'download' = 'copy',
  // eslint-disable-next-line complexity
  ) => {
    if (value === undefined || value.length === 0) {
      return '';
    }
    const shown = masked ? '••••••••' : value;
    const isLong = !masked && (value.includes('\n') || value.length > 60);
    const control = isLong
      ? `<textarea readonly rows="${Math.min(6, value.split('\n').length + 1)}">${escapeHtml(value)}</textarea>`
      : `<input readonly value="${escapeHtml(shown)}">`;
    const verb = action === 'download' ? 'Save' : 'Copy';
    const icon = action === 'download' ? DOWNLOAD_ICON : COPY_ICON;
    // Env-binding UI appears ONLY when the binding is switched on in Edit. When it is:
    // the variable's name (what your scripts reference), a copy button for that name,
    // and the Set button — the manual recovery for a lost collection. Switched off,
    // the row shows nothing about env at all.
    const envName = (BINDABLE_FIELDS as readonly string[]).includes(field)
      ? d.envBindings?.[field]
      : undefined;
    const envLine =
      envName !== undefined
        ? `<div class="line envLine"><span class="envTag">$${escapeHtml(envName)}</span>
        <button data-field="envname_${field}" data-action="copy" class="icon" title="Copy variable name" aria-label="Copy variable name">${COPY_ICON}</button>
        <button data-field="${field}" data-action="env" class="icon env" title="Write the current value into $${escapeHtml(envName)} for new terminals" aria-label="Set ${escapeHtml(envName)}">ENV</button>
        <button data-field="${field}" data-action="envcheck" class="icon env" title="Open a terminal and echo $${escapeHtml(envName)} — see it is really there" aria-label="Check ${escapeHtml(envName)} in a terminal">✓?</button>
      </div>`
        : '';
    return `<div class="row">
      <label>${escapeHtml(label)}</label>
      <div class="line">${control}
        <button data-field="${field}" data-action="${action}" class="icon" title="${verb} ${escapeHtml(label)}" aria-label="${verb} ${escapeHtml(label)}">${icon}</button>
      </div>${envLine}
    </div>`;
  };

  /**
   * One argument, with its note underneath rather than beside it — the same shape as the
   * form, because a value and its explanation read as a pair or not at all. A disabled
   * row is shown and labelled: it is kept deliberately, and hiding it would make the
   * entry look like it lost an argument.
   */
  /**
   * One argument or script variable.
   *
   * <p>A script VARIABLE is masked like every other secret in this viewer: variables are
   * the mechanism for pulling secret values out of a script body, so their values are
   * exactly the thing this panel must not render — the copy button round-trips through
   * the extension host instead, as Password and Connection string already do. A terminal
   * ARGUMENT is not a secret (the whole line is shown in "Full command" anyway) and
   * stays visible.</p>
   */
  // eslint-disable-next-line complexity
  const argRow = (arg: CommandArg, index: number, secret = false): string => {
    const note = arg.note !== undefined && arg.note.length > 0 ? arg.note : '';
    const off = arg.disabled === true ? ' (off — not part of the command)' : '';
    const field = secret ? `svar${index}` : `arg${index}`;
    const shown = secret ? '••••••••' : arg.value;
    return `<div class="row">
      <label>${escapeHtml(arg.name !== undefined && arg.name.length > 0 ? `Variable \${${arg.name}}${off}` : `Argument ${index + 1}${off}`)}</label>
      <div class="line"><input readonly value="${escapeHtml(shown)}">
        <button data-field="${field}" data-action="copy" class="icon" title="Copy value" aria-label="Copy value">${COPY_ICON}</button>
      </div>
      ${note.length > 0 ? `<div class="line"><input readonly class="note" value="${escapeHtml(note)}"></div>` : ''}
    </div>`;
  };

  const mcpRow = options.mcp === undefined ? '' : `<div class="row">
      <label>Agent access</label>
      ${mcpBarHtml(options.mcp.mask)}
      <div class="value">${escapeHtml(options.mcp.summary)}</div>
      <div class="note">${escapeHtml(describeMcpSource(options.mcp))}</div>
    </div>`;

  // T23a: what the CLI can reach, said where agent access is already said — and the command
  // to copy, because a capability nobody can see is a capability nobody uses. Each DISTINCT
  // command once: a config entry's carries no name (`creds config -`), so its names collapse to
  // one row, while every other kind's differ per name and all stay. The copy field's index is
  // the alias index — equal to the row's, since collapsing happens only where the alias is not read.
  const cliRow =
    (options.cliAliases ?? []).length === 0
      ? ''
      : `<div class="row"><label>CLI access</label>${distinctCliCommands(d, options.cliAliases ?? [])
          .map(
            (command, i) => `<div class="line"><input readonly value="${escapeHtml(command)}">
        <button data-field="cli${i}" data-action="copy" class="icon" title="Copy the CLI command" aria-label="Copy the CLI command">${COPY_ICON}</button>
      </div>`,
          )
          .join('')}<div class="note">Runs in any terminal on this machine while this window is open — the secret itself never leaves the vault.</div></div>`;

  // T24b: the doors the switches do not show, read-only here — the form is where they are managed.
  const doorRows = agentDoorRows({ ...(options.agentDoors ?? NO_DOORS), cliAliases: [] })
    .map(
      (door) => `<div class="row"><label>${escapeHtml(door.label)}</label>
      <div class="note">${escapeHtml(door.detail)}</div></div>`,
    )
    .join('');
  const agentRows = [mcpRow, cliRow, doorRows].join('');

  // The card is where a person decides whether to extend — the tree already says it, the
  // card did not (ephemeral tail 2.2). Same words, from the same function.
  const lifetimeRow =
    options.lifetime === undefined || options.lifetime.length === 0
      ? ''
      : `<div class="row"><label>Lifetime</label><div class="value">${escapeHtml(options.lifetime)}</div></div>`;
  const mainRows = [
    // Said once, in Main, for every kind of entry — a payment record's woven fields are drawn in
    // the Payment instrument frame, and "is this entry woven" should have one place to look.
    wovenViewNote(
      d.passwordWoven === true,
      (options.payment?.woven ?? []).map((key) => PAYMENT_FIELD_LABELS[key]),
    ),
    notForExportViewNote(d.notForExport === true), // issue #122
    row('Name', 'name', d.name),
    lifetimeRow,
    row('Login', 'login', options.fields?.login),
    urlRow(options.fields?.url), // issue #104: Copy, and Open in the browser
    row('Host', 'host', hostIsAField(d) ? d.host : undefined), // only a kind that has one (agent-create §4.5)
    row('User', 'user', d.user),
    row('Port', 'port', d.port !== undefined ? String(d.port) : undefined),
    d.passwordWoven === true ? wovenPasswordRow(d.id) : row('Password', 'password', options.hasPassword ? '•' : undefined, true),
    // A second password the person typed (#52). A WOVEN one has no row: that half lives inside the
    // woven string, and both halves come back together from the method picker above.
    row(SECOND_LABELS.password2, 'second_password2', options.hasSecondPassword === true ? '•' : undefined, true),
    // The code is filled in by the host after load (see the `totp` message) and redrawn as
    // it expires; the seed is not in this HTML and never will be.
    ...(options.totp !== undefined
      ? [
          `<div class="row"><label>One-time code${options.totpShowNext === true ? ' (now)' : ''} <span id="totpMeta" class="note"></span></label>
      <div class="line"><input readonly id="totpCode" class="totp" value="······" aria-live="polite">
        <span id="totpLeft" class="totpLeft" aria-label="seconds until the code changes"></span>
        <button id="totpCopy" data-field="totp" data-action="copy" class="icon" title="Copy one-time code" aria-label="Copy one-time code">${COPY_ICON}</button>
      </div></div>`,
        ]
      : []),
    // The pair an enrolment asks for. Labelled "now" and "next" rather than left to position,
    // because entering them the wrong way round fails exactly the way a wrong seed does.
    ...(options.totp !== undefined && options.totpShowNext === true
      ? [
          `<div class="row"><label>Next code</label>
      <div class="line"><input readonly id="totpNextCode" class="totp" value="······" aria-live="polite">
        <button id="totpNextCopy" data-field="totpNext" data-action="copy" class="icon" title="Copy the next code" aria-label="Copy the next code">${COPY_ICON}</button>
      </div>
      <p class="note" id="totpPairStatus" role="status" aria-live="polite">Some consoles ask for two consecutive codes. Copy this one second, and enter both before the countdown runs out.</p></div>`,
        ]
      : []),
    row('Private key', 'privateKey', options.hasPrivateKey ? '•' : undefined, true),
    row('Public key', 'publicKey', d.publicKey),
    row('SSH key path', 'sshKeyPath', d.sshKeyPath),
    ...(options.keySourceName !== undefined
      ? [`<div class="row"><label>Key source</label>
          <div class="line"><input readonly value="entity: ${escapeHtml(options.keySourceName)}"></div></div>`]
      : []),
    row('SSH command', 'ssh', options.sshCommand),
    row('SSH command (any machine)', 'sshPortable', portableSshCommand(options.sshCommand)),
    // The connection-manager fields (audit D7). Each renders only when the entity has it, so an
    // entry that uses none of them looks exactly as it did before.
    ...(options.jumpHostName !== undefined
      ? [`<div class="row"><label>Jump host</label>
          <div class="line"><input readonly value="entity: ${escapeHtml(options.jumpHostName)}"></div></div>`]
      : []),
    ...normalizeForwards(d.portForwards).map(
      (forward, index) =>
        `<div class="row">
      <label>${forward.kind === 'local' ? 'Local forward (-L)' : 'Remote forward (-R)'}</label>
      <div class="line"><input readonly value="${escapeHtml(renderForward(forward)[1])}">
        <button data-field="forward${index}" data-action="copy" class="icon" title="Copy forward" aria-label="Copy forward">${COPY_ICON}</button>
      </div>
    </div>`,
    ),
    row('Agent forwarding', 'agentForward', d.agentForward === true ? 'on (-A)' : undefined),
    // The fingerprint, never the key: a fingerprint is what a person can compare against what
    // their server printed, and the key itself says nothing to anybody reading this panel.
    row('Host key (pinned)', 'hostKey', options.hostKeyFingerprint),
    row('Tags', 'tags', normalizeTags(d.tags).join(' ')),
    // A command entry: the verb, what it is for, every argument with its own note, and
    // the line that actually runs. The viewer previously knew nothing about this kind,
    // so it rendered a Name and stopped.
    row(commandRowLabel(d.terminalOs), 'command', d.isTerminal ? d.command : undefined),
    row('Runs over SSH', 'sshLink', d.isTerminal ? options.sshLinkName : undefined),
    row('What it is for', 'commandNote', d.isTerminal ? d.commandNote : undefined),
    ...(d.isTerminal ? normalizeArgs(d.commandArgs).map((a, i) => argRow(a, i)) : []),
    claudeRowsHtml(d, options.sshCopy) || row('Full command', 'fullCommand', d.isTerminal ? commandRowsOf(d, options.sshCopy).full : undefined),
    row('About this line', 'sshCopyNote', d.isTerminal ? noteRowOf(options.sshCopy) : undefined),
    row('Will not run', 'commandRefusal', d.isTerminal ? commandRowsOf(d, options.sshCopy).refusal : undefined),
    row('VPN type', 'vpnType', d.isVpn ? (d.vpnType ?? 'other') : undefined),
    row(
      `VPN config${d.vpnConfigFileName ? ` (${d.vpnConfigFileName})` : ''}`,
      'vpnConfig',
      options.hasVpnConfig ? '•' : undefined,
      true,
      'download',
    ),
    row('DB type', 'dbType', d.isDb ? (dbEngineOf(d) ?? 'other') : undefined),
    row('Connection string', 'dbConnection', options.hasDbConnection ? '•' : undefined, true),
    row('DB host', 'dbHost', options.dbParts?.host),
    row(
      options.dbPortIsDefault ? 'DB port (default)' : 'DB port',
      'dbPort',
      options.dbParts?.port,
    ),
    row('DB name', 'dbName', options.dbParts?.database),
    row('DB user', 'dbUser', options.dbParts?.user),
    row('DB password', 'dbPassword', options.dbHasPassword ? '•' : undefined, true),
    row('Script language', 'scriptLanguage', d.isScript ? (d.scriptLanguage ?? 'bash') : undefined),
    codeRow('Script', 'script', d.isScript ? d.script : undefined, d.scriptLanguage ?? 'other'),
    ...(d.isScript ? normalizeArgs(d.scriptVars).map((v, i) => argRow(v, i, true)) : []),
    // Visible again, and safe to be: the body reads its variables from the environment
    // now, so it carries names rather than values (see resolveScriptEnv).
    codeRow(
      'Script as it runs (variables read from the environment)',
      'scriptFull',
      d.isScript && d.script !== undefined && d.script.length > 0
        ? resolveScriptEnv(d.script, d.scriptVars, d.scriptLanguage ?? 'other').body
        : undefined,
      d.scriptLanguage ?? 'other',
    ),
    // Its FORMAT is the language: `json` and `yaml` are spelled the same in both tables, and
    // `env`, `toml` and `ini` were taught to the highlighter for exactly this row.
    codeRow('Config file', 'config', options.config, d.configFormat ?? 'json'),
    row('Notes', 'notes', options.notes),
  ].join('\n');

  // The right column's frame (T19 amendment): attachments and the stored image belong in
  // Additional, beside the code panel — the same side and colour the FORM keeps them on.
  // A FILE is not a secret (T27): no masked input — the name, what is known about it, and the
  // download. "Not recorded" is what a legacy entry honestly has.
  const additionalRows = [
    ...(options.hasAttachment
      ? [
          `<div class="row"><label class="fileCaption">Additional file</label>
      <div class="line">
        <div>
          <div class="fileName">${escapeHtml(d.attachmentFileName ?? 'file')}</div>
          <div class="note">${escapeHtml(describeAttachment(d, 'attachment'))}</div>
        </div>
        <button data-field="attachment" data-action="download" class="icon" title="Save file" aria-label="Save file">${DOWNLOAD_ICON}</button>
      </div></div>`,
        ]
      : []),
    ...(options.imageDataUri !== undefined
      ? [
          `<div class="row"><label class="fileCaption">Additional image</label>
      <div class="line">
        <img id="imgPreview" class="preview" src="${options.imageDataUri}"
             title="Click to zoom (×2, twice; a third click resets)" alt="Stored image">
        <button data-field="image" data-action="download" class="icon" title="Save image" aria-label="Save image">${DOWNLOAD_ICON}</button>
      </div>
      <div class="fileName">${escapeHtml(d.imageFileName ?? 'image')}</div>
      <div class="note">${escapeHtml(describeAttachment(d, 'image'))}</div></div>`,
        ]
      : []),
  ].join('\n');

  // The owner's second frame: when it happened, and what it was before — one colour on every
  // kind, the same one the form's Dates section wears.
  const datesRows = [
    row('Created', 'createdAt', options.createdAt === undefined ? undefined : new Date(options.createdAt).toLocaleString()),
    row('Last changed', 'updatedAt', options.updatedAt === undefined ? undefined : new Date(options.updatedAt).toLocaleString()),
    ...(options.history.length > 0
      ? [
          `<div class="row"><label>History (${options.history.length} kept, newest first)</label>${options.history
            .map(
              (r, i) =>
                `<div class="line"><input readonly value="${escapeHtml(summarizeRevision(r))}">
        <button data-field="rev${i}" data-action="copy" class="icon" title="Copy that version's secret" aria-label="Copy previous secret">${COPY_ICON}</button>
      </div>`,
            )
            .join('')}</div>`,
        ]
      : []),
  ].join('\n');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
  ${entityViewStyles(options.uiScale ?? 0)}
</style>
</head>
<body>
  <!-- Copy All rides with the title. It used to be a footer, which put the page's one
       whole-entity action underneath everything — and once the code panel arrived, underneath up
       to 320px of scrolling snippet as well, off the screen of somebody reading the top of the
       entry. The name and the action that takes the whole entry belong on one line. -->
  <div class="pageHead">
    <h2>${escapeHtml(d.name)}</h2>
    <button class="primary" data-field="all">${COPY_ICON} Copy All</button>
    ${zoomControlHtml(options.uiScale ?? 0)}
  </div>
  ${options.subtitle === undefined ? '' : `<p class="subtitle">${escapeHtml(options.subtitle)}</p>`}
  <div class="viewGroups">
    <div id="mainGroup">
      ${viewFrame('generalSection', 'Main', mainRows)}
      ${viewFrame('paymentSection', 'Payment instrument', paymentCardMarkup(options.payment))}
      ${viewFrame('datesSection', 'Dates & history', datesRows)}
    </div>
    <div id="additionalGroup">
      ${viewFrame('attachmentsSection', 'Additional', additionalRows)}
      ${viewFrame('configSection', 'Read this from code', codePanelFor(options))}
    </div>
    <div id="agentGroup">
      ${viewFrame('mcpSection', 'Agent access', agentRows)}
    </div>
  </div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();

  // ---- the code panel: language and version, answered by the host ----
  var languageSelect = document.getElementById('snippetLanguage');
  function askForSnippet() {
    var variant = document.getElementById('snippetVariant');
    vscode.postMessage({
      type: 'snippet',
      field: languageSelect.value + '|' + (variant ? variant.value : ''),
    });
  }
  if (languageSelect) {
    languageSelect.addEventListener('change', askForSnippet);
    document.addEventListener('change', function (event) {
      if (event.target && event.target.id === 'snippetVariant') { askForSnippet(); }
    });
    window.addEventListener('message', function (event) {
      var msg = event.data;
      if (!msg || msg.type !== 'snippet') { return; }
      document.getElementById('snippetCode').innerHTML = msg.html;
      var lines = { snippetWhere: msg.where, snippetDoes: msg.does, snippetDepth: msg.depth };
      Object.keys(lines).forEach(function (id) { document.getElementById(id).textContent = lines[id]; });
      renderVariants(msg.variants);
    });
  }

  // The Version picker exists only while the chosen language has more than one, so it is built
  // and removed rather than merely refilled — a picker left behind with one entry is furniture
  // that looks like a choice.
  function renderVariants(variants) {
    var existing = document.getElementById('snippetVariantRow');
    if (existing) { existing.remove(); }
    if (!variants || variants.length < 2) { return; }
    var row = document.createElement('div');
    row.className = 'row';
    row.id = 'snippetVariantRow';
    var label = document.createElement('label');
    label.textContent = 'Version';
    label.setAttribute('for', 'snippetVariant');
    var select = document.createElement('select');
    select.id = 'snippetVariant';
    for (var i = 0; i < variants.length; i++) {
      var option = document.createElement('option');
      option.value = variants[i].id;
      option.textContent = variants[i].label;
      select.appendChild(option);
    }
    row.appendChild(label);
    row.appendChild(select);
    languageSelect.parentElement.insertAdjacentElement('afterend', row);
  }

  for (const button of document.querySelectorAll('button[data-field]')) {
    button.addEventListener('click', () => {
      var field = button.dataset.field;
      // The snippet button must copy what is SHOWN — the language and variant live in the
      // page's selects, so they ride along and the host re-derives the same text it rendered.
      if (field === 'snippet') {
        var lang = document.getElementById('snippetLanguage');
        var vart = document.getElementById('snippetVariant');
        field = 'snippet|' + (lang ? lang.value : '') + '|' + (vart ? vart.value : '');
      }
      vscode.postMessage({
        type: button.dataset.action || 'copy',
        field: field,
      });
    });
  }
  // Esc closes the viewer, as it closes every other read-only surface in the editor.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      vscode.postMessage({ type: 'close', field: '' });
    }
  });
  // The preview starts at 200x200; each click doubles it, twice, then a click resets.
  const preview = document.getElementById('imgPreview');
  if (preview) {
    let zoom = 0;
    preview.addEventListener('click', () => {
      zoom = (zoom + 1) % 3;
      const size = 200 * Math.pow(2, zoom);
      // Width only — height follows the aspect ratio, and max-width lets the column cap it.
      preview.style.width = size + 'px';
      preview.style.cursor = zoom === 2 ? 'zoom-out' : 'zoom-in';
    });
  }
  ${zoomScript()}
  window.addEventListener('message', (event) => {
    if (event.data?.type !== 'copied') { return; }
    const button = document.querySelector('button[data-field="' + event.data.field + '"]');
    if (!button) { return; }
    const original = button.innerHTML;
    button.innerHTML = ${jsonForScript(CHECK_ICON)};
    setTimeout(() => { button.innerHTML = original; }, 1200);
  });
  // The one-time code: asked for on load, counted down every quarter second, asked for
  // again the moment it expires. The host computes it; this page only displays it.
  const totpCode = document.getElementById('totpCode');
  if (totpCode) {
    const totpLeft = document.getElementById('totpLeft');
    const totpMeta = document.getElementById('totpMeta');
    // The pair, when this entry asked for one. Both rows come from ONE message and are replaced
    // together, so what is displayed is always consecutive; what needs guarding is the person
    // copying ACROSS the boundary between them.
    const totpNextCode = document.getElementById('totpNextCode');
    const totpCopy = document.getElementById('totpCopy');
    const totpNextCopy = document.getElementById('totpNextCopy');
    const totpPairStatus = document.getElementById('totpPairStatus');
    let validUntil = 0;
    let pairId = '';
    const askForCode = () => vscode.postMessage({ type: 'totp', field: 'totp' });
    // Copying one half of the pair BINDS the other half to the pair it came from, so the host can
    // refuse it once that pair is gone: two codes from two different windows are what the console
    // rejects, and it looks exactly like a broken seed. The button just clicked stays unbound, so
    // it always answers the live pair — that is the "start again, in order" gesture, and it is what
    // makes a refusal recoverable rather than a button that is dead until the panel is reopened.
    // Nothing is re-stamped on a redraw: a bound button must keep its pair, and an unbound one is
    // already live. With no pair on screen neither listener exists, so the ordinary one-code
    // viewer's button stays the bare totp field it has always been.
    const bind = (clicked, other, otherName) => () => {
      if (validUntil === 0) { return; }
      other.setAttribute('data-field', otherName + '|' + validUntil + '|' + pairId);
      clicked.setAttribute('data-field', clicked === totpCopy ? 'totp' : 'totpNext');
    };
    if (totpCopy && totpNextCopy) {
      totpCopy.addEventListener('click', bind(totpCopy, totpNextCopy, 'totpNext'));
      totpNextCopy.addEventListener('click', bind(totpNextCopy, totpCopy, 'totp'));
    }
    window.addEventListener('message', (event) => {
      if (event.data?.type !== 'totp') { return; }
      const rolled = validUntil !== 0 && event.data.validUntil !== validUntil;
      totpCode.value = event.data.code;
      validUntil = event.data.validUntil;
      pairId = event.data.pairId || '';
      totpMeta.textContent = '— ' + event.data.description;
      if (totpNextCode) {
        totpNextCode.value = event.data.next || '······';
        if (rolled && totpPairStatus) {
          totpPairStatus.textContent = 'The codes just changed. Copy this pair again, in order — the previous one is no longer accepted.';
        }
      }
    });
    setInterval(() => {
      if (!validUntil) { return; }
      const remaining = Math.ceil((validUntil - Date.now()) / 1000);
      if (remaining <= 0) { validUntil = 0; askForCode(); return; }
      totpLeft.textContent = remaining + ' s';
    }, 250);
    askForCode();
  }
  ${viewWeaveScripts()}
</script>
</body>
</html>`;
}
