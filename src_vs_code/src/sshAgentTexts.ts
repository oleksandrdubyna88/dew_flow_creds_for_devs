import { ALLOW_LONGER, ALLOW_WINDOW, ALLOW_WINDOW_MS, LONGER_WINDOWS_MS, LongerOffer } from './agentConsent';
import { GrantOutcome, MAX_WINDOW_MS, OpenWindow, WindowScope } from './allowWindows';
import { RefusalKind } from './consentTurns';
import { clockUntil, localRequestTimeLine, localWallTime } from './requestTime';
import { MAX_DISPLAY, SESSION_BIND_SINCE, SignOrigin, SignPurpose, describePurpose, describePurposeForLog, describeServerLine, displayText } from './sshAgentProtocol';
import { AgentKey } from './sshAgentServer';
import { SSH_BUDGET_WINDOW_MS, SSH_PROMPT_BUDGET } from './sshPromptBudget';

/**
 * The words the SSH agent's gate says about a request that was not simply answered (#197, E2.3): the log line of every
 * way a request is refused, the information message when a timed answer crossed a fence, and how a duration reads.
 * Pure text with no `vscode` and no state — moved out of `sshAgentManager.ts` so that file stays under its size limit
 * and the wording can be read in one place.
 */

/**
 * What a person is TOLD when a timed answer crossed a fence (#197, E2.3) — the information message that goes with
 * `CROSSED_LINE`, the log line just below. The click they made allowed one signature and opened no
 * window; without the message the window simply never appears and nothing says why.
 */
export const CROSSING_NOTICE: ReadonlyMap<GrantOutcome, string> = new Map([
  [
    'fenced-key',
    'Ask for Every Use Again was used while you were choosing — this signature was allowed once; no window was opened.',
  ],
  [
    'fenced-lock',
    'The vault was locked, here or in another VS Code window, while you were choosing — this signature was allowed once; no window was opened.',
  ],
]);

/**
 * What the agent log says when a timed answer crossed something (#197, E2.1/E2.2): the key was removed or replaced
 * while the prompt was open, or the vault was locked, or *Ask for Every Use Again* was used. The last two still
 * allow the ONE signature; none opens a window. The record must say which, because the outcome differs from the
 * click the person made. For the last two the person is told as well, in an information message
 * (`CROSSING_NOTICE`, just above). Moved here from `sshAgentManager.ts` in E3.1.
 */
const CROSSED_LINE: ReadonlyMap<GrantOutcome, (answered: string) => string> = new Map<GrantOutcome, (answered: string) => string>([
  ['stale-key', () => 'answered after the key was removed or replaced — no window was opened'],
  ['fenced-key', (answered) => `answered ${answered} after Ask for Every Use Again — allowed once, no window was opened`],
  ['fenced-lock', (answered) => `answered ${answered} after the vaults were locked — allowed once, no window was opened`],
]);

/** The answer as the log quotes it: its label, and the length when it was a long one — `"Allow longer…" (4 hours)`. */
function answeredText(answer: string, ms: number | undefined): string {
  return ms === undefined ? `"${answer}"` : `"${answer}" (${durationText(ms)})`;
}

/**
 * The log line for a timed answer that crossed something, naming the ANSWER that was given (E3.2: the table used to
 * quote *Allow for 10 minutes* for every crossing). `undefined` for an outcome that crossed nothing.
 */
export function crossedLine(outcome: GrantOutcome, answer: string, ms?: number): string | undefined {
  return CROSSED_LINE.get(outcome)?.(answeredText(answer, ms));
}

/** A reason *Allow longer…* cannot be honoured, as the person is told — `why` has no trailing period. */
export function pickRefusedNotice(why: string): string {
  return `${why}. This signature was allowed once; no window was opened.`;
}

/** A reason as it reads in the MIDDLE of a log sentence (`… but longer windows need …`): the reasons are written to stand alone, capitalised. */
function midSentence(why: string): string {
  return why.charAt(0).toLowerCase() + why.slice(1);
}

/** The log line when *Allow longer…* came back but could no longer be honoured, so no list was opened (the middle check). */
export function noListLine(key: Pick<AgentKey, 'name'>, why: string): string {
  return `"${key.name}": answered "${ALLOW_LONGER}" but ${midSentence(why)} — allowed once, no list was opened`;
}

