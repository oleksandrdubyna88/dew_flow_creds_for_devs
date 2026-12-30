import type { AgentUseDeps } from './agentUseActions';
import type { DbTunnel } from './bridgedDbRoad';
import { inEmptyFolder } from './bridgedDbClient';
import { bridgedSshEnv } from './bridgedSshEnv';
import { clampExecTimeout } from './brokerProtocol';
import { CONTAINER_LABEL, type ContainerRuntime, type EnvFile, startArgv, windowGone, windowWord, writeEnvFile } from './containerDb';
import { ANCHOR_IN_CONTAINER } from './containerDbLaunch';
import type { DbQueryLaunch } from './dbCliLauncher';
import { describeError } from './describeError';
import { type LiveChild, startLive } from './liveChild';
import { notStarted } from './requestLife';
import { type SshExecOutcome, runBounded } from './sshExecRunner';
import { type UseActionContext, launchGuards } from './useActions';

/**
 * One database query through a tunnel (issue #519): a container with no network, `socat` in it listening on the container's own loopback with its
 * input and output joined to the tunnel, and the client as a second command of the same container, told `127.0.0.1`. Pure of `vscode`.
 *
 * <p>The password goes in an env file that only the client's `exec` reads, so the container's own description does not hold it. The file is gone
 * when the client has sent its first byte. Whatever ends the query ends all of it: the three children, the tunnel, the container and the file.</p>
 */

export interface TunnelRun {
  readonly runtime: ContainerRuntime;
  readonly tunnel: DbTunnel;
  /** The port the client was told: any port of the container's loopback. */
  readonly port: number;
  readonly launch: DbQueryLaunch;
  /** Written to {@link ANCHOR_IN_CONTAINER} for the client. */
  readonly anchorPem?: string;
  /** The name that must mean 127.0.0.1 for the client. */
  readonly hostName?: string;
  /** The bound on the client, clamped as every run's is. Absent: the default one. */
  readonly timeoutMs?: number;
}

type Deps = Pick<AgentUseDeps, 'storageDir' | 'signal' | 'note'>;

/** The query could not be started: `message` is for the person. */
export class ContainerRunError extends Error {}

/**
 * The client's start, a constant: what it needs comes in variables (`CREDS_DB_*`, unset before the client runs) and the client itself in the
 * arguments. It waits up to 10 s for the listener, a state `0A` on 127.0.0.1 in `/proc/net/tcp`; a probe by connecting would use up the listener's
 * one connection.
 */
export const CLIENT_SCRIPT = [
  'n=0',
  'until grep -q ": 0100007F:$CREDS_DB_PORT 00000000:0000 0A" /proc/net/tcp; do n=$((n+1)); if [ "$n" -gt 200 ]; then echo "the way to the database did not open" >&2; exit 1; fi; sleep 0.05; done',
  `if [ -n "$CREDS_DB_ANCHOR" ]; then printf %s "$CREDS_DB_ANCHOR" | base64 -d > ${ANCHOR_IN_CONTAINER} || exit 1; fi`,
  'if [ -n "$CREDS_DB_HOST" ]; then printf "127.0.0.1 %s\\n" "$CREDS_DB_HOST" > /tmp/hosts || exit 1; export NSS_WRAPPER_HOSTS=/tmp/hosts LD_PRELOAD=libnss_wrapper.so; fi',
  'unset CREDS_DB_PORT CREDS_DB_ANCHOR CREDS_DB_HOST n',
  'exec "$@"',
].join('\n');

/** How long the client may go on when the tunnel or the listener has ended: it has what it was sent, and it sees the end of its connection. */
const AFTER_BREAK_MS = 3_000;
const START_MS = 60_000;
const REMOVE_MS = 30_000;

const toolEnv = (): NodeJS.ProcessEnv => bridgedSshEnv(process.env, process.platform, {});

/** One short run of the container tool, which no abort ends: a start or a removal cut in half leaves a container nobody knows of. */
const toolRun = (tool: string, argv: string[], cwd: string | undefined, timeoutMs: number): Promise<SshExecOutcome> => runBounded(tool, argv, false, { env: toolEnv(), cwd, timeoutMs });

/** A name in the hosts file is one word of these letters, so it can add no second name and no second line. */
const HOST_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function hostWord(hostName: string): string {
  if (!HOST_NAME.test(hostName)) {
    throw new ContainerRunError('the name of the database is not a plain host name');
  }
  return hostName;
}

/** What the script reads beside the client's own variables; an empty one says "none". */
function scriptEnv(input: TunnelRun): Record<string, string> {
  return {
    CREDS_DB_PORT: input.port.toString(16).toUpperCase().padStart(4, '0'),
    CREDS_DB_ANCHOR: Buffer.from(input.anchorPem ?? '', 'utf8').toString('base64'),
    CREDS_DB_HOST: input.hostName === undefined ? '' : hostWord(input.hostName),
  };
}

function envFileOf(deps: Deps, input: TunnelRun): EnvFile {
  const written = writeEnvFile(deps.storageDir, { ...input.launch.env, ...scriptEnv(input) });
  if ('refused' in written) {
    throw new ContainerRunError(written.refused);
  }
  return written;
}

/** Never throws: a file Windows holds for a moment must not keep the processes and the container alive. A file left over goes with the next sweep. */
function removeEnvFile(deps: Deps, envFile: EnvFile): void {
  try {
    envFile.remove();
  } catch (error) {
    deps.note(`the short-lived file with the password of a database query could not be removed: ${describeError(error)}`);
  }
}

function refuseGone(deps: Deps, ctx: UseActionContext): void {
  if (deps.signal.aborted || ctx.signal.aborted) {
    throw notStarted();
  }
}

