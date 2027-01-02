import { cloudBeside, cloudSaveRefusal, cloudSaved, withoutCloudNames } from './cloudForm';
import { engineFields } from './dbEngine';
import { answerCardValues, formOf, paymentGates, paymentRecordFor, paymentWeavingNow, switchNoticeFor } from './paymentSaveGate';
import { firstControlCharacter } from './controlCharacters';
import { FormMessage } from './formMessage';
import { hasMixedField } from './mixedFieldGuard';
import { readDependsOnRows, readForwardRows, unreadableForward } from './formRowReaders';
import { addressBlockFor, addressSplitAnswer, cardTypedAnswer } from './cardFormFields';
import { exampleAnswer } from './weaveExample';
import { passwordPairRefusal, unwovenWarning, wovenSave } from './wovenPasswordSave';
import { refuse } from './dialogs';
import { secondModeOf } from './secondModeMarkup';
import { secondInputFrom, secondTyped } from './secondFormInput';
import { secondRecordFor } from './secondSave';
import { WeavePoint } from './secondValues';
import { cryptoRandom, generatePhraseAnswer } from './phraseGenerate';
import * as vscode from 'vscode';
import { applyLifetime } from './entityExpiry';
import { normalizeArgs } from './commandLine';
import { flagOf, parseCommandLine } from './commandParse';
import { highlightScript } from './scriptRender';
import { describeFlag, isProbeSafe } from './helpText';
import { readHelpText } from './helpLookup';
import { BindableField, isBindableEnvName, nameRefusal, postedBindings } from './envBinding';
import { parseTotpSecret } from './totp';
import { kindCarriesTotp } from './formSections';
import { readPastedQr } from './qrPaste';
import { withSteamEncoder } from './totpSteam';
import { normalizeTags } from './sshOptions';
import { answerGenerate, formPanelFor, mountForm, runDoorCommand } from './entityFormHost';
import { applyZoomDelta } from './uiScaleHost';
import { isDepColorKey } from './depColors';
import { keepsPassword } from './entityKind';
import {
  ConfigFormat,
  ConfigProblem,
  describeConfigProblem,
  invalidSaveConfirmation,
  isConfigFormat,
} from './configFormat';
import { ConfigField, configFields, fieldsOutcome, withFieldValues } from './configFields';
import { readMcpAccess } from './mcpAccess';
import { normalizeDependsOn } from './depGraph';
import {
  CommandArg,
  EntityKind,
  VPN_TYPES,
  VpnType,
} from './types';
import { pickFields } from './entityFields';

/**
 * A single-window entity form (Webview panel). The entity KIND is chosen
 * with one selector — credential / ssh / sshkey / vpn / db — and only the
 * fields of that kind are shown. Saving with a kind scrubs the other
 * kinds' fields, so switching type leaves no stale data behind.
 *
 * Secrets discipline: the stored password / private key / VPN config are
 * NEVER sent into the webview (empty = keep, "clear" checkbox removes).
 * The DB connection string is the one deliberate exception — it is
 * prefilled in edit mode so it stays a genuinely editable field.
 */

// The two shapes this panel is given and answers with. Moved out when the file reached its
// line ceiling and a new field could not be added to them; re-exported so no caller had to
// learn a second place to import from.
export type { KeyCandidate, EntityFormOptions, EntityFormValues } from './entityFormShape';
import type { EntityFormOptions, EntityFormValues } from './entityFormShape';
import { claudeTmuxRefusal, keepsClaudeInForm } from './claudeTmuxFormFields';
import { execDetails } from './execFormFields';

/**
 * The argument rows, as the webview posts them.
 *
 * Read defensively: the payload crosses a webview boundary, so a malformed row is
 * dropped rather than trusted — the same reason every other value here goes through a
 * typed reader instead of being cast.
 */
// eslint-disable-next-line complexity
function readArgRows(data: Record<string, unknown>): CommandArg[] {
  const raw = data.commandArgs;
  if (!Array.isArray(raw)) {
    return [];
  }
  const rows: CommandArg[] = [];
  for (const row of raw) {
    if (typeof row !== 'object' || row === null) {
      continue;
    }
    const r = row as Record<string, unknown>;
    if (typeof r.value !== 'string') {
      continue;
    }
    rows.push({
      value: r.value,
      note: typeof r.note === 'string' ? r.note : undefined,
      disabled: r.disabled === true,
    });
  }
  return rows;
}




/**
 * Split a pasted command into rows, then fill in what each flag means.
 *
 * <p>Two replies rather than one, deliberately: the rows appear immediately, because
 * splitting is arithmetic, and the notes arrive a moment later, because reading them
 * means running `<tool> --help` and that can take a second. A form that froze while a
 * subprocess started would be a worse form than one that never offered this.</p>
 *
 * <p>Only EMPTY notes are ever filled. Something the user wrote is never overwritten by
 * a guess.</p>
 */
