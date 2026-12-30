import { isIPv6 } from 'node:net';
import type { DbAddress } from './bridgedDbRoad';
import { CheckedPin, hostKeyWords } from './hostKeyPin';
import { EntityMetadata } from './types';
import { DEFAULT_SSH_PORT, isSafeSshTarget } from './sshCommand';
import { sshOptionArgv } from './sshOptions';
import { BRIDGED_ASKPASS_OPTIONS, bridgedHostWord, bridgedKeyPathProblem, unsafeBridgedUser } from './bridgedSshConfig';

/** The vault-resolved half, identical in meaning to `SshCommandOptions` on the human path. */
export interface SshExecOptions {
  jump?: string;
  /** The pin file of the call, CHECKED (`checkedPin`, G1 §3.10-§3.11): absent for an unpinned call. A raw path is not taken. */
  knownHostsFile?: CheckedPin;
  /** A bridged call: ONE fresh connection that carries the command and nothing else, whatever the entry or a config file says (Amendment 3, C.1-C.2). */
  bridged?: boolean;
  /** Ask ssh for no remote pty: `-T` is the FIRST word of the argv (E3's two roads, parent D16). Absent or `false`: today's argv. */
  noTty?: boolean;
  /**
   * Whether the extension's OWN agent serves this call (E3's two roads, parent D17 (b)). `false` and an entry that forwards the agent: no `-A`,
   * and `-o ForwardAgent=no`. `true` or absent: today's argv.
   */
  ownAgent?: boolean;
  /** A call that carries its command and forwards nothing of the person's: no `-A`, `-o ForwardAgent=no` over a config's yes, no port forward of the entry or of a config, no X11 and no tunnel. */
  noForwarding?: boolean;
  /**
   * A bridged call only (E1.6): the relative name of the per-call `-F` file, `c.conf`. The spawn's `cwd` is the folder that holds it. A bridged
   * call with no file is refused (`undefined`), like an unsafe host.
   */
  configFile?: string;
  /** A bridged call only: the destination's host key is pinned in the file's destination block (strict checking), or not (`accept-new`). */
  pinned?: boolean;
  /**
   * A bridged call only: `-W <host>:<port>` ({@link stdioWord}), the connection's own input and output joined to that address as the server sees
   * it, and NO remote command. Given with a command, off a bridge or in another shape, the call is refused (`undefined`).
   */
  stdioTo?: string;
}

/** The two shapes of a `-W` word: a name or an IPv4 address that cannot begin with `-`, or an IPv6 address in brackets (no zone). */
const STDIO_WORD = /^(?:[A-Za-z0-9._][A-Za-z0-9._-]*|\[([0-9A-Fa-f:.]+)\]):([1-9][0-9]{0,4})$/;

function isStdioWord(word: string): boolean {
  const parts = STDIO_WORD.exec(word);
  return parts !== null && Number(parts[2]) <= 65_535 && (parts[1] === undefined || isIPv6(parts[1]));
}

/** The `-W` word of an address, or `undefined` for one that is not a plain host name or IP address with a port of 1..65535. */
export function stdioWord(to: DbAddress): string | undefined {
  const word = `${to.host.includes(':') ? `[${to.host}]` : to.host}:${to.port}`;
  return isStdioWord(word) ? word : undefined;
}