/** The log line when a length was picked but could no longer be honoured at the pick. */
export function pickRefusedLine(key: Pick<AgentKey, 'name'>, ms: number, why: string): string {
  return `"${key.name}": picked ${durationText(ms)} but ${midSentence(why)} — allowed once, no window was opened`;
}

/**
 * The log line when a shorter length was picked while a longer login window still stands: the pick changed nothing
 * (`grantWindow` keeps the later window), and the record must say so — otherwise the person's 1 hour simply vanishes.
 */
export function keptLaterLine(ms: number, standingUntil: number): string {
  return `answered ${answeredText(ALLOW_LONGER, ms)} — the earlier login window until ${localWallTime(new Date(standingUntil))} stands, no new window was opened`;
}

/** What the person is told, once, when the length they picked was shorter than the login window that still stands. */
export function keptLaterNotice(standingUntil: number): string {
  return `Your earlier login window until ${localWallTime(new Date(standingUntil))} still stands — the shorter length you picked was not applied.`;
}

/** What the person is told when idle auto-lock is turned off and login windows were open. */
export function loginWindowsEndedNotice(keys: number): string {
  return `Idle auto-lock is off, so the login windows of ${plural(keys, 'key')} were ended — a long window needs idle auto-lock to end it.`;
}

// ---- a lock made in another VS Code window (#270) ---------------------------------------------------------------------

/**
 * How a text names where a vault lock reaches (#270, Q4) — ONE place: the prompt and the list of lengths read these.
 * The long form, "every VS Code window of this profile on this computer", is in the help, the README and the setting,
 * which are plain files; `sshAgentWords.test.ts` and `sshAgentHelp.test.ts` hold all of them to the same reach.
 */
export const LOCK_REACH = 'any VS Code window';
export const LOCK_REACH_OF_PROFILE = `${LOCK_REACH} of this profile`;

/** Why every window ended, for the agent log: a lock made elsewhere, or a signal that cannot be read (fail closed). */
export function endedElsewhereReason(look: 'no' | 'locked' | 'unreadable'): string {
  return look === 'unreadable' ? 'whether the vault was locked in another VS Code window cannot be read' : 'the vaults were locked in another VS Code window';
}

/** What the person is told, once per lock, in a window whose live signing windows a lock made elsewhere ended. */
export function lockedElsewhereNotice(keys: number): string {
  return `The vault was locked in another VS Code window, so the signing windows of ${plural(keys, 'key')} in this window were ended.`;
}

/** What a window says, once per episode, when it cannot read whether another window locked: it keeps no window. */
export function lockSignalUnreadableWarning(reason: string): string {
  return `CredsForDevs cannot read whether the vault was locked in another VS Code window (${reason}): until it can, no SSH signing window stays open in this window — every signature asks.`;
}

/** One entry of the list of lengths: the label the person sees, when it ends, and the length it stands for. */
export interface LongerItem {
  readonly label: string;
  readonly description: string;
  readonly ms: number;
}

/**
 * The list *Allow longer…* opens: 1, 4, 8 and 12 hours with the time each would end, computed when the list opens —
 * so it says "from your pick, about …": the window itself starts at the pick, not at the list (E3.3 review L5/F3; the
 * row shows the true end afterwards) — and the sentence that says a lock ends it earlier: a lock in ANY VS Code window
 * of the profile (#270), while the idle auto-lock it names is this window's own ("here"). `offsetMinutes` is the zone,
 * as a number, like the rest of `requestTime.ts`.
 */
export function longerItems(now: number, offsetMinutes: number, autoLockMinutes: number): LongerItem[] {
  return LONGER_WINDOWS_MS.map((ms) => ({
    label: durationText(ms),
    description:
      `from your pick, about ${clockUntil(now + ms, now, offsetMinutes)}, ` +
      `or until the vault locks in ${LOCK_REACH} (idle auto-lock here: ${autoLockMinutes} min)`,
    ms,
  }));
}

/**
 * What the window line says for a window that has no workspace name: VS Code gives `undefined` when no folder or
 * workspace is open. The brackets keep it from reading as a folder called "no folder open".
 */