// eslint-disable-next-line complexity
async function splitAndDescribe(panel: vscode.WebviewPanel, text: string): Promise<void> {
  const parsed = parseCommandLine(text);
  if (parsed.command.length === 0) {
    return;
  }
  void panel.webview.postMessage({ type: 'splitResult', command: parsed.command, args: parsed.args });

  const enabled = vscode.workspace
    .getConfiguration('credSshManager')
    .get<boolean>('readCliHelp', true);
  if (parsed.args.length === 0) {
    return;
  }

  // Say WHY when nothing arrives. Empty notes and no explanation read as a broken
  // feature; "aws is not on PATH" reads as a fact about this machine, which it is.
  const say = (status: string, notes: string[] = []): void => {
    void panel.webview.postMessage({ type: 'argNotes', notes, status });
  };

  if (!enabled) {
    say('Help lookup is off (credSshManager.readCliHelp) — write the notes yourself.');
    return;
  }
  if (!isProbeSafe(parsed.command)) {
    say(
      `Nothing was run: "${parsed.command}" is not a plain tool name, and anything that could mean something to a shell is never executed. Write the notes yourself.`,
    );
    return;
  }

  const help = await readHelpText(parsed.command);
  if (help.length === 0) {
    say(`Could not read help from ${parsed.command} — is it installed and on PATH? Write the notes yourself.`);
    return;
  }
  const notes = parsed.args.map((arg) => describeFlag(help, flagOf(arg.value)) ?? '');
  if (notes.every((n) => n.length === 0)) {
    say(`Read ${parsed.command} --help, but it documents none of these arguments.`);
    return;
  }
  say(`Descriptions came from ${parsed.command} --help. Edit anything that is not what you meant.`, notes);
}


export function showEntityForm(options: EntityFormOptions): Promise<EntityFormValues | undefined> {
  const panel = formPanelFor(options);
  const unregister = mountForm(panel, options);

  return new Promise((resolve) => {
    let settled = false;
    // eslint-disable-next-line complexity
    panel.webview.onDidReceiveMessage(async (message: FormMessage) => {
      if (answerRoundTrip(panel, message, options)) {
        return;
      }
      if (message.type === 'splitCommand') {
        void splitAndDescribe(panel, message.text ?? '');
        return;
      }
      if (message.type === 'zoom') {
        await applyZoomDelta(message.delta);
        return;
      }
      if (message.type === 'command') {
        // Only the commands the footer itself offers — a page cannot ask the host to run
        // anything else. The form stays open; the command works on the same entry.
        await runDoorCommand(message.command ?? '', options);
        return;
      }
      if (message.type === 'cardValues') {
        // Answered on REQUEST rather than pushed on mount: the page asks once its listener is
        // attached, so there is no window in which the values are posted at nobody.
        answerCardValues((answer) => void panel.webview.postMessage(answer), options);
        return;
      }
      if (message.type === 'generate') {
        answerGenerate(panel, message);
        return;
      }
      if (message.type === 'cancel') {
        panel.dispose();
        return;
      }
      if (message.type === 'save' && message.data !== undefined && (await agreed(message.data, options))) {
        settled = true;
        resolve(toValues(message.data, options));
        panel.dispose();
      }
    });
    panel.onDidDispose(() => {
      unregister();
      if (!settled) {
        resolve(undefined);
      }
    });
  });
}

/**
 * The round-trips: the page asks, the host answers, and nothing is stored on either side.
 *
 * <p>Three messages with one shape, so they live in one place. The highlighter's own comment
 * already stated the rule the other two follow — one implementation, host-side, that a unit test
 * can reach, rather than a copy inside a template string where nothing can check it. Gathering
 * them also keeps `showEntityForm` under the fifty-line ceiling it was sitting exactly on.</p>
 *
 * <p>Returns whether the message WAS a round-trip, so the caller's dispatch stays a single line
 * and the list of them stays here.</p>
 */