/**
 * The two options that ask `ssh` to share no connection, whatever `~/.ssh/config` says: to join no master and to become none.
 * Every `ssh` the extension spawns non-interactively carries them, in this order: each run of {@link buildSshExecArgv}, and the tunnel
 * of a Remote Bridge (`sshBridge.ts`). They are spelled here and in no other file (`noConnectionSharing.test.ts`).
 *
 * <p>Why. With `ControlMaster auto` and a `ControlPath` in the person's config, an `ssh` that says nothing about sharing hands
 * its work to a master, which is another process. Measured 2026-11-17 with the tunnel's argv (OpenSSH 10.2p1 on both ends,
 * loopback, one user, a config with `ControlMaster auto`, a `ControlPath` and `ControlPersist`): without the two options the
 * spawned `ssh` exits with 0 after about half a second and a detached master holds the `-R` forward, so the kill of a closed
 * bridge reaches nothing; and with a master already up, the call rides it, and neither its own `-i` key nor its own pinned
 * host key is used. With the two options the spawned `ssh` is the connection: the kill ends the forward, a wrong key answers
 * `Permission denied` and a wrong pin `Host key verification failed`.</p>
 *
 * <p>Each option alone, as section 9 of `scripts/ssh-agent-itest.cjs` saw it against real `sshd -d` runs (OpenSSH 10.2p1,
 * loopback, a config with `ControlMaster auto`, a fixed `ControlPath` and `ControlPersist 60`): with `ControlPath=none` alone
 * every leg passes. With `ControlMaster=no` alone this `ssh` does not BECOME a master, and that is all: with a master up it
 * still joins it, with a wrong key and a wrong pin. So the first option is the protection and the second is belt and braces.
 * Both stay. Section 9 runs in the `itest:ssh-agent` step of the CI runs of the extension workflow, with both.</p>
 *
 * <p>What is NOT covered: the nested `ssh` of a jump host. `-J` starts one per hop and hands it none of the outer's `-o`
 * options, so a hop can still join a master or become one (H1 of the plan). Nor is `git` over SSH (`gitRemote.ts`, H2 of the plan):
 * its `GIT_SSH_COMMAND` names a key and no sharing option. And the person's own terminal (`sshCommand.ts`) keeps sharing, on
 * purpose.</p>
 *
 * <p>The cost: each call logs in by itself. A credential that needs a person (a key file with a passphrase that no agent holds,
 * a typed second factor) no longer works on these calls through a master the person opened.</p>
 */
export const NO_CONNECTION_SHARING: readonly string[] = ['-o', 'ControlPath=none', '-o', 'ControlMaster=no'];

/** The channels a config file can open besides the agent's: its port forwards, X11 and a tunnel. */
const NO_CONFIG_FORWARDS: readonly string[] = ['-o', 'ClearAllForwardings=yes', '-o', 'ForwardX11=no', '-o', 'Tunnel=no'];

/**
 * The options of a bridged call, in this order. `ForwardAgent=no` alone is not enough: a multiplexed session inherits the
 * master's forwarded agent and authenticates nothing itself, so connection sharing is off: the two options of
 * {@link NO_CONNECTION_SHARING}, which every other run carries too. `ClearAllForwardings=yes` drops every port forwarding a
 * config file names; `ForwardX11=no` and `Tunnel=no` the two other channels a config can open. Checked with `ssh -G -F none`
 * on OpenSSH 10.2: controlmaster false, clearallforwardings yes, forwardx11 no, tunnel false, forwardagent no, and no
 * localforward/remoteforward line even with -L and -R on the command line.
 */
export const BRIDGED_SSH_OPTIONS: readonly string[] = [
  '-o', 'ForwardAgent=no',
  ...NO_CONNECTION_SHARING,
  ...NO_CONFIG_FORWARDS,
];

/**
 * Assemble the argv for a non-interactive agent `ssh` exec — an ARRAY, never
 * a shell string. The remote command is passed as ssh's single trailing
 * operand and reaches the remote shell exactly as typed; nothing the agent
 * supplies is ever parsed by a LOCAL shell, because there is no local shell in
 * the path (`spawn('ssh', argv, {shell:false})`).
 *
 * Pure and `vscode`-free so the flag rules are a unit test. Sibling of
 * `sshCommand.ts`'s `buildSshCommand`, which returns a quoted string for a
 * human terminal — the two must not be collapsed: turning the string back into
 * an argv is exactly the re-entry into shell parsing this file exists to avoid.
 */

/** Caller-supplied command guard: non-empty, no NUL, within a sane length. */
export const MAX_REMOTE_COMMAND_CHARS = 8000;

// eslint-disable-next-line complexity
export function validateRemoteCommand(command: unknown): { ok: true } | { ok: false; message: string } {
  if (typeof command !== 'string') {
    return { ok: false, message: 'command must be a string' };
  }
  if (command.length === 0) {
    return { ok: false, message: 'command must not be empty' };
  }
  if (command.length > MAX_REMOTE_COMMAND_CHARS) {
    return { ok: false, message: `command must be at most ${MAX_REMOTE_COMMAND_CHARS} characters` };
  }
  if (command.includes('\0')) {
    return { ok: false, message: 'command must not contain a NUL byte' };
  }
  return { ok: true };
}

/**
 * How the exec authenticates, because it decides one ssh option that must not
 * be guessed. `askpass` means the password rides `SSH_ASKPASS` (the mechanism
 * the human Connect path has used since 0.42.0); `key` means a key file or
 * nothing at all.
 */
export type SshExecAuth = 'askpass' | 'key';