export const NO_FOLDER_WINDOW = '(no folder open)';

/**
 * The VS Code window a prompt belongs to, as the prompt names it (#284): every window runs its own agent and shows its
 * own prompts, and a process outside VS Code can reach any window's agent — so the person must be able to tell WHICH
 * window's vault and allow-windows a prompt is about. `name` is `vscode.workspace.name` (a folder name, or the
 * `.code-workspace` name, for a multi-root window) — somebody else's text, an outside value like any other: it goes
 * through `displayText`, so a newline or control character cannot start a line of its own and a long one is cut at
 * `MAX_DISPLAY`. A missing or blank name is the no-folder text. The caller passes the vscode value; this stays pure.
 */
export function windowLabel(name: string | undefined): string {
  return name === undefined || name.trim() === '' ? NO_FOLDER_WINDOW : displayText(name, MAX_DISPLAY);
}

/** The line that names the window — one place, so the modal and the list say it in the same words. */
export function windowLine(label: string): string {
  return `VS Code window: ${label}`;
}

/**
 * The list's title: the key's name is somebody else's text, so it goes through `displayText` like every name in a
 * prompt; the window is named in it as in the modal (#284), because the list is the second step of the same prompt.
 */
export function listTitle(name: string, window: string): string {
  return `How long may "${displayText(name, MAX_DISPLAY)}" log in without asking? (${windowLine(window)})`;
}

/** The list's placeholder: what it covers, what Escape does, and the time this request really has left. */
export function listPlaceholder(leftMs: number): string {
  return (
    'SSH logins only, git push and fetch included. Escape refuses this signature. ' +
    `Unanswered, it is refused after ${timeLeftText(leftMs)}.`
  );
}

/** What the signing modal needs: the request, the time it has left and whether the longer window may be offered. */
export interface SigningPrompt {
  readonly key: AgentKey;
  readonly purpose: SignPurpose;
  readonly asked: Date;
  readonly leftMs: number;
  readonly offer: LongerOffer;
  /** What the connection's marks said when the request arrived (#271): a forwarded one gets a line of its own. */
  readonly origin: SignOrigin;
}

/**
 * The line a request marked as forwarded gets in its prompt (#271), whatever it signs. Written by this build only, as
 * a paragraph of its own: no user name can imitate it. It says what the agent KNOWS — the mark of the `ssh` on this
 * computer — and names no host: the host key in a bind is not verified here (question Q5 of the plan: this is the place).
 */
export const FORWARDED_REQUEST_LINE = 'Forwarded request: the ssh on this computer marked it as passed on from a remote host (agent forwarding, -A).';

/**
 * What the allow windows mean for a host the agent is forwarded to — the end of the hint under *Forward the SSH agent*
 * in the entry form (#259, #271), as HTML. The lengths and the OpenSSH version are read from the constants the agent
 * enforces, so the hint cannot drift from them.
 *
 * <p>It must promise no more than the mark gives (#271, the plan round's finding 0): what sends NO mark is named, with
 * the plain statement that a longer window still covers it.</p>
 */
export const FORWARD_WINDOWS_HINT_HTML =
  `${ALLOW_WINDOW_MS / 60_000} minutes for any signature. A longer window (up to ${MAX_WINDOW_MS.login / 3_600_000} hours for SSH logins) ` +
  `does not cover a request that OpenSSH ${SESSION_BIND_SINCE} or newer on this computer marked as forwarded, so such a login asks again. ` +
  'What sends no mark is not told apart from your own logins, and a longer window still covers it: an older <code>ssh</code> or another client, ' +
  'and an agent socket passed on by other means (<code>ssh -R</code> of the socket, a container mount, <code>socat</code>)';

/**
 * The line of a request whose connection sent a bind that could not be read (#271, the security review's Low 1). It
 * is refused a long window like a forwarded request, and says only what is known: NOT that `ssh` marked it — a cut,
 * crafted or newer-format bind says nothing about who sent it.
 */
export const UNREADABLE_MARK_LINE = 'Unreadable session mark: this connection sent a session mark that could not be read, so it is asked like a forwarded request.';

