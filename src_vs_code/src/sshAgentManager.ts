import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { SignOrigin, SignPurpose, keyTypeOf } from './sshAgentProtocol';
import { Closing, ConsentTurns, RefusalKind, TurnOutcome } from './consentTurns';
import { CROSSING_NOTICE, crossedLine, durationText, keptLaterLine, keptLaterNotice, longerItems, loginWindowsEndedNotice, noListLine, orphanNotice, pickRefusedLine, pickRefusedNotice, queuedLine, refusalLine, staleNotice } from './sshAgentTexts';
import { SshAgentVoice } from './sshAgentVoice';
import { PausedKey, PromptPauses } from './sshPromptPauses';
import { AgentKey, SshAgentServer, agentSocketPath } from './sshAgentServer';
import { ParsedSshKey } from './sshKeyParse';
import { SecretOpener } from './secretOpener';
import { automaticOpenerFor } from './automaticRead';
import {
  ALLOW_LONGER,
  ALLOW_WINDOW,
  CONSENT_TIMEOUT_MS,
  ListPick,
  LongWindowClaim,
  LongerOffer,
  ONCE,
  SigningAnswer,
  SigningDecision,
  answerFromList,
  answerFromModal,
  decideSigning,
  longWindowClaim,
  longerOffer,
} from './agentConsent';
import { AskTicket, GrantOutcome, NO_WINDOWS, OpenWindow, ScopeWindows, WindowScope, askTicket, KeyRef, endAllWindows, endLoginWindows, endWindows, forgetKey, grantWindow, scopesFor, withEndOnBothClocks } from './allowWindows';
import type { LockLook } from './lockSignal';
import { Approval, Moment, SigningWindows, monotonicSource } from './sshAgentWindows';
import { askSigning, pickLength } from './sshSignPrompt';
import { signsWithSha1 } from './sshAgentSign';
import { ForwardedMarks, LoadedKey, ServedKey, keyFromOpened, removeSocketFile, signingFor } from './sshAgentKeys';
import type { ProfileChange } from './profileChanges';
import { SlotStamps } from './slotStamps';
import { AgentSide, KeyReconciler, Served, loadMarkedKeys, markedButUnloaded, removedWhileStarting, servable } from './sshAgentReconcile';
import { StorageManager } from './storageManager';
import { EntityMetadata, TreeNode } from './types';

/**
 * One request as it ARRIVED (#197, E3.1): the key, what is being signed, the time of the request (what the prompt
 * shows), the key's generation (what a window is granted to) and, since E3.3, the `claim` — whether a long window may
 * cover it, decided ONCE here from the manager's own loaded key, the request's flags and, since #271, the `origin` its
 * connection's marks gave it (a request marked as forwarded never rides a long window). Built before the first `await`.
 */
interface Arrival {
  readonly key: AgentKey;
  readonly purpose: SignPurpose;
  readonly asked: Date;
  readonly arrived: KeyRef;
  readonly origin: SignOrigin;
  readonly claim: LongWindowClaim;
  /** What stands for this request from its arrival to its signature (#270): the gate's yes, and what the last check is asked about. */
  readonly approval: Approval;
}

/**
 * The editor's half of the SSH agent: which keys are loaded, the modal in front of every
 * signature no open window covers, and the `SSH_AUTH_SOCK` that makes `ssh` and `git` find it.
 *
 * <p>Key material lives in this object's memory for as long as a key is loaded, and NOWHERE else — the point of the
 * feature is that no file with mode 0600 exists to be read, copied or left behind by a crash. `dispose()` drops it
 * with the window, as it does for the agent broker's grants. Revocation is also `revoke()` on the key object, called
 * by `unload()`, by a later `load` of the same entity and by `dispose()`, so a holder that kept the object cannot sign
 * with it (#197).</p>
 *
 * <p><b>The confirmation is per use, unless the person opens a window — and a window cannot be opened by
 * accident.</b> "Allow for 10 minutes" exists because `git push` signs and authenticates in one breath and two
 * modals per push would teach people to click without reading; "Allow longer…" (1-12 hours) covers SSH logins
 * only. Both are per KEY, remembered in memory only, ended by a lock in any VS Code window of the profile (#270:
 * `lockSignal.ts`, read by the holder before every read of the book), and stated in the dialog rather than implied.</p>
 */