const ROUND_TRIPS: Record<string, (message: FormMessage, options: EntityFormOptions) => Record<string, unknown>> = {
  highlight: (message) => highlighted(message),
  // The number never leaves the page for this — only the ANSWER comes back. `brandOf` is pure and
  // could have run in the webview, but the page is a template string where nothing can be unit
  // tested, which is the rule the highlighter's own comment states.
  cardTyped: (message) => cardTypedAnswer(message.number ?? '', message.caretDigits ?? 0),
  weaveExample: (message) => exampleAnswer(message.field ?? '', message.code ?? '', Math.random) ?? {},
  generatePhrase: (message) => generatePhraseAnswer(message.genWords, message.genWordlist),
  splitAddress: (message) => addressSplitAnswer(message.text ?? ''),
  addressChanged: (message) => ({ type: 'addressPreview', text: addressBlockFor(message.data ?? {}) }),
  // The Form selector moved. Only the host can say what the switch would delete, because only the
  // host holds the stored record — the page carries no payment value at all, by rule.
  paymentFormChanged: (message, options) => ({
    type: 'paymentSwitchNotice',
    text: switchNoticeFor(message.form ?? '', options),
  }),
  configFields: (message) => ({ type: 'configFieldsResult', ...fieldsAnswer(message) }),
  configFieldEdit: (message) => ({ type: 'configBody', text: editedConfigBody(message) }),
  // The seed the page gets back is one it is about to hold anyway — the form is where a person
  // types seeds. The picture itself is kept on neither side.
  qrImage: (message) => ({
    type: 'qrResult',
    ...readPastedQr({ gray: message.gray ?? '', width: message.width ?? 0, height: message.height ?? 0 }),
  }),
};

/**
 * Every save gate, in order — see `paymentSaveGate.paymentGates` for the first two.
 *
 * <p>Exported for one reason: a gate is only a gate once it is proven to RUN, and this chain is
 * where that can be observed (`entityFormPanel.test.ts`).</p>
 */
export async function agreed(data: Record<string, unknown>, options: EntityFormOptions): Promise<boolean> {
  // A list rather than a chain of `&&`: the fifth gate took the chain past the complexity ceiling,
  // and a list reads as what the comment above says — every gate, in order, the first refusal ends it.
  const gates: readonly (() => boolean | Promise<boolean>)[] = [
    () => passwordPairAccepted(data),
    () => keyPathAccepted(data),
    () => forwardsAccepted(data, options),
    () => claudeTmuxAccepted(data, options),
    () => cloudAccepted(data, options),
    () => envBindingsAccepted(data, options),
    () => paymentGates(data, options),
    () => confirmInvalidSave(data, options),
    () => confirmUnwovenSave(data, options),
    // LAST: the caller's own check — a protected entry's PIN at Save (`EntityFormOptions.beforeSave`).
    () => beforeSaveAgreed(data, options),
  ];
  for (const gate of gates) {
    if (!(await gate())) {
      return false;
    }
  }
  return true;
}

/**
 * The caller's gate when it has one, handed what the save would write; a form with none saves as it
 * always did. `toValues` is computed here only for a gate that exists — the save computes it again for
 * what it resolves with, and the two agree on everything a gate asks (which values are present).
 */
function beforeSaveAgreed(data: Record<string, unknown>, options: EntityFormOptions): Promise<boolean> {
  return options.beforeSave === undefined ? Promise.resolve(true) : options.beforeSave(toValues(data, options));
}

/**
 * A binding name typed NOW that this build refuses is refused before anything is saved, naming the field and how to rename it. One the entry
 * already stored (and the person left as it was) is not asked about again: it stays stored and the form shows it as refused.
 */
function envBindingsAccepted(data: Record<string, unknown>, options: EntityFormOptions): boolean {
  const stored = options.initial?.envBindings;
  return accepted(postedBindings(data.envBindings).map(([field, name]) => bindingRefusal(field, name, stored)).find((one) => one !== undefined));
}

/** Says the refusal of a gate to the person, when there is one. */
const accepted = (refusal: string | undefined): boolean => refusal === undefined || (refuse(refusal), false);

/** The sentence for one posted name this build refuses and the entry did not already store — or `undefined`. */
function bindingRefusal(field: BindableField, name: string, stored: Record<string, string> | undefined): string | undefined {
  const why = stored?.[field] === name ? undefined : nameRefusal(name, field);
  return why === undefined ? undefined : `The variable name for "${field}" cannot be saved. ${why.replace(/ Nothing was written\.?$/, '')} Nothing has been saved.`;
}

/** A cloud storage with a part missing or wrong is refused, with the sentence an agent's call would end with. */
const cloudAccepted = (data: Record<string, unknown>, options: EntityFormOptions): boolean =>
  accepted((options.lockedKind ?? str(data, 'entityType')) === 'db' ? cloudSaveRefusal(str(data, 'dbType'), data.cloud) : undefined);

/** *Keep in tmux and start Claude Code* with a name, a folder or a server that cannot run is refused before it is saved (#593). */
const claudeTmuxAccepted = (data: Record<string, unknown>, options: EntityFormOptions): boolean => accepted(claudeTmuxRefusal(data, options));

/**
 * A forward that cannot be read would be gone after the save, and the person would learn it from a port that does not answer (#611).
 * The message names the row by its place, never by its text: what was pasted there by mistake may be a password.
 */
function forwardsAccepted(data: Record<string, unknown>, options: EntityFormOptions): boolean {
  const row = (options.lockedKind ?? str(data, 'entityType')) === 'ssh' ? unreadableForward(data) : 0;
  return accepted(row > 0 ? `Port forward ${row} cannot be read. Write it as port:host:hostport, such as 5432:db.example.com:5432. Nothing has been saved.` : undefined);
}