/** The agent log's line for a request marked as forwarded, written when it arrives — covered by a window or asked. */
export function forwardedArrivalLine(name: string, purposeText: string): string {
  return `"${name}": a request marked as forwarded (agent forwarding) — ${purposeText}`;
}

/** The same for a request whose connection's mark could not be read. */
export function unreadableArrivalLine(name: string, purposeText: string): string {
  return `"${name}": a request on a connection whose session mark could not be read — ${purposeText}`;
}

const ARRIVAL_LINES: ReadonlyMap<SignOrigin, (name: string, purposeText: string) => string> = new Map([
  ['forwarded', forwardedArrivalLine],
  ['unreadable', unreadableArrivalLine],
]);

/** The log's line for a request at arrival, by its origin — `undefined` for an origin the log says nothing about. */
export function arrivalLine(origin: SignOrigin, name: string, purposeText: string): string | undefined {
  return ARRIVAL_LINES.get(origin)?.(name, purposeText);
}

/** The prompt's line for a request, by its origin: one for each mark, none for a request with no mark or a bound one. */
const ORIGIN_LINES: ReadonlyMap<SignOrigin, string> = new Map<SignOrigin, string>([
  ['forwarded', FORWARDED_REQUEST_LINE],
  ['unreadable', UNREADABLE_MARK_LINE],
]);

/**
 * What the modal says: the key, the request, who asked and when, WHICH VS Code window this is (#284), what each answer
 * does, and the time left. `window` is a `windowLabel` — already safe to show. Moved here from `sshSignPrompt.ts` so
 * the whole text is pure and a test reads strings, not a stubbed `vscode`.
 */
export function signingText({ key, purpose, asked, leftMs, offer, origin }: SigningPrompt, window: string): string {
  return (
    `Use the SSH key "${displayText(key.name, MAX_DISPLAY)}" to sign ${describePurpose(purpose)}?\n${localRequestTimeLine(asked)}\n` +
    `${windowLine(window)}\n\n` +
    `${key.fingerprint}\n\n` +
    originParagraph(origin) +
    serverParagraph(purpose) +
    `The key itself never leaves this window. ${offerSentence(offer)}\n\n` +
    `${WINDOW_RISK}\n\nUnanswered, it is refused after ${timeLeftText(leftMs)}.`
  );
}

/**
 * Who a window lets through, and what ends every one — said in the prompt that opens it. Any process of the person's
 * that reaches the agent signs without asking while a window is open. A lock in ANY VS Code window of the profile ends
 * every window (#270; until then a lock reached its own window only, #197 Q-B). *Ask for Every Use Again* stays what
 * the row shows: this key's windows in this VS Code window (#270, Q3 — `SshAgentManager.endWindows` publishes nothing).
 */
const WINDOW_RISK =
  'While a window is open, any process running as you that reaches this agent — an AI agent in a terminal, a script, ' +
  `WSL, a host you forwarded the agent to — uses this key without asking. Locking the vault in ${LOCK_REACH_OF_PROFILE} ` +
  'ends every window; "Ask for Every Use Again" on the key\'s row ends this key\'s windows in this VS Code window.';

const TEN_MINUTES = 'allow every use of this key for 10 minutes — long enough for a push that signs and authenticates in one go';

/** The answers on offer; when the longer window may not be offered, the reason takes its place (no trailing period in `why`). */
function offerSentence(offer: LongerOffer): string {
  return offer.offer
    ? `Allow once; ${TEN_MINUTES}; or allow SSH logins with this key for longer, up to 12 hours — logins include git push and fetch over SSH.`
    : `Allow once, or ${TEN_MINUTES}. ${offer.why}.`;
}

/** The origin's line as a paragraph of its own — nothing unless the request's connection carried a mark that has one. */
function originParagraph(origin: SignOrigin): string {
  const line = ORIGIN_LINES.get(origin);
  return line === undefined ? '' : `${line}\n\n`;
}

/** The server line of a login prompt as a paragraph of its own — nothing for a request that names no server. */
function serverParagraph(purpose: SignPurpose): string {
  const line = describeServerLine(purpose);
  return line === '' ? '' : `${line}\n\n`;
}

/** What each window is called in the agent log (I10) — a closed Map, never a computed name. */
const WINDOW_NAME: ReadonlyMap<WindowScope, string> = new Map<WindowScope, string>([
  ['all', '10-minute window'],
  ['login', 'login window'],
]);