export class SshAgentManager implements vscode.Disposable {
  private server: SshAgentServer | undefined;
  private readonly keys = new Map<string, LoadedKey>();
  private readonly forwarded = new ForwardedMarks();
  /**
   * The holder of the open "allow without asking" windows (`sshAgentWindows.ts`; `allowWindows.ts` holds the rules).
   * In memory only, by design. Built in the constructor body, after `monotonic` is set.
   */
  private readonly windows: SigningWindows;
  /** The last generation `serve` handed out. */
  private generations = 0;
  /** What a `load` of one key must see unchanged across its read — writes of THAT slot, whole-profile changes, an unload (#257). */
  private readonly stamps = new SlotStamps();
  /** What keeps the served keys true to the vault after they are served (#257); the wiring feeds it the storage's events. */
  readonly reconciler: KeyReconciler;
  /** Monotonic time for the window book's second clock (see `monotonicSource`). */
  private readonly monotonic: () => number;
  /** One prompt per key at a time: the queue, the cap, the floor, the orphaned-modal slot (`consentTurns.ts`). */
  private readonly turns: ConsentTurns;
  /** How many modals a key may show before its prompts pause (#260): the holder of the immutable budget (`sshPromptPauses.ts`). */
  private readonly pauses: PromptPauses;
  /** The agent's log and its messages to the person (`sshAgentVoice.ts`); closed by `dispose()`. */
  private readonly voice = new SshAgentVoice();
  /** Set by `dispose()` for good. */
  private disposed = false;
  /**
   * Told whenever the book of windows changes — a grant, an expiry, a lock, the row button, an unload — so the
   * key's row can repaint (#197, E2.2). A FIELD with a no-op default, not a constructor parameter: the
   * constructor is at the complexity limit, and `sshAgentWiring.ts` sets it to the tree's refresh.
   */
  onWindowsChanged: () => void = () => undefined;
  /**
   * Whether the vault is locked, whether idle auto-lock is overdue and what it is set to (#197, E3.3). FIELDS the
   * wiring assigns (`connectAgentToSettings`), like `onWindowsChanged`, and they FAIL CLOSED: a manager nobody wired
   * offers no longer window and honours none — these are authorisation inputs, so the safe default is the refusing one.
   */
  lockedNow: () => boolean = () => true;
  autoLockOverdue: () => boolean = () => true;
  autoLockMinutes: () => number = () => 0;
  /**
   * Look for what other windows wrote to the trees (#439): `connectAgentToStorage` sets it to the storage's catch-up, whose
   * event lets go of a key another window deleted or trashed. Asked before every key listing and every vault check of a
   * signature — synchronous, a few memento reads when nothing moved. Unwired, nothing is looked for: the vault check still refuses.
   */
  lookElsewhere: () => void = () => undefined;
  /**
   * Was the vault locked in another VS Code window (#270)? `wireSshAgent` sets it to the profile's lock signal, and the holder
   * of the windows asks it before EVERY read of the book. Unwired it answers "no": a manager built bare hears no other window.
   */
  lockedElsewhere: () => LockLook = () => 'no';
  /** Set while a look runs: what its event causes never starts a second one. */
  private looking = false;

  constructor(
    private readonly storage: StorageManager,
    private readonly storageDir: string,
    /** What the manager does to the terminal environment: set and remove `SSH_AUTH_SOCK`, and say why. */
    private readonly envCollection: Pick<vscode.GlobalEnvironmentVariableCollection, 'replace' | 'delete' | 'description'>,
    /** Called when a human answers a dialog — the one moment presence is provable. */
    private readonly onUserPresent: () => void,
    /**
     * Called on both edges of the agent's life with its address, or `undefined` once it stops.
     *
     * <p>The window announces itself in a file a terminal — including one inside WSL, which
     * cannot open a Windows pipe and needs a relay pointed at it — reads to find this agent
     * without being told a pid. An address published once at startup would be a lie for most of
     * the session, because the agent runs only while a key is loaded.</p>
     */
    private readonly onAddressChanged: (socketPath: string | undefined) => void = () => undefined,
    /** What time it is — an argument so a test about the prompt's time can stop the clock (#131). */
    private readonly clock: () => Date = () => new Date(),
    /** How long the signing prompt waits before it refuses — the broker's bound; tests shorten it. */
    private readonly consentTimeoutMs: number = CONSENT_TIMEOUT_MS,
    /**
     * Monotonic milliseconds — the window book's second clock, so a wall clock set back after a grant cannot
     * stretch it. Optional with NO default: a defaulted parameter is a branch for the complexity rule, and the
     * constructor is at the limit. A test hands one in; production reads `performance.now()`.
     */
    monotonic?: () => number,
  ) {
    this.monotonic = monotonicSource(monotonic);
    this.turns = new ConsentTurns(this.consentTimeoutMs, this.monotonic);
    this.pauses = new PromptPauses(this.monotonic, this.voice, this.onUserPresent, () => this.windowsChanged());
    const elsewhere = { look: (): LockLook => this.lockedElsewhere(), ended: (look: LockLook, keys: number): void => this.voice.endedElsewhere(look, keys, this.keys.size > 0) };
    this.windows = new SigningWindows(this.clock, this.monotonic, () => this.windowsChanged(), elsewhere);
    this.reconciler = new KeyReconciler(this, this.storage, (line) => this.voice.log(line), (text) => this.voice.tell(text));
  }

  /** The wiring's warnings about the lock signal (#270), through the agent's one voice: a line in the log and, with a `text`, a message — an error when `as` says so. */
  warn(line: string, text?: string, as?: 'warning' | 'error'): void {
    this.voice.warn(line, text, as);
  }

  /** The book changed: the row repaints — unless the manager is gone (`onWindowsChanged` is the wiring's field). */
  private windowsChanged(): void {
    if (!this.disposed) {
      this.onWindowsChanged();
    }
  }