/** `-T` as the first word, only when the caller asks (E3's two roads, parent D16): ssh asks for no remote pty, also when a config says `RequestTTY force`. */
function noTtyPrefix(options: SshExecOptions): string[] {
  return options.noTty === true ? ['-T'] : [];
}

/** Whether this call must not forward the agent: the entry asks for it and the extension's own agent is not up (`ownAgent === false`). */
function agentForwardTakenAway(entity: EntityMetadata, options: SshExecOptions): boolean {
  return entity.agentForward === true && options.ownAgent === false;
}

/**
 * The entry as the shared composer gets it. A bridged call is one fresh connection: its forwards and `-A` are off. A call whose
 * extension agent is not up has `-A` off. `-A` would win over `-o ForwardAgent=no` in either order (S3.14 item 3), so the entry's own flag is
 * taken away, not out-voted.
 */
function composedEntity(entity: EntityMetadata, options: SshExecOptions): EntityMetadata {
  if (options.bridged === true || options.noForwarding === true) {
    return { ...entity, agentForward: false, portForwards: [] };
  }
  return agentForwardTakenAway(entity, options) ? { ...entity, agentForward: false } : entity;
}

/** `-o ForwardAgent=no` for a call that forwards nothing, and for one whose `-A` was taken away, so a config's `ForwardAgent yes` does not forward the person's own agent (parent D17 (b)). A bridged call has it among its six. */
function ownAgentWords(entity: EntityMetadata, options: SshExecOptions): string[] {
  return options.bridged !== true && (options.noForwarding === true || agentForwardTakenAway(entity, options)) ? ['-o', 'ForwardAgent=no'] : [];
}

/** For a call that forwards nothing: what a config file could still open is off too. A bridged call has the same among its six. */
const configForwardWords = (options: SshExecOptions): readonly string[] =>
  options.bridged !== true && options.noForwarding === true ? NO_CONFIG_FORWARDS : [];

/** The words that say how the host's key is trusted. On a bridge the pin is in the file's destination block, so no word names `UserKnownHostsFile`; off a bridge they are `hostKeyWords`'s (G1, §3.9). */
function execHostKeyWords(options: SshExecOptions): string[] {
  if (options.bridged === true) {
    return ['-o', `StrictHostKeyChecking=${options.pinned === true ? 'yes' : 'accept-new'}`];
  }
  return hostKeyWords(options.knownHostsFile);
}

/** What a bridged call adds after the six options: the password words for a password destination, then the one file `ssh` may read. */
function bridgedWords(auth: SshExecAuth, configFile: string): string[] {
  return [...BRIDGED_SSH_OPTIONS, ...(auth === 'askpass' ? BRIDGED_ASKPASS_OPTIONS : []), '-F', configFile];
}

const userTaken = (entity: EntityMetadata): boolean => entity.user === undefined || entity.user.length === 0 || !unsafeBridgedUser(entity.user);
const keyTaken = (keyPath: string | undefined): boolean => keyPath === undefined || keyPath.length === 0 || bridgedKeyPathProblem(keyPath) === undefined;

/** The file is named and no known-hosts file is (the pin is in the file), and the user and the key path pass their rules. */
function valuesTaken(entity: EntityMetadata, keyPath: string | undefined, options: SshExecOptions): boolean {
  return options.configFile !== undefined && options.knownHostsFile === undefined && userTaken(entity) && keyTaken(keyPath);
}

/**
 * The destination word of a bridged call, or `undefined` when the call is refused: no file, a known-hosts file given (the pin is in the file), a user
 * or a host or a key path that a bridge does not take. The writer has refused these already, with the reason; this is the second line, on the
 * one function that builds the argv. The host is the `Host` word: with its brackets off, because `ssh` cannot resolve a bracketed destination (X8).
 */
function bridgedTarget(entity: EntityMetadata, keyPath: string | undefined, options: SshExecOptions): string | undefined {
  const word = bridgedHostWord(entity.host as string, 'destination');
  return word !== undefined && valuesTaken(entity, keyPath, options) ? targetOf(entity.user, word) : undefined;
}

const targetOf = (user: string | undefined, host: string): string => (user ? `${user}@${host}` : host);

/**
 * The end of the argv: the target and the one command, or the `-W` word and the target alone.
 *
 * <p>`--` ends option parsing. Without it a host beginning with a dash is a FLAG to ssh's own getopt, and `-oProxyCommand=…` runs a LOCAL command
 * before any authentication — proven against OpenSSH 10.3, which executed it. `shell: false` does not help: the injection is in ssh's parser, not
 * a shell's.</p>
 */