async function startContainer(input: TunnelRun, name: string, cwd: string): Promise<void> {
  const run = await toolRun(input.runtime.tool, startArgv(input.runtime, name), cwd, START_MS);
  if (run.exitCode !== 0) {
    throw new ContainerRunError(`the database container did not start: ${run.timedOut ? 'no answer in time' : run.stderr.trim()}`);
  }
}

/** `rm -f` answers 0 also for a container that is not there. A failure is a line in the journal: the container ends by itself. */
async function removeContainer(note: (message: string) => void, tool: string, name: string): Promise<boolean> {
  const failure = await toolRun(tool, ['rm', '-f', name], undefined, REMOVE_MS).then(
    (run) => (run.exitCode === 0 ? undefined : run.stderr.trim()),
    describeError,
  );
  if (failure !== undefined) {
    note(`the database container ${name} could not be removed: ${failure}`);
  }
  return failure === undefined;
}

/** `socat` in the container, joined to the tunnel both ways. `pipe` keeps the back-pressure and passes each side's end on. */
function joinedListener(deps: Deps, ctx: UseActionContext, input: TunnelRun, call: { name: string; cwd: string; envFile: EnvFile }): LiveChild {
  const argv = ['exec', '-i', call.name, 'socat', `TCP-LISTEN:${input.port},bind=127.0.0.1,reuseaddr`, 'STDIO'];
  const listener = startLive(input.runtime.tool, argv, { env: toolEnv(), cwd: call.cwd, ...launchGuards(deps.signal, ctx) });
  input.tunnel.stream.on('error', () => undefined);
  listener.stream.pipe(input.tunnel.stream);
  input.tunnel.stream.pipe(listener.stream);
  listener.stream.once('data', () => removeEnvFile(deps, call.envFile));
  return listener;
}

/** Fires a while after the tunnel or the listener has ended, so that no client waits for its own timeout; `cancel` when the client is over. */
function brokenSignal(tunnel: DbTunnel, listener: LiveChild): { signal: AbortSignal; cancel(): void } {
  const broken = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  let isOver = false;
  void Promise.race([tunnel.ended, listener.ended]).then(() => {
    timer = isOver ? undefined : setTimeout(() => broken.abort(), AFTER_BREAK_MS);
  });
  return {
    signal: broken.signal,
    cancel: () => {
      isOver = true;
      clearTimeout(timer);
    },
  };
}

/** The client, in the container beside the listener, under the bounds of every agent's run. */
async function runClient(deps: Deps, ctx: UseActionContext, input: TunnelRun, call: { name: string; cwd: string; envFile: EnvFile }, listener: LiveChild): Promise<SshExecOutcome> {
  const broken = brokenSignal(input.tunnel, listener);
  const guards = launchGuards(deps.signal, ctx);
  const argv = ['exec', '--env-file', call.envFile.path, call.name, '/bin/sh', '-c', CLIENT_SCRIPT, 'sh', input.launch.exe, ...input.launch.args];
  try {
    return await runBounded(input.runtime.tool, argv, false, { env: toolEnv(), cwd: call.cwd, timeoutMs: clampExecTimeout(input.timeoutMs), ...guards, signal: [...guards.signal, broken.signal] });
  } finally {
    broken.cancel();
  }
}

async function inContainer(deps: Deps, ctx: UseActionContext, input: TunnelRun, call: { name: string; cwd: string; envFile: EnvFile }): Promise<SshExecOutcome> {
  let listener: LiveChild | undefined;
  try {
    await startContainer(input, call.name, call.cwd);
    refuseGone(deps, ctx);
    listener = joinedListener(deps, ctx, input, call);
    return await runClient(deps, ctx, input, call, listener);
  } finally {
    removeEnvFile(deps, call.envFile);
    await Promise.all([listener?.stop(), input.tunnel.close(), removeContainer(deps.note, input.runtime.tool, call.name)]);
  }
}

/**
 * Runs the client of `input.launch` against the tunnel. The tunnel is closed when this ends, whatever the run came to. It throws `notStarted` for a
 * window or a request that has gone, and {@link ContainerRunError} for a query that could not be started.
 */
export async function runThroughTunnel(deps: Deps, ctx: UseActionContext, input: TunnelRun): Promise<SshExecOutcome> {
  try {
    refuseGone(deps, ctx);
    const envFile = envFileOf(deps, input);
    try {
      return await inEmptyFolder(deps, 'query', (cwd) => inContainer(deps, ctx, input, { name: `creds-db-${windowWord()}`, cwd, envFile }));
    } finally {
      removeEnvFile(deps, envFile);
    }
  } finally {
    await input.tunnel.close();
  }
}

/** The names of a `ps --format json` list (one object a line) that this extension gave, with the window's process id in each. */
function namedByWindows(list: string): { name: string; pid: number }[] {
  return [...list.matchAll(/"Names":"(creds-db-(\d+)-[0-9a-f]+)"/g)].map((found) => ({ name: found[1], pid: Number(found[2]) }));
}

/**
 * Removes the containers whose window is gone (a crash). It starts the container tool, which on Windows may start the WSL machine: call it when a
 * bridge is used, not at every activation. The containers of this window stay. The count removed; never rejects.
 */
export async function sweepContainers(runtime: ContainerRuntime, note: (message: string) => void): Promise<number> {
  const list = await toolRun(runtime.tool, ['ps', '-a', '--no-trunc', '--filter', `label=${CONTAINER_LABEL}`, '--format', 'json'], undefined, REMOVE_MS).catch(() => undefined);
  const left = namedByWindows(list?.stdout ?? '').filter(({ pid }) => windowGone(pid));
  const removed = await Promise.all(left.map(({ name }) => removeContainer(note, runtime.tool, name)));
  return removed.filter(Boolean).length;
}