  /**
   * Whether a login window may be honoured now: unlocked and auto-lock not overdue. The idle timer ticks only every
   * 60 s, so a laptop waking with auto-lock overdue would otherwise sign silently for up to a minute (review M1).
   * Read at EVERY check — arrival, after a wait, the row — never cached.
   */
  private loginLive(): boolean {
    return !this.lockedNow() && !this.autoLockOverdue();
  }

  /** Which windows count: the ONE rule the gate and the row both ask. `login` counts only while auto-lock is on. */
  private scopes(login: boolean): readonly WindowScope[] {
    return scopesFor(login, this.autoLockMinutes());
  }

  /**
   * Idle auto-lock was turned off: every `login` window ends (the 10-minute ones and every fence stay) — a long window
   * needs a lock to end it. Says so once when a live one was ended. Never revokes, never unloads; answers how many keys.
   */
  endLoginWindows(reason: string): number {
    const ended = this.windows.loginHolders(this.keys.values());
    this.windows.set(endLoginWindows(this.windows.current));
    if (this.keys.size > 0) {
      this.voice.log(`every login window ended: ${reason}`);
    }
    if (ended > 0) {
      this.voice.tell(loginWindowsEndedNotice(ended));
    }
    return ended;
  }

  get socketPath(): string | undefined {
    return this.server?.socketPath;
  }

  /** The keys currently served, for a picker and the SSH Agents section (#468), each with the last forwarded request it got. */
  loadedKeys(): ServedKey[] {
    return [...this.keys.values()].map((key) => this.forwarded.served(key));
  }

  isLoaded(entityId: string): boolean {
    return this.keys.has(entityId);
  }

  /**
   * Read a key out of the vault and serve it. Returns what to tell the user — the fingerprint on success, the reason
   * on failure, because "could not load the key" is not actionable and every reason `parseSshPrivateKey` gives is.
   *
   * <p>`open` is how the stored key is opened (entry-PIN plan, D6/D7): the startup sweep takes the default,
   * `automaticOpenerFor`, which refuses a protected key with the PIN sentence and never prompts; the *Add Key to Agent*
   * click passes a click opener, which asks that entry's PIN. A click's stop comes back with `reason: ''` — it has been
   * said already, or the person declined. Until 1.12 both parsed the envelope and said the key "could not be read".</p>
   */
  async load(
    accountId: string,
    details: EntityMetadata,
    open: SecretOpener = automaticOpenerFor(this.storage, accountId),
  ): Promise<Served> {
    const stamp = this.stamps.of(accountId, details.id); // before the read: a write of THIS slot, or an unload, while it runs makes what was read stale (#257)
    const stored = await this.storage.getPrivateKey(accountId, details.id);
    const opened = keyFromOpened(await open(details, stored, undefined), details, stored);
    // No await from here to `serve`: the entry is still there, outside the Trash, its slot was not written or unloaded meanwhile, and the window is open.
    const parsed = servable(this.storage, accountId, details, opened, this.stamps.of(accountId, details.id) !== stamp, this.disposed);
    if (!parsed.ok) {
      return parsed;
    }
    const generation = this.serve(accountId, details, parsed.key);
    await this.ensureStarted();
    if (this.generationOf(details.id) !== generation) {
      return removedWhileStarting(details.name); // unloaded (or replaced) while the socket opened: this load did not serve it (#257)
    }
    this.voice.log(`loaded "${details.name}" (${parsed.key.fingerprint})`);
    return { ok: true, fingerprint: parsed.key.fingerprint };
  }

  private serve(accountId: string, details: EntityMetadata, key: ParsedSshKey): number {
    // A key loaded again under the same id replaces the old object, which must stop signing at once.
    this.keys.get(details.id)?.revoke();
    // And it is a new generation: it inherits no window, however it got here (first load, re-load, restart).
    this.windows.set(forgetKey(this.windows.current, details.id));
    this.stamps.served(accountId, details.id);
    this.keys.set(details.id, {
      generation: ++this.generations,
      accountId,
      pinProtected: details.pinProtected === true,
      entityId: details.id,
      name: details.name,
      fingerprint: key.fingerprint,
      publicLine: key.publicLine,
      identity: { publicBlob: key.publicBlob, comment: details.name },
      ...signingFor(key, details.name, (line) => this.voice.log(line)),
    });
    return this.generations;
  }

  /**
   * Stop serving one key. Its material goes with it — and so does any read of it that is under way: the re-read of a
   * replaced key, or a `load` still waiting for the keychain, must not serve it after this (#257).
   */
  unload(entityId: string): boolean {
    this.stamps.removed(entityId);
    this.reconciler.forget(entityId);
    this.pauses.forget(entityId); // the key left the agent: Remove + Add starts its prompt budget afresh (#260)
    const retired = this.retire(entityId);
    this.stopWhenEmpty();
    return retired !== undefined;
  }