function lastWords(target: string, remoteCommand: string, options: SshExecOptions): string[] | undefined {
  if (options.stdioTo === undefined) {
    return ['--', target, remoteCommand];
  }
  return isTunnelOf(remoteCommand, options) ? ['-W', options.stdioTo, '--', target] : undefined;
}

const isTunnelOf = (remoteCommand: string, options: SshExecOptions): boolean => options.bridged === true && remoteCommand === '' && isStdioWord(String(options.stdioTo));

/**
 * `[(-o BatchMode=yes | -o NumberOfPasswordPrompts=1), -o
 *   StrictHostKeyChecking=accept-new, -o ConnectTimeout=10, (-i keyPath)?,
 *   (-p port)?, user@host, command]`. Returns `undefined` with no host.
 *
 * <p><b>Why BatchMode is conditional.</b> An unattended exec must never hang on
 * a prompt, and `BatchMode=yes` is the usual way to say so — but BatchMode has
 * historically ALSO meant "never ask for a password", by zeroing
 * `NumberOfPasswordPrompts`, which would silently disable the askpass path this
 * feature exists to use. The evidence is ambiguous: `ssh -G -o BatchMode=yes`
 * on OpenSSH 10.3 still reports `numberofpasswordprompts 3`, and that dump is
 * not the authentication code. Rather than depend on an interaction we cannot
 * test without a live SSH server, the password branch takes the ssh options the
 * human path already proves in production and adds nothing: forced askpass
 * answers the prompt, and stdin is closed, so there is no prompt left to hang
 * on. `NumberOfPasswordPrompts=1` replaces BatchMode's protection where it
 * actually mattered — a wrong stored password fails once instead of asking our
 * script for the same wrong password three times.</p>
 *
 * <p>The key branch keeps `BatchMode=yes`: there, nothing supplies a
 * passphrase, so failing fast is exactly right.</p>
 */
// eslint-disable-next-line complexity
export function buildSshExecArgv(
  entity: EntityMetadata,
  keyPath: string | undefined,
  remoteCommand: string,
  auth: SshExecAuth = 'key',
  options: SshExecOptions = {},
): string[] | undefined {
  if (!isSafeSshTarget(entity)) {
    return undefined;
  }
  const bridged = options.bridged === true;
  const target = bridged ? bridgedTarget(entity, keyPath, options) : targetOf(entity.user, entity.host as string); // isSafeSshTarget above proved the host non-empty
  const last = target === undefined ? undefined : lastWords(target, remoteCommand, options);
  if (last === undefined) {
    return undefined;
  }
  const argv: string[] = [
    ...noTtyPrefix(options),
    ...(auth === 'askpass' ? ['-o', 'NumberOfPasswordPrompts=1'] : ['-o', 'BatchMode=yes']),
  ];
  // A pinned key is enforced here exactly as on the human path (audit B10): with a pin, a
  // changed host key fails the call instead of being accepted silently. An agent's exec is
  // precisely where nobody is watching a warning scroll past. Off a bridge the words are `hostKeyWords`'s (G1, §3.9); a bridged
  // call's pin and both known-hosts files stand in its `-F` file (`bridgedSshConfig.ts`, `GlobalKnownHostsFile none`).
  argv.push(...execHostKeyWords(options), '-o', 'ConnectTimeout=10');
  // The same shared composer the human path uses — see `sshOptions.ts`. A bridged call is one fresh connection: the composer gets the
  // entry with its forwards and `-A` off, and BRIDGED_SSH_OPTIONS tells ssh to share no connection and clear what a config file adds.
  // `-A` would win over `-o ForwardAgent=no` in either order (S3.14 item 3), so the entry's own flag is taken away, not out-voted.
  argv.push(...sshOptionArgv(composedEntity(entity, options), options.jump), ...ownAgentWords(entity, options), ...configForwardWords(options));
  // Every run shares no connection (G2). A bridged call says the same two options among its six (BRIDGED_SSH_OPTIONS, first in its words), in the same place.
  argv.push(...(bridged ? bridgedWords(auth, options.configFile as string) : NO_CONNECTION_SHARING));
  if (keyPath !== undefined && keyPath.length > 0) {
    argv.push('-i', keyPath);
  }
  if (entity.port !== undefined && entity.port !== DEFAULT_SSH_PORT) {
    argv.push('-p', String(entity.port));
  }
  argv.push(...last);
  return argv;
}