/** I10: a silent signature says which window allowed it, until when, and when it was granted. */
export function coveredLine(name: string, scope: WindowScope, window: OpenWindow, purposeText: string): string {
  return (
    `allowed without asking: ${WINDOW_NAME.get(scope) ?? 'window'} of "${name}" until ${localWallTime(new Date(window.until))} ` +
    `(granted ${localWallTime(new Date(window.grantedAt))}) for ${purposeText}`
  );
}

/** Told to a person whose click arrived after its request was refused — VS Code cannot close a modal or a list for them. */
export function staleNotice(bound: string): string {
  return `That signing request had already been refused — it waited longer than ${bound}, or its program had gone. Nothing was signed.`;
}

/** Told once when a prompt is still open from an earlier request and new ones are refused behind it. */
export function orphanNotice(name: string): string {
  return `A signing prompt for "${displayText(name, MAX_DISPLAY)}" is still open from an earlier request — answer or close it.`;
}

/** A stored key was written again and the agent now serves the NEW one (#257); an open allow window ended with the old key, and the next signature asks. */
export function replacedNotice(name: string, windowEnded: boolean): string {
  const ended = windowEnded ? ' Its allow window ended: the next signature asks.' : '';
  return `"${displayText(name, MAX_DISPLAY)}" was replaced in the SSH agent by its new key.${ended}`;
}

/** How many names a notice lists before it says "and N more". */
const NAMES_SHOWN = 5;

function namesOf(names: readonly string[]): string {
  const shown = names.slice(0, NAMES_SHOWN).map((name) => `"${displayText(name, MAX_DISPLAY)}"`);
  return names.length > NAMES_SHOWN ? `${shown.join(', ')} and ${names.length - NAMES_SHOWN} more` : shown.join(', ');
}

/**
 * One event took keys out of the vault or into the Trash: several (a folder deleted, say), said once, not once per key (#257);
 * or one this window was not told of — another window's delete or Trash move (#439).
 */
export function goneNotice(names: readonly string[]): string {
  const one = names.length === 1;
  return `${one ? '1 key is' : `${names.length} keys are`} no longer served by the SSH agent: ${one ? 'its entry was' : 'their entries were'} deleted or moved to the Trash (${namesOf(names)}).`;
}

/** An account was removed: its keys went with it, said once (#257). */
export function accountGoneNotice(names: readonly string[]): string {
  return `${names.length === 1 ? '1 key is' : `${names.length} keys are`} no longer served by the SSH agent: the account ${names.length === 1 ? 'it belongs' : 'they belong'} to was removed (${namesOf(names)}).`;
}

/**
 * Why a changed key was let go: its new value `unusable` (not a key, cleared, damaged), the entry or the value under an entry
 * `pin` (the key may be fine; an automatic read never asks for the PIN), or the read could not be `unchecked` (timed out, kept
 * changing, failed).
 */
export type UnservedCause = 'unusable' | 'unchecked' | 'pin';

const UNSERVED_TAIL: ReadonlyMap<UnservedCause, string> = new Map<UnservedCause, string>([
  ['unusable', 'its key changed and the new value cannot be used without asking. The reason is in "CredsForDevs: SSH Agent". Fix the key, then use Add to SSH Agent.'],
  ['unchecked', 'its key changed and the new value could not be checked. The reason is in "CredsForDevs: SSH Agent". Try Add to SSH Agent again.'],
  ['pin', 'its key changed and the entry is protected with its own PIN, so the new key needs its PIN and the agent never asks for one on its own. Use Add to SSH Agent and enter the PIN.'],
]);

/** A stored key changed (or vanished) and cannot be served, so the agent let it go (#257); the next step fits the cause, the reason is in the agent's log. */
export function unservedNotice(name: string, cause: UnservedCause): string {
  return `"${displayText(name, MAX_DISPLAY)}" is no longer served by the SSH agent: ${UNSERVED_TAIL.get(cause) ?? ''}`;
}

export type RefusalLine =(key: AgentKey, purpose: SignPurpose, bound: string) => string;