  /**
   * End one key's right to sign NOW and say what it was — the first step of every unload, and of a re-read (#257):
   * the key object is revoked and gone from the served list before anything is awaited, so a request that arrives
   * while the stored key is being read again is answered by no key at all. The agent keeps running (`stopWhenEmpty`
   * is the caller's, once it knows the key is not coming back). Whether a window was open is returned so the person
   * can be told it ended; no window is ever handed on to the key that replaces this one.
   */
  retire(entityId: string): { name: string; fingerprint: string; windowed: boolean } | undefined {
    const key = this.keys.get(entityId);
    if (key === undefined) {
      return undefined;
    }
    const windowed = Object.keys(this.windowsFor(key.accountId, entityId)).length > 0;
    key.revoke();
    this.keys.delete(entityId);
    this.stamps.retired(entityId);
    this.windows.set(forgetKey(this.windows.current, entityId));
    this.voice.log(`unloaded "${key.name}"`);
    return { name: key.name, fingerprint: key.fingerprint, windowed };
  }

  /** Stop the agent when no key is left to serve — `SSH_AUTH_SOCK` must not point at a dead socket. */
  stopWhenEmpty(): void {
    if (this.keys.size === 0 && this.server !== undefined) {
      this.stop();
    }
  }

  /** The keys served for one account (every account when none is named), by entity id — what a reconciliation walks. */
  loadedOf(accountId: string | undefined): ReturnType<AgentSide['loadedOf']> {
    return [...this.keys.values()].filter((key) => accountId === undefined || key.accountId === accountId).map(({ entityId, accountId: owner, name, generation, pinProtected }) => ({ entityId, accountId: owner, name, generation, pinProtected }));
  }

  /** Whether a key is served from this keychain slot — by name, with no walk of the keys. */
  servesSlot(secretKey: string): boolean {
    return this.stamps.serves(secretKey);
  }

  /** The storage's word that something changed: a `load` that read the slot meanwhile compares what it counts (#257). */
  noteChange(change: ProfileChange): void {
    this.stamps.note(change);
  }

  /**
   * Any lock of the vault: every window ends, and an answer given across the lock opens none (`fenced-lock`).
   * One method per meaning (E1.2's judgement): this never calls `revoke` and never touches `keys` — the keys stay
   * loaded and the next signature asks again; only `serve`, `unload` and `dispose` end a key's right to sign.
   */
  endAllWindows(reason: string): void {
    this.windows.set(endAllWindows(this.windows.current));
    // Every lock reaches here, so a person who never loaded a key must not get a log channel of their own on
    // their first lock: the epoch always moves, the line is for the agent that has keys to answer for.
    if (this.keys.size > 0) {
      this.voice.log(`every signing window ended: ${reason}`);
    }
  }

  /**
   * *Ask for Every Use Again* on the key's row: this key's windows end, and an answer being given right now
   * opens none (`fenced-key`). Answers whether a window was really open — the fence moves either way (I3) and
   * is not a window: `had` reads what the gate would honour, never the book's raw entries. Like `endAllWindows`
   * this never revokes and never unloads: the key stays loaded and the next signature asks.
   */
  endWindows(entityId: string): boolean {
    const had = Object.keys(this.liveWindows(entityId, this.windows.moment())).length > 0;
    this.windows.set(endWindows(this.windows.current, entityId));
    this.voice.log(`Ask for Every Use Again: ${had ? 'ended the window of' : 'no open window on'} "${this.nameOf(entityId)}"`);
    return had;
  }

  /**
   * The windows the gate would honour for the key on this tree row — what the row shows. Scoped by account: the
   * tree asks per (account, node) and the manager keys by the bare entity id, so a key loaded under another
   * account answers `{}`. Never the book's raw `open` map, which holds windows a clock has already ended.
   *
   * <p>Each window's `until` is where it ends on BOTH clocks — the earlier of its wall deadline and where the
   * monotonic clock puts it (`withEndOnBothClocks`) — so a row never promises more than the gate will honour
   * after a wall clock set back (E2.2 review L1).</p>
   */
  windowsFor(accountId: string, entityId: string): ScopeWindows {
    if (this.keys.get(entityId)?.accountId !== accountId) {
      return {};
    }
    const at = this.windows.moment();
    return withEndOnBothClocks(this.liveWindows(entityId, at), at.wall, at.mono);
  }

  /**
   * The windows of this key that cover a request at `at`, on BOTH clocks (the gate's own rule). What the row and
   * `endWindows`' `had` ask is the WIDEST set the gate would honour for any request now: `scopesFor(loginLive(), …)`.
   * Never `scopesFor(false, …)` or `ALL_ONLY` here — both are `['all']`, and the row would never show a login window.
   */
  private liveWindows(entityId: string, at: Moment): ScopeWindows {
    const generation = this.generationOf(entityId);
    return generation === undefined ? {} : this.windows.live({ entityId, generation }, this.scopes(this.loginLive()), at);
  }

  /** The loaded keys whose prompts are paused now (#260) — what *Resume SSH Agent Prompts* offers. */
  pausedKeys(): PausedKey[] {
    return this.pauses.pausedIds().filter((id) => this.keys.has(id)).map((entityId) => ({ entityId, name: this.nameOf(entityId) }));
  }

  /** Whether this key's prompts are paused now — the row's *prompts paused*; the account rule of `windowsFor`. */
  promptsPaused(accountId: string, entityId: string): boolean {
    return this.keys.get(entityId)?.accountId === accountId && this.pauses.isPaused(entityId);
  }