/** A key path is typed into a terminal line: one that holds a control character is refused before it is saved (finding H1). */
function keyPathAccepted(data: Record<string, unknown>): boolean {
  const control = firstControlCharacter(str(data, 'sshKeyPath'));
  if (control === undefined) {
    return true;
  }
  refuse(`The key path holds a control character (${control}), which a terminal acts on instead of typing. Remove it and save again.`);
  return false;
}

/**
 * Refuse a password whose own second half cannot pair — the payment fields' rule, owner decision 4.
 *
 * <p>FIRST, because a refusal asks nothing: put after the questions, it would spend a "Save anyway"
 * the person then learns did not count. Returning `false` leaves the form open with everything typed,
 * exactly as `paymentSaveGate.confirmSecondPairs` does for a card.</p>
 */
function passwordPairAccepted(data: Record<string, unknown>): boolean {
  const refusal = passwordPairRefusal(
    str(data, 'password'),
    bool(data, 'weavePassword'),
    str(data, 'weaveMethod'),
    { own: secondModeOf(data.weaveSecondMode) === 'own', typed: secondTyped(data).password2 ?? '' },
  );
  if (refusal === '') {
    return true;
  }
  refuse(refusal);
  return false;
}

/**
 * Ask before saving a password the form was told to weave and could not — and let Cancel mean it.
 *
 * <p>The same shape as `confirmInvalidSave`, deliberately: asked HERE the form is still open, so
 * Cancel leaves the typed password and the method picker exactly where they were. Returning
 * `false` simply does not settle the promise; nothing is written and nothing is lost.</p>
 */
async function confirmUnwovenSave(
  data: Record<string, unknown>,
  options: EntityFormOptions,
): Promise<boolean> {
  const warning = unwovenWarning(
    str(data, 'password'),
    bool(data, 'weavePassword'),
    str(data, 'weaveMethod'),
    options.initial?.passwordWoven === true,
  );
  if (warning === undefined) {
    return true;
  }
  const answer = await vscode.window.showWarningMessage(warning, { modal: true }, 'Save anyway');
  return answer === 'Save anyway';
}

function answerRoundTrip(panel: vscode.WebviewPanel, message: FormMessage, options: EntityFormOptions): boolean {
  const answer = ROUND_TRIPS[message.type]?.(message, options);
  if (answer === undefined) {
    return false;
  }
  void panel.webview.postMessage(answer);
  return true;
}

/** Its own function so the two defaults above do not count against the dispatch's complexity. */
function highlighted(message: FormMessage): { type: string; html: string; hlTarget: string } {
  return {
    type: 'highlighted',
    html: highlightScript(message.text ?? '', message.lang ?? 'other'),
    // Echoed verbatim so two overlay editors on one page cannot swap answers (T17).
    hlTarget: message.hlTarget ?? 'scriptHl',
  };
}

/**
 * Ask before saving a config that does not parse — and let Cancel mean Cancel.
 *
 * <p>The first shape of this reported the fact AFTERWARDS, in a toast, once the form had closed:
 * correct, and useless, because by then the only thing to do about it was reopen the entry. Asked
 * here the form is still open and the cursor is still where it was.</p>
 *
 * <p>Returning `false` simply does not settle the promise, so the panel stays exactly as it was.
 * Nothing is written and nothing is lost.</p>
 */
async function confirmInvalidSave(
  data: Record<string, unknown>,
  options: EntityFormOptions,
): Promise<boolean> {
  const found = unsavedConfigProblem(data, options);
  if (found === undefined) {
    return true;
  }
  const answer = await vscode.window.showWarningMessage(
    invalidSaveConfirmation(str(data, 'name').trim(), found.format, found.problem),
    { modal: true },
    'Save anyway',
  );
  return answer === 'Save anyway';
}

function unsavedConfigProblem(
  data: Record<string, unknown>,
  options: EntityFormOptions,
): { format: ConfigFormat; problem: ConfigProblem } | undefined {
  const format = str(data, 'configFormat');
  if (!isConfigForm(data, options) || !isConfigFormat(format)) {
    return undefined;
  }
  const problem = describeConfigProblem(format, str(data, 'configBody'));
  return problem === undefined ? undefined : { format, problem };
}

/** The form's kind, from the locked kind or the selector — the same answer `toValues` reaches. */
function isConfigForm(data: Record<string, unknown>, options: EntityFormOptions): boolean {
  return (options.lockedKind ?? str(data, 'entityType')) === 'config';
}