/** The log line of each way a request is refused without being answered. A Map, never a computed lookup (C8). */
export const REFUSAL: ReadonlyMap<RefusalKind, RefusalLine> = new Map<RefusalKind, RefusalLine>([
  ['timed-out', (_key, purpose, bound) => `no answer in ${bound} — refused ${describePurposeForLog(purpose)}`],
  ['gone', (key) => `"${key.name}": the program that asked has gone — refused`],
  ['full', (key) => `"${key.name}": too many requests are waiting for an answer — refused (one line for this burst)`],
  [
    'orphaned',
    (key) =>
      `"${key.name}": a signing prompt is still open from an earlier request — new requests are refused until it is answered or closed`,
  ],
  ['too-late', (key) => `"${key.name}": the request waited too long behind another prompt — refused without a prompt`],
]);

/**
 * The log line of a request that joined the queue behind the prompt already open for its key — so a request that is
 * only waiting is never mistaken for a hung one. One per waiter; the bound is the fixed one, counted from arrival.
 */
export function queuedLine(key: AgentKey, bound: string): string {
  return (
    `"${key.name}": waiting behind the signing prompt already open for this key — ` +
    `it is asked when that one is answered (refused if it waits past ${bound})`
  );
}

/** The log line for a refusal — a fallback keeps the lookup total should a kind ever be added without a line. */
export function refusalLine(kind: RefusalKind, key: AgentKey, purpose: SignPurpose, bound: string): string {
  return (REFUSAL.get(kind) ?? ((k: AgentKey) => `"${k.name}": refused`))(key, purpose, bound);
}

const plural = (count: number, unit: string): string => `${count} ${unit}${count === 1 ? '' : 's'}`;

const HOUR_MS = 3_600_000;

/** An exact number of hours, one or more — "1 hour", "12 hours"; an hour and a half stays "90 minutes". */
function isWholeHours(ms: number): boolean {
  return ms >= HOUR_MS && ms % HOUR_MS === 0;
}

/**
 * A FIXED bound, to the nearest unit: "5 minutes", "1 minute", "1 hour" (a whole number of hours only) — or seconds
 * under a minute, so a short bound never reads "0 minutes". Not for a time that is running out: see `timeLeftText`.
 */
export function durationText(ms: number): string {
  if (isWholeHours(ms)) {
    return plural(ms / HOUR_MS, 'hour');
  }
  const minutes = Math.round(ms / 60_000);
  return minutes >= 1 ? plural(minutes, 'minute') : plural(Math.max(1, Math.round(ms / 1000)), 'second');
}

/**
 * The time a prompt has LEFT, as the person is told it: rounded DOWN (a prompt never promises more time than it
 * has — 30 s left must not read "1 minute"), and in seconds below two minutes, where a minute is too coarse to act on.
 */
export function timeLeftText(ms: number): string {
  if (ms >= 120_000) {
    return plural(Math.floor(ms / 60_000), 'minute');
  }
  return plural(Math.max(1, Math.floor(ms / 1000)), 'second');
}

/**
 * The three user-facing sentences that used to live inside code (#197 E3.4, coai plan-gate finding 3): exported so a
 * test reads STRINGS, never source text. What a signature prompt offers, said where the person meets it — the
 * relay row in Agents, the notice at startup, the note after *Add to SSH Agent*.
 */

/** The relay row's detail line in the agent doors. */
export const RELAY_ROW_DETAIL = 'ssh and git inside WSL can use this key, asking on Windows first (once, for 10 minutes, or for SSH logins up to 12 hours).';

/** The one line at startup when keys are already served. */
export function KEYS_SERVED_NOTICE(count: number): string {
  return `${count} SSH key(s) are served by the CredsForDevs agent. A signature asks first; the answer covers it once, every use for 10 minutes, or SSH logins for up to 12 hours; see "CredsForDevs: SSH Agent" for the record.`;
}

/** What *Add to SSH Agent* tells the person once the key is served. */
export const AGENT_SERVED_NOTE = 'New terminals get SSH_AUTH_SOCK automatically; a signature asks first — once, for 10 minutes, or logins for up to 12 hours.';

/**
 * The prompt budget's words (#260, `sshPromptBudget.ts`): the notice a person gets once per pause, its one button, the
 * log line of the pause and the line when prompts come back. The numbers are read from the budget's constants.
 */