  /** *Resume SSH Agent Prompts*: ends the key's CURRENT pause (presence, a log line, the row repaints); `false`: none. */
  resumePrompts(entityId: string): boolean {
    return this.keys.has(entityId) && this.pauses.resumeCurrent({ entityId, name: this.nameOf(entityId) });
  }

  private nameOf(entityId: string): string {
    return this.keys.get(entityId)?.name ?? entityId;
  }

  /** Re-load every key an account marks `sshAgent` — at startup (no call follows a sync); a failure is said once, in the log (`loadMarkedKeys`). */
  loadMarked(): Promise<number> {
    return loadMarkedKeys(markedButUnloaded(this.storage, (id) => this.keys.has(id)), (accountId, details) => this.load(accountId, details), (line) => this.voice.log(line));
  }

  private async ensureStarted(): Promise<void> {
    if (this.server?.listening === true) {
      return;
    }
    const socketPath = agentSocketPath(this.storageDir, process.platform, process.pid);
    if (process.platform !== 'win32') {
      // The socket lives in the per-window key directory, which activate/deactivate purges —
      // so a crashed window leaves no live socket, only a dead file its own purge removes.
      fs.mkdirSync(path.dirname(socketPath), { recursive: true, mode: 0o700 });
      fs.rmSync(socketPath, { force: true });
    }
    const server = new SshAgentServer({
      socketPath,
      keys: () => this.servedNow(),
      // The flags travel with the request: they decide which digest an RSA key signs with (`signsWithSha1`); so does the origin (#271).
      confirm: (key, purpose, data, signal, flags, origin) => this.confirm(key, purpose, data, signal, flags, origin),
      // The last check (#270): a request a window covered is refused when a lock, here or elsewhere, was published before this check.
      stillAllowed: (_key, approval) => this.windows.uncrossed(approval),
      log: (message) => this.voice.log(message),
    });
    await server.listen();
    this.publish(server, socketPath);
  }

  /** The socket is open: publish it — unless every key went while it opened (Remove, or the window closed): then it closes (#257). */
  private publish(server: SshAgentServer, socketPath: string): void {
    if (this.keys.size === 0) {
      server.dispose();
      return;
    }
    this.server = server;
    // Every terminal opened afterwards finds the agent with no configuration at all.
    this.envCollection.replace('SSH_AUTH_SOCK', socketPath);
    this.envCollection.description = 'CredsForDevs: secrets exposed as terminal variables';
    this.onAddressChanged(socketPath);
    this.voice.log(`agent listening on ${socketPath}`);
  }

  private stop(): void {
    this.server?.dispose();
    this.server = undefined;
    this.envCollection.delete('SSH_AUTH_SOCK');
    this.onAddressChanged(undefined);
    this.voice.log('agent stopped — no keys are loaded');
  }

  private generationOf(entityId: string): number | undefined {
    return this.keys.get(entityId)?.generation;
  }

  /** The keys a listing (`REQUEST_IDENTITIES`) or a sign request's lookup sees: after a look at other windows' writes, so a key another window trashed is not shown (#439). */
  private servedNow(): AgentKey[] {
    this.lookOnce();
    return [...this.keys.values()];
  }

  /** One look at a time (`looking`); a look that throws is logged, and the vault check that follows still decides. */
  private lookOnce(): void {
    if (this.looking) {
      return;
    }
    this.looking = true;
    try {
      this.lookElsewhere();
    } catch (error) {
      this.voice.log(`could not look for other windows' writes: ${String(error)}`);
    } finally {
      this.looking = false;
    }
  }

  /** The key's entry must be in the vault and out of the Trash when a signature is asked AND when it is about to be made (#257) — no event tells a Trash move another window made, so it first looks (#439). Whether the key is still served. */
  private checkAgainstVault(entityId: string): boolean {
    this.lookOnce();
    const loaded = this.keys.get(entityId);
    if (loaded !== undefined) {
      this.reconciler.verify(loaded.accountId, entityId, loaded.name);
    }
    return this.keys.has(entityId);
  }

  /**
   * The request as it arrived — `undefined` when the key is not loaded. The generation AND the key type come from the
   * manager's own map (the `AgentKey` argument is whatever the caller built; the manager tests pass plain objects),
   * and the claim is made here, once, before any `await`: `longWindowClaim` turns the purpose, `signsWithSha1` and the origin
   * into `login`, `sha1-login`, `forwarded-login` or `not-login`. A type that cannot be read is treated as SHA-1 (fail closed).
   */
  private arrivalOf(key: AgentKey, purpose: SignPurpose, asked: Date, flags: number, origin: SignOrigin): Arrival | undefined {
    const loaded = this.keys.get(key.entityId);
    if (loaded === undefined) {
      return undefined;
    }
    this.forwarded.note(loaded, origin, asked);
    const sha1 = signsWithSha1(keyTypeOf(loaded.identity.publicBlob), flags);
    const arrived = { entityId: key.entityId, generation: loaded.generation };
    return { key, purpose, asked, arrived, origin, claim: longWindowClaim(purpose, sha1, origin), approval: this.windows.arriving() };
  }