/**
 * What the page should show: the rows, or WHY there are none.
 *
 * <p>Three answers, not two. Returning a bare "no rows" made a JSON config with one missing brace
 * report "No field view for this format" — false about JSON, and silent about the brace. The
 * problem travels with the answer so the tab can name the line instead of the format.</p>
 *
 * <p>Spans are deliberately NOT sent. The page would then hold offsets into a document it can go
 * on editing in the Raw tab, and a stale offset splices into the wrong place — silently, and in a
 * file of secrets. Recomputing from the text the page just sent is always consistent with it.</p>
 *
 * <p>`null` rather than `undefined` throughout: this crosses a `postMessage` boundary, where
 * `undefined` does not survive JSON and arrives as a missing property.</p>
 */
interface FieldsAnswer {
  kind: string;
  rows: { path: string; value: string }[] | null;
  problem: ConfigProblem | null;
}

function fieldsAnswer(message: FormMessage): FieldsAnswer {
  const format = message.lang ?? '';
  const body = message.text ?? '';
  return isConfigFormat(format)
    ? answerFor(format, body)
    : { kind: 'noView', rows: null, problem: null };
}

function answerFor(format: ConfigFormat, body: string): FieldsAnswer {
  const outcome = fieldsOutcome(format, body);
  return {
    kind: outcome.kind,
    rows: outcome.kind === 'rows' ? rowsOf(outcome.fields) : null,
    // Sent whatever the outcome, because the page shows it beside the Contents box on BOTH tabs:
    // a body that does not parse must say so while you are looking at the text, not only after
    // you go looking for the rows.
    problem: describeConfigProblem(format, body) ?? null,
  };
}

function rowsOf(fields: readonly ConfigField[]): { path: string; value: string }[] {
  return fields.map(({ path, value }) => ({ path, value }));
}

/** The rows for one message's format and body, or nothing when that format has no field view. */
function fieldsOf(message: FormMessage, body: string): readonly ConfigField[] | undefined {
  const format = message.lang ?? '';
  return isConfigFormat(format) ? configFields(format, body) : undefined;
}

/** The document with one row's value spliced in — or unchanged, if that row is no longer there. */
function editedConfigBody(message: FormMessage): string {
  const body = message.text ?? '';
  const field = fieldNamed(message, body);
  return field === undefined
    ? body
    : withFieldValues(body, [{ field, value: message.value ?? '' }]);
}

function fieldNamed(message: FormMessage, body: string): ConfigField | undefined {
  return (fieldsOf(message, body) ?? []).find((field) => field.path === message.path);
}

// ---------- form data → typed result ----------

function str(data: Record<string, unknown>, key: string): string {
  const v = data[key];
  return typeof v === 'string' ? v : '';
}

function bool(data: Record<string, unknown>, key: string): boolean {
  return data[key] === true;
}

function isVpnType(value: string): value is VpnType {
  return (VPN_TYPES as readonly string[]).includes(value);
}

/** Bindings as posted by the webview — unknown fields and invalid names are dropped. */
/** Variable rows as posted — same defensive read as the terminal args. */
// eslint-disable-next-line complexity
function readScriptVars(data: Record<string, unknown>): CommandArg[] | undefined {
  const raw = data.scriptVars;
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const rows: CommandArg[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) {
      continue;
    }
    const r = item as Record<string, unknown>;
    const name = typeof r.name === 'string' ? r.name.trim() : '';
    const value = typeof r.value === 'string' ? r.value : '';
    if (name.length === 0) {
      continue;
    }
    const row: CommandArg = { name, value };
    if (typeof r.note === 'string' && r.note.trim().length > 0) {
      row.note = r.note.trim();
    }
    if (r.disabled === true) {
      row.disabled = true;
    }
    rows.push(row);
  }
  return rows.length > 0 ? rows : undefined;
}

function readEnvBindings(data: Record<string, unknown>, stored: Record<string, string> | undefined): Record<string, string> | undefined {
  // A binding this build refuses is KEPT when the person did not touch it (the entry stores it, the run refuses it, and the form names it):
  // saving the notes of an old entry must never delete a stored binding silently. A refused name that was typed now is refused before the save.
  const kept = postedBindings(data.envBindings).filter(([field, name]) => isBindableEnvName(name, field) || stored?.[field] === name);
  return kept.length > 0 ? Object.fromEntries(kept) : undefined;
}

/**
 * The webview's posted form into the values the caller stores.
 *
 * <p>Exported for its test: this is where a field is kept or scrubbed by kind, and the one-time
 * code gate lived here untested until 0.92 while a second, disagreeing copy of the same rule sat
 * in `formSections.ts`. The size and complexity below are pre-existing debt the directive has
 * always covered — it stays ADJACENT to the function, because a doc block between the two
 * detaches it and surfaces 108 lines of it at once.</p>
 */