/** The one button of the pause notice: it ends THAT pause. */
export const RESUME_PROMPTS = 'Resume Prompts';

/** "6 signing prompts in 10 minutes" — the budget as a person reads it. */
const BUDGET_SPENT = `${SSH_PROMPT_BUDGET} signing prompts in ${durationText(SSH_BUDGET_WINDOW_MS)}`;

/** What the person is told, once per pause: why nothing asks any more, how to be asked again, and the answer for a burst. */
export function budgetPausedNotice(name: string): string {
  return (
    `"${displayText(name, MAX_DISPLAY)}" showed ${BUDGET_SPENT}, so further requests for this key are refused without asking. ` +
    `Press ${RESUME_PROMPTS} to be asked again (after closing this, run ${RESUME_COMMAND} from the key's menu or the Command Palette) — ` +
    `prompts also come back by themselves once nothing has asked for ` +
    `${durationText(SSH_BUDGET_WINDOW_MS)}. For a burst of your own, answer ${ALLOW_WINDOW}.`
  );
}

/** The agent log's one line for a pause, at its start. */
export function budgetPausedLine(name: string): string {
  return (
    `"${name}": ${BUDGET_SPENT} — further requests are refused without a prompt until ${RESUME_PROMPTS} is pressed ` +
    `or nothing asks for ${durationText(SSH_BUDGET_WINDOW_MS)} (one line for this pause)`
  );
}

const RESUMED_BECAUSE: ReadonlyMap<'pressed' | 'quiet' | 'command', string> = new Map([
  ['pressed', `${RESUME_PROMPTS} was pressed`],
  ['quiet', `nothing asked for ${durationText(SSH_BUDGET_WINDOW_MS)}`],
  ['command', 'Resume SSH Agent Prompts was used'],
]);

/** The agent log's line when a pause ends and prompts come back — the button, or the quiet minutes. */
export function promptsResumedLine(name: string, why: 'pressed' | 'quiet' | 'command'): string {
  return `"${name}": prompts resume — ${RESUMED_BECAUSE.get(why) ?? why}`;
}

/**
 * The way back that outlives the notice (coai code round, finding 1): a closed notice must not leave a pause that only
 * quiet can end while something keeps asking. The command is in the Command Palette and on a paused key's row.
 */
export const RESUME_COMMAND = 'Resume SSH Agent Prompts';

/** What the command says when no key is paused. */
export const NO_PAUSED_PROMPTS = 'No key in the SSH agent has its prompts paused.';

/** What a paused key's row says, in its grey description. */
export const PROMPTS_PAUSED_ROW = 'prompts paused';

/** What the command says once a key's pause ended. */
export function promptsResumedNotice(name: string): string {
  return `"${displayText(name, MAX_DISPLAY)}" asks again: its next signature request shows a prompt.`;
}

/** What *Ask for Every Use Again* tells the person: which of the two things is true of this key. */
export function askedAgainMessage(name: string, hadWindow: boolean): string {
  return hadWindow
    ? `"${name}" asks for every use again — the key stays loaded.`
    : `"${name}" had no open window — every use already asks.`;
}

/** What *Unload from This Agent* in the SSH Agents section says (#468): the entry keeps its mark, so the key is not gone for good. */
export function unloadedHereNotice(name: string, entry: { sshAgent?: boolean; pinProtected?: boolean } | undefined): string {
  const unloaded = `"${displayText(name, MAX_DISPLAY)}" was unloaded from the agent of this window.`;
  return entry?.sshAgent === true ? `${unloaded} It is still marked for the agent${wayBack(entry.pinProtected === true)}` : unloaded;
}

/** The agent never asks for a PIN by itself, so a reload does not bring a protected key back. */
function wayBack(pinProtected: boolean): string {
  return pinProtected ? ', but it has its own PIN. To serve it again, choose Remove from SSH Agent and then Add to SSH Agent.' : ', so it comes back when this window reloads.';
}

/** An action of that section on a row whose key was unloaded or replaced before the click. */
export function keyChangedNotice(name: string): string {
  return `The key "${displayText(name, MAX_DISPLAY)}" has changed meanwhile. Nothing was done. The list is up to date now.`;
}