  /**
   * The window that covers this request at `now`, if any. The scopes are asked at EVERY check — arrival and after a
   * wait: a login window counts only for a `login` claim, and only while `loginLive()` and auto-lock is on. The holder
   * remembers the approval it covered, so the request is refused when a lock is published before its last check (#270, `uncrossed`).
   */
  private coveringAt(arrival: Arrival, now: number, nowMono: number): { scope: WindowScope; window: OpenWindow } | undefined {
    const scopes = this.scopes(arrival.claim === 'login' && this.loginLive());
    return this.windows.covering(arrival.approval, arrival.arrived, scopes, { wall: now, mono: nowMono });
  }

  /**
   * The gate: is this signature allowed without asking, and if not, ask.
   *
   * <p><b>Arrival is read before the first `await`</b> — the time of the request, the key's generation and
   * the monotonic clock. The server hands the request over synchronously, so these are the facts of the
   * moment it came in; a generation read after the prompt would be the CURRENT one, and a key re-loaded
   * during the prompt would then look like the key that was asked about. It is read from the manager's own
   * map, not from the `AgentKey` handed in. So is the key's TYPE, which with the request's `flags` decides whether the
   * signature would be SHA-1 RSA (`signsWithSha1`) and therefore whether any long window may ever cover it.</p>
   */
  private async confirm(key: AgentKey, purpose: SignPurpose, data: Buffer, signal: AbortSignal, flags: number, origin: SignOrigin): Promise<Approval | undefined> {
    // When the signature was asked for, taken as it enters — the time on the prompt is what says how
    // old the request is (#131), and the prompt refuses after CONSENT_TIMEOUT_MS unanswered.
    const asked = this.clock();
    this.checkAgainstVault(key.entityId);
    const arrival = this.arrivalOf(key, purpose, asked, flags, origin);
    const nowMono = this.monotonic();
    // The grant's ten minutes still start at the CLICK (`settle`), as agentConsent.ts documents — the
    // time on the prompt and the start of the window are two facts on purpose.
    this.voice.noteArrival(key.name, purpose, data, origin);
    if (arrival === undefined) {
      this.voice.log(`"${key.name}": the key is not loaded`);
      return undefined;
    }
    const covered = this.coveringAt(arrival, asked.getTime(), nowMono);
    if (covered !== undefined) {
      this.voice.covered(key.name, purpose, covered);
      return arrival.approval;
    }
    const outcome = await this.turns.take(
      key.entityId,
      signal,
      (turn, leftMs, closing) => this.turnStarted(arrival, turn, leftMs, closing),
      (waited) => this.beforePrompt(arrival, waited),
      () => this.voice.log(queuedLine(key, durationText(this.consentTimeoutMs))),
    );
    const allowed = this.outcomeOf(key, purpose, outcome);
    // The vault again, now: the prompt and any queue wait took time. The yes is this request's own approval (#270).
    return [this.checkAgainstVault(key.entityId), allowed].every(Boolean) ? arrival.approval : undefined;
  }

  /**
   * The turn at the prompt, run when every earlier turn for this key has SETTLED and `beforePrompt` had nothing to
   * say. The ticket is taken NOW, after any wait (a fence that moved while the request waited must not fence an
   * answer given after the prompt is shown — the fence guards the time the prompt is on screen); then the modal.
   *
   * <p><b>After the modal, with no `await` in between:</b> a turn that ended meanwhile (`turn.aborted`) signs
   * nothing; a live one applies its answer here, inside the turn. The slot frees only when this settles, so the
   * next turn's re-check always sees the window this one opened — by construction, not by counting promise hops.
   * No timer or socket `close` can run between the check and the apply. *Allow longer…* is the SAME turn's second
   * step (`longer`): the list, the bound and the slot are the modal's, so this rule holds after the list too.</p>
   */
  private async turnStarted(arrival: Arrival, turn: AbortSignal, leftMs: number, closing: Closing): Promise<boolean> {
    if (!this.pauses.admit(arrival.key)) {
      return false;
    }
    this.pauses.shown(arrival.key.entityId); // a modal is shown now: it counts, whatever its answer (#260)
    const ticket = askTicket(this.windows.current, arrival.arrived);
    const deadline = this.monotonic() + leftMs;
    const { key, purpose, asked, origin } = arrival;
    const choice = await askSigning({ key, purpose, asked, leftMs, origin, offer: this.offerFor(arrival) }, (message) => this.voice.log(message));
    const answer = answerFromModal(choice);
    if (answer === 'pick-longer') {
      return this.longer(arrival, ticket, turn, deadline, closing);
    }
    return turn.aborted ? this.stale(choice !== undefined) : this.settle(arrival, ticket, answer);
  }

  /**
   * May *Allow longer…* be honoured now? Asked three times: for the button, before the list, and at the pick. An
   * auto-lock that is overdue counts like a lock — the gate honours no login window in that gap (`loginLive`), so the
   * offer must not promise one (E3.3 Fable F2).
   */
  private offerFor(arrival: Arrival): LongerOffer {
    return longerOffer(arrival.claim, this.lockedNow(), this.autoLockMinutes(), this.autoLockOverdue());
  }