// eslint-disable-next-line complexity, max-lines-per-function
export function toValues(data: Record<string, unknown>, options: EntityFormOptions): EntityFormValues {
  const kind = (options.lockedKind ?? str(data, 'entityType')) as EntityKind;
  const cloud = cloudSaved(kind === 'db' ? str(data, 'dbType') : '', data.cloud);
  const envBindings = withoutCloudNames(readEnvBindings(data, options.initial?.envBindings), cloud);
  // `keep` and anything unrecognised leave the existing lifetime exactly as it was: renaming
  // an entry must never move the moment it dies.
  const lifetime = applyLifetime(str(data, 'lifetime'), Date.now(), options.initial ?? {});
  const isScript = kind === 'script';
  const isSsh = kind === 'ssh';
  const isKey = kind === 'sshkey';
  const isVpn = kind === 'vpn';
  const isDb = kind === 'db';
  const isTerminal = kind === 'terminal';
  const ownCommand = isTerminal && !keepsClaudeInForm(data, kind);
  const isConfig = kind === 'config';
  const isPayment = kind === 'payment';
  const paymentForm = str(data, 'paymentForm');
  const configFormat = str(data, 'configFormat');

  const portText = str(data, 'port').trim();
  const password = str(data, 'password');
  // Read once and used twice, because the two uses must agree: a cleared password is a DELETED
  // password, and an entry cannot go on claiming a property of a value that is no longer there.
  const clearsPassword = keepsPassword(kind) ? bool(data, 'clearPassword') : options.hasStoredPassword;
  // The four states a password save can be in, decided once: see wovenPasswordSave.ts.
  // Whose the other half is, and what they typed for it. Read before the weave, because the PAIR
  // is judged first: a refused pair must mean nothing was woven rather than a password woven with
  // a partner that was then rejected.
  const secondHalf = {
    own: secondModeOf(data.weaveSecondMode) === 'own',
    typed: secondTyped(data).password2 ?? '',
  };
  const saved = wovenSave(password, bool(data, 'weavePassword'), str(data, 'weaveMethod'), options.initial?.passwordWoven === true, cryptoRandom, secondHalf);
  const privateKey = str(data, 'privateKey');
  const keyEntity = str(data, 'sshKeyEntityId');
  const vpnConfig = str(data, 'vpnConfigContent');
  const vpnType = str(data, 'vpnType');
  const clearVpnConfig = isVpn && bool(data, 'clearVpnConfig');
  const vpnFileName = str(data, 'vpnConfigFileName').trim();
  const dbType = str(data, 'dbType');
  const dbConnection = cloud === undefined ? str(data, 'dbConnection') : cloud.ok ? cloud.connection : '';
  const commandArgs = ownCommand ? normalizeArgs(readArgRows(data)) : undefined;
  const jumpEntity = str(data, 'jumpHostEntityId');
  // Not scrubbed by kind, unlike every field around it: anything can depend on anything, so
  // switching an entity from `ssh` to `credential` must not silently drop what it needs.
  const dependsOnRows = readDependsOnRows(data);
  const dependsOn = normalizeDependsOn(
    dependsOnRows.map((row) => row.targetId),
    options.entityId,
  );
  // Both readers refuse rather than escape, exactly as the host and user fields do: what the
  // webview posts is data, and `sshOptions.ts` is where "is this usable" is decided.
  const forwards = readForwardRows(data);
  const tags = normalizeTags(str(data, 'tags').split(/\s+/));
  // Asked of `formSections.ts` rather than decided again here. The two used to be separate
  // rules that agreed by habit and had already stopped agreeing — a `config` passed this one and
  // had no section in the form. Since 0.92 every kind carries a seed, so nothing is scrubbed by a
  // change of kind any more; the explicit "Remove the stored seed" box is the only way out.
  const isTotpKind = kindCarriesTotp(kind);
  const totpParsed = isTotpKind ? parseTotpSecret(withSteamEncoder(str(data, 'totp'), bool(data, 'totpSteam'))) : undefined;
  const clearTotp = isTotpKind ? bool(data, 'clearTotp') : options.hasStoredTotp;
  const hasTotp = totpParsed !== undefined || (isTotpKind && options.hasStoredTotp && !clearTotp);

  return {
    details: {
      id: options.entityId,
      name: str(data, 'name').trim(),
      envBindings,
      hasTotp: hasTotp || undefined,
      // Gated on the POST-save `hasTotp` above, which already counts a seed pasted in this same
      // save: a preference about a code that does not exist is state nothing reads, and the save
      // that removes a seed is what must take the preference with it.
      totpShowNext: hasTotp && bool(data, 'totpShowNext') ? true : undefined,
      dependsOn: dependsOn.length > 0 ? dependsOn : undefined,
      // Absent means "ask the folder"; present-and-empty means "decided here, and the answer is
      // nothing". The page sends `undefined` only while nobody has touched a switch on an entry
      // that had none — so opening a form and pressing Save never converts an inheriting entry
      // into one that has opted out.
      mcp: readMcpAccess(data.mcp),
      // Set by the create path when an agent makes an entry, and carried through every later
      // edit: a delete permission scoped to `own` needs to know which entries those are.
      mcpCreatedByAgent: options.initial?.mcpCreatedByAgent,
      // #122. Never for an entry authored for someone else: that form draws no box, and a posted
      // value must not mark a record the person never saw the switch for.
      notForExport: options.forSomeoneElse !== true && bool(data, 'notForExport') ? true : undefined,
      // The entity's OWN colour is never edited here — it is set on whichever record is the
      // target of somebody else's dependency, by `dependsOnColors` above. Carrying it through
      // untouched is what keeps an edit from erasing a colour other rows are painted in.
      depColor: options.initial?.depColor,
      expiresAt: lifetime.expiresAt,
      burnPolicy: lifetime.burnPolicy,
      isScript: isScript || undefined,
      scriptLanguage: isScript ? str(data, 'scriptLanguage').trim() || 'bash' : undefined,
      script: isScript ? str(data, 'scriptBody') || undefined : undefined,
      scriptVars: isScript ? readScriptVars(data) : undefined,
      attachmentFileName: bool(data, 'clearAttachment')
        ? undefined
        : str(data, 'attachmentName').trim() || options.initial?.attachmentFileName,
      imageFileName: bool(data, 'clearImage')
        ? undefined
        : str(data, 'imageName').trim() || options.initial?.imageFileName,
      host: isSsh || isVpn ? str(data, 'host').trim() || undefined : undefined,
      user: isSsh || isVpn ? str(data, 'user').trim() || undefined : undefined,
      port: (isSsh || isVpn) && portText !== '' ? Number(portText) : undefined,
      sshKeyPath: isSsh || isKey ? str(data, 'sshKeyPath').trim() || undefined : undefined,
      publicKey: isSsh || isKey ? str(data, 'publicKey').trim() || undefined : undefined,
      sshKeyEntityId: isSsh && keyEntity !== '' ? keyEntity : undefined,
      // The connection-manager fields belong to an SSH connection and to nothing else, so
      // switching an entity to another kind scrubs them exactly as it scrubs every other kind's
      // fields. A pinned host key is kept unless the person asked to forget it.
      jumpHostEntityId: isSsh && jumpEntity !== '' && jumpEntity !== options.entityId ? jumpEntity : undefined,
      portForwards: isSsh && forwards.length > 0 ? forwards : undefined,
      agentForward: isSsh && bool(data, 'agentForward') ? true : undefined,
      hostKey: isSsh && !bool(data, 'clearHostKey') ? options.initial?.hostKey : undefined,
      tags: isSsh && tags.length > 0 ? tags : undefined,
      ...execDetails(data, kind, dependsOn.length, options.entityId), // issue #103 and the SSH link: OS, SSH link, launcher, execute
      isSshEnabled: isSsh,
      isSshKey: isKey || undefined,
      // A key-only preference; kept as it was, because it is set from the tree menu rather
      // than in the form and an edit must not silently unload a served key.
      sshAgent: isKey ? options.initial?.sshAgent : undefined,
      isVpn: isVpn || undefined,
      vpnType: isVpn && isVpnType(vpnType) ? vpnType : undefined,
      vpnConfigFileName:
        isVpn && !clearVpnConfig && vpnFileName.length > 0 ? vpnFileName : undefined,
      isDb: isDb || undefined,
      ...engineFields(isDb ? dbType : ''),
      ...cloudBeside(cloud),
      isPayment: isPayment || undefined,
      // Defaulted rather than left absent, for `configFormat`'s reason: a payment whose form is
      // unknown cannot be rendered, validated, or cleared on a switch, and every one of those would
      // read as a bug rather than as a field nobody filled in.
      paymentForm: isPayment ? formOf(paymentForm) : undefined,
      // Set from the record actually being written, not from the form's checkboxes — the two agree
      // today and the record is the one that decides whether an edit would destroy anything.
      hasMixedField: isPayment && hasMixedField(paymentRecordFor(data, paymentForm)) ? true : undefined,
      isConfig: isConfig || undefined,
      // Defaulted to JSON rather than left absent: a config whose format is unknown cannot be
      // validated, materialised with the right extension, or parsed by a provider — and every
      // one of those failures would read as a bug rather than as a field nobody filled in.
      configFormat: isConfig ? (isConfigFormat(configFormat) ? configFormat : 'json') : undefined,
      configFileName: isConfig ? str(data, 'configFileName').trim() || undefined : undefined,
      isTerminal: isTerminal || undefined,
      command: ownCommand ? str(data, 'command').trim() || undefined : undefined,
      commandArgs: commandArgs !== undefined && commandArgs.length > 0 ? commandArgs : undefined,
      commandNote: isTerminal ? str(data, 'commandNote').trim() || undefined : undefined,
      notes: undefined, // notes now live in SecretStorage, never in metadata
      // Carried, not recomputed from a checkbox: typing nothing must keep a woven password woven,
      // and typing a NEW one without the mark is a replacement that drops it.
      // ...and dropped when the password is cleared. A reviewer found the mark outliving the value:
      // the secret was deleted, `passwordWoven` stood, and the viewer went on offering a
      // two-column row for an entry with nothing in it — every Show answering "not a whole woven
      // pair", every automatic path refusing a password that no longer existed.
      passwordWoven: !isDb && !clearsPassword && saved.woven ? true : undefined,
    },
    // Woven or not, decided in one place: `wovenSave` holds the four states a save can meet, and
    // the refusal it answers with when something was asked for and could not be done.
    newPassword: !isDb && saved.value.length > 0 ? saved.value : undefined,
    wovenRefusal: saved.refusal,
    // What the record should hold afterwards. A value the weave CONSUMED is not in it — that is
    // the rule the whole feature stands on, and `secondRecordFor` is where it is true.
    newSecond: secondRecordFor(secondInputFrom(data, options.storedSecond ?? {}, weavingNow(data, saved, paymentForm))),
    // A config has no password slot, so a stored one is invisible and uneditable — and, until this
    // line, enough to make the entry shareable. Scrubbed on write, exactly as a TOTP seed is when
    // an entity moves to a kind that cannot hold one.
    clearPassword: clearsPassword,
    newPrivateKey: (isSsh || isKey || isVpn) && privateKey.length > 0 ? privateKey : undefined,
    clearPrivateKey: bool(data, 'clearPrivateKey') || bool(data, 'clearVpnKey'),
    newVpnConfig: isVpn && vpnConfig.length > 0 ? vpnConfig : undefined,
    clearVpnConfig,
    newDbConnection: isDb && dbConnection.length > 0 ? dbConnection : undefined,
    clearDbConnection:
      isDb && options.initialDbConnection !== undefined && dbConnection.length === 0,
    newAttachment: str(data, 'attachmentContent') || undefined,
    clearAttachment: bool(data, 'clearAttachment'),
    newImage: str(data, 'imageContent') || undefined,
    clearImage: bool(data, 'clearImage'),
    newNotes: str(data, 'notes'),
    newFields: kind === 'credential' ? pickFields({ login: str(data, 'login'), url: str(data, 'url') }) : undefined,
    // Sent whole and unconditionally for a config, so that emptying the box empties the document.
    // Every other secret here treats blank as "keep what is stored"; this one cannot, because the
    // form was prefilled with the stored text and blank is therefore a deliberate edit.
    newConfigBody: isConfig ? str(data, 'configBody') : undefined,
    // Guarded by `isPayment`, so a kind that is not one cannot write a payment record and an entity
    // converted AWAY from payment stops writing one. `paymentRecordFor` also strips what the CHOSEN
    // form does not own — the erase-on-switch the person agreed to a moment ago.
    newPayment: isPayment ? paymentRecordFor(data, paymentForm) : undefined,
    newTotp: totpParsed?.uri,
    clearTotp,
    clearHostKey: bool(data, 'clearHostKey'),
    alwaysRun: options.alwaysRun === undefined ? undefined : isTerminal && bool(data, 'alwaysRun'),
    // Only the rows whose colour is one this build knows. A row posting an unrecognised key
    // still creates the RELATIONSHIP above — it just does not restamp the target's colour,
    // which is the safe half to drop.
    dependsOnColors: dependsOnRows.filter((row) => isDepColorKey(row.color)),
  };
}

/**
 * The dependency rows as the webview posts them: `{ targetId, color }`.
 *
 * <p>Read defensively like every other row list here — the payload crosses a webview boundary,
 * so a malformed row is dropped rather than trusted. The folder each row was picked through is
 * NOT read: it exists only to narrow the second dropdown, and storing it would be a second
 * source of truth for where an entity lives, going stale the first time one is moved.</p>
 */

export { FormMessage };

/**
 * The fields this save is ABOUT TO weave, from both forms that can.
 *
 * <p>Only a weave that actually happened counts: a refused one consumed nothing, so a value typed
 * beside it is an ordinary second value and belongs in the record rather than being dropped. The
 * payment side reports the fields it marked that were not already woven, which is the same list
 * `weavePaymentFields` will act on.</p>
 */
function weavingNow(
  data: Record<string, unknown>,
  saved: { woven: boolean; refusal: string },
  chosen: string,
): readonly WeavePoint[] {
  const password: readonly WeavePoint[] = saved.woven && saved.refusal === '' ? ['password'] : [];
  return [...password, ...paymentWeavingNow(data, chosen)];
}