  /**
   * *Allow longer…* came back. A turn that ended meanwhile opens no list (a late click is told). Otherwise eligibility
   * is asked AGAIN (the button may not have been there, or the vault locked meanwhile): a "no" allows this one
   * signature, opens no list and says why. Only then the list, whose bound is the turn's own — and which, unlike the
   * modal, the abort CLOSES: it is the one step declared closable, so a bound that runs out while it is up orphans
   * nothing (`whileClosable`, #280).
   */
  private async longer(arrival: Arrival, ticket: AskTicket, turn: AbortSignal, deadline: number, closing: Closing): Promise<boolean> {
    if (turn.aborted) {
      return this.stale(true);
    }
    const offer = this.offerFor(arrival);
    if (!offer.offer) {
      return this.allowedOnce(arrival, ticket, offer.why, noListLine(arrival.key, offer.why));
    }
    const now = this.clock();
    const items = longerItems(now.getTime(), -now.getTimezoneOffset(), this.autoLockMinutes());
    const left = deadline - this.monotonic();
    const pick = await closing.whileClosable(() => pickLength(arrival.key, items, left, turn, (message) => this.voice.log(message)));
    return this.afterPick(arrival, ticket, turn, pick);
  }

  /**
   * After the list, in the same synchronous continuation and with NO `await` before the grant (R4, C17), in this
   * order: (1) the turn ended → stale, nothing signed, no presence; (2) what the list ended with — Escape declines
   * (presence), a failed list is nobody; (3) only a length reaches the eligibility re-check, which allows once and
   * says why when the world changed during the list; (4) `settle`, which reads the clock ONCE, at the pick.
   */
  private afterPick(arrival: Arrival, ticket: AskTicket, turn: AbortSignal, pick: ListPick): boolean {
    if (turn.aborted) {
      return this.stale(pick.kind === 'picked');
    }
    const answer = answerFromList(pick);
    const offer = this.offerFor(arrival);
    if (answer.kind === 'window' && !offer.offer) {
      return this.allowedOnce(arrival, ticket, offer.why, pickRefusedLine(arrival.key, answer.ms, offer.why));
    }
    return this.settle(arrival, ticket, answer);
  }

  /** A long window that can no longer be granted: this one signature goes ahead, nothing opens, and the person is told why. */
  private allowedOnce(arrival: Arrival, ticket: AskTicket, why: string, logLine: string): boolean {
    this.voice.log(logLine);
    this.voice.tell(pickRefusedNotice(why));
    return this.settle(arrival, ticket, ONCE);
  }

  /**
   * What the turn's start settles without a prompt, asked BEFORE the time floor is applied: `false` (refused), `true`
   * (a window covers it) or `undefined` (go on). Everything the request learned at arrival can have changed while it
   * waited, so it is checked again, in this order: the key is still the one asked about (E1.2's judgement — a removed
   * key is refused without a prompt); a window an earlier turn opened covers it (no second prompt, and not refused
   * for want of time either — a covered request needs neither).
   */
  private beforePrompt(arrival: Arrival, waited: boolean): boolean | undefined {
    const { key, purpose, arrived } = arrival;
    if (this.generationOf(key.entityId) !== arrived.generation) {
      this.voice.log(`"${key.name}": the key was removed or re-added while the request waited — refused`);
      return false;
    }
    const covered = this.coveredAfterWaiting(arrival, waited);
    if (covered === undefined) {
      return undefined;
    }
    this.voice.covered(key.name, purpose, covered);
    return true;
  }

  /**
   * The window book asked again with fresh readings of both clocks — but only for a request that WAITED, which the
   * queue says (never inferred from the time left: a frozen clock leaves a waiter the whole bound). One that did not
   * wait was checked at arrival, in this same synchronous breath; reading the clocks twice for it would only move the
   * gate's "one reading at the click" accounting.
   */
  private coveredAfterWaiting(arrival: Arrival, waited: boolean): { scope: WindowScope; window: OpenWindow } | undefined {
    return waited ? this.coveringAt(arrival, this.clock().getTime(), this.monotonic()) : undefined;
  }

  /** What became of a request that was not answered: the log line (once per burst) and, for an orphan, a notice. */
  private outcomeOf(key: AgentKey, purpose: SignPurpose, outcome: TurnOutcome<boolean>): boolean {
    if (outcome.kind === 'answered') {
      return outcome.value;
    }
    if (outcome.first) {
      this.refused(key, purpose, outcome.kind);
    }
    return false;
  }

  private refused(key: AgentKey, purpose: SignPurpose, kind: RefusalKind): void {
    this.voice.log(refusalLine(kind, key, purpose, durationText(this.consentTimeoutMs)));
    if (kind === 'orphaned') {
      this.voice.tell(orphanNotice(key.name));
    }
  }

  /**
   * An answer came back after the turn ended: nothing is signed, no presence is counted, no window opens — and a click
   * (`clicked`: a label from the modal, an item from the list) is told, because VS Code cannot close a modal. Escape,
   * a closed window or a failed list is not a click and says nothing.
   */
  private stale(clicked: boolean): false {
    if (clicked) {
      this.voice.tell(staleNotice(durationText(this.consentTimeoutMs)));
    }
    return false;
  }

  /**
   * Apply the answer. What it MEANS is `agentConsent.ts` — pure, and therefore tested; what is left here is
   * the presence signal and the remembered window. Both clocks are read once, side by side, at the click or the
   * pick: the window starts THERE, not when the prompt appeared.
   */
  private settle(arrival: Arrival, ticket: AskTicket, answer: SigningAnswer): boolean {
    const grantedAt = this.clock().getTime();
    const grantedAtMono = this.monotonic();
    const decision = decideSigning(answer, grantedAt);
    if (decision.present) {
      this.onUserPresent();
    }
    if (decision.window === undefined) {
      return decision.allow;
    }
    this.checkAgainstVault(arrival.key.entityId); // trashed by another window while the prompt was open: unloaded NOW, so no window opens (#257)
    return this.openWindow(arrival.key, ticket, decision.window, { grantedAt, grantedAtMono });
  }

  /**
   * Record a timed answer. THE one place the manager decides on a moved generation. (The book checks the
   * generation in three places — crossing, covers, liveAndLater — but only here is the outcome acted on.) It
   * says `stale-key` when the key was unloaded or re-loaded while the prompt was open, and then nothing is
   * allowed and no window opens. (An *Allow once* across the same event is refused by the server, which
   * compares the key OBJECT it asked about with the one now served.) The other two crossings, `fenced-key` (the row
   * button) and `fenced-lock` (any lock), allow this one signature and open no window.
   *
   * <p>All three are written to the agent log (`crossedLine`): each makes the outcome differ from the click the
   * person made, and a record that stayed silent about two of them could not answer "why did that window not
   * open?" afterwards.</p>
   */
  private openWindow(
    key: AgentKey,
    ticket: AskTicket,
    window: NonNullable<SigningDecision['window']>,
    at: { grantedAt: number; grantedAtMono: number },
  ): boolean {
    const { book, outcome } = grantWindow(this.windows.current, ticket, window.scope, this.generationOf(key.entityId), at.grantedAt, at.grantedAtMono, window.until);
    this.windows.set(book, { wall: at.grantedAt, mono: at.grantedAtMono });
    const crossed = window.scope === 'login' ? crossedLine(outcome, ALLOW_LONGER, window.until - at.grantedAt) : crossedLine(outcome, ALLOW_WINDOW);
    if (crossed !== undefined) {
      this.voice.log(`"${key.name}": ${crossed}`);
    }
    const notice = CROSSING_NOTICE.get(outcome);
    if (notice !== undefined) {
      this.voice.tell(notice);
    }
    this.reportKeptLater(key, window, outcome, at.grantedAt);
    return outcome !== 'stale-key';
  }

  /**
   * A shorter pick while a longer login window still stands: `grantWindow` keeps the later window, and the person's
   * pick would otherwise vanish without a word — said in the log and once to the person (E3.3 Fable F2).
   */
  private reportKeptLater(key: AgentKey, window: NonNullable<SigningDecision['window']>, outcome: GrantOutcome, grantedAt: number): void {
    const standing = this.standingLogin(key, window.scope, outcome);
    if (standing !== undefined) {
      this.voice.log(`"${key.name}": ${keptLaterLine(window.until - grantedAt, standing.until)}`);
      this.voice.tell(keptLaterNotice(standing.until));
    }
  }

  /** The login window that outlived this grant — only for a login grant `grantWindow` answered `kept-later`. */
  private standingLogin(key: AgentKey, scope: WindowScope, outcome: GrantOutcome): OpenWindow | undefined {
    return outcome === 'kept-later' && scope === 'login' ? this.windows.current.open.get(key.entityId)?.login : undefined;
  }

  /** Whether this entity's key would be served by the agent rather than written to disk. */
  servesKeyFor(node: TreeNode): boolean {
    return node.details !== undefined && this.servesKeyForEntity(node.details);
  }

  /**
   * The same question asked of the entity alone.
   *
   * <p>The broker's terminal action holds an `EntityMetadata` and no tree node, and it reaches the
   * same connect path as the tree's button — so it needs this answer too, or in a WSL window its
   * route refuses as `agent-has-no-key` while the agent is in fact serving the key. Widened rather
   * than copied: the node variant was already only reading `details`.</p>
   */
  servesKeyForEntity(details: EntityMetadata): boolean {
    return this.keys.has(details.sshKeyEntityId ?? details.id);
  }

  dispose(): void {
    this.disposed = true;
    this.voice.close(); // nothing is written or said from here on: a prompt that outlives the window reaches no channel
    this.reconciler.stop(); // a read still under way decides nothing about a key now (#257)
    this.turns.clear();
    this.pauses.clear();
    this.keys.forEach((key) => key.revoke()); // every served key object stops signing — before the map forgets them
    this.keys.clear();
    this.windows.set(NO_WINDOWS);
    this.windows.dispose();
    this.server?.dispose();
    this.server = undefined;
    removeSocketFile(this.storageDir);
  }
}
