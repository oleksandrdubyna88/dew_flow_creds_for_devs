import { type DbClientVerdict, inEmptyFolder } from './bridgedDbClient';
import { BRIDGED_DB_PROFILES, type DbClient, type DbProfileRow } from './bridgedDbProfile';
import { IMAGE_NOT_READY } from './bridgedDbSentences';
import { bridgedSshEnv } from './bridgedSshEnv';
import { type ContainerRuntime, containerVerdict, probeArgv } from './containerDb';
import { type SshExecOptions, type SshExecOutcome, runBounded } from './sshExecRunner';
import type { AgentUseDeps } from './agentUseActions';
import { type UseActionContext, launchGuards } from './useActions';

/**
 * The client check of the container road of a bridged database query: a probe of the image. Pure of `vscode`; the query itself is `dbRoadQuery.ts`.
 */

/** What runs a child: the bounded runner by default; a test stands in. */
export type ContainerRun = (program: string, argv: string[], options: SshExecOptions) => Promise<SshExecOutcome>;

/** The window's container: `runtime` is `undefined` where the tool is not on this machine (the person is told how to prepare it). */
export interface ContainerDeps {
  readonly runtime: ContainerRuntime | undefined;
  readonly run?: ContainerRun;
}

/** What the person is told (the journal) when the tool or the image is not there. */
export const CONTAINER_NOT_READY =
  'A database query through a Remote Bridge runs its client in a Linux container on this computer, and the container is not ready: wslc is not installed, or the image was not built. Run "CredsForDevs: Prepare Database Container" once.';

type Deps = Pick<AgentUseDeps, 'storageDir' | 'signal' | 'acquireExecSlot' | 'note'> & { readonly container: ContainerDeps; readonly profiles?: readonly DbProfileRow[] };

const runner = (deps: Deps): ContainerRun => deps.container.run ?? ((program, argv, options) => runBounded(program, argv, false, options));

/** The env of the tool itself: the bridged allow-list and nothing of the call. The password is in the env file, never here. */
const toolEnv = (): NodeJS.ProcessEnv => bridgedSshEnv(process.env, process.platform, {});

/** What each image printed to the probe, kept once a client of it was good: an image is named by its recipe and run with `--pull never`, so it answers the same. */
const kept = new Map<string, string>();

/** The verdict on the client in the image: a probe with no network, read against the `container` row. A bad verdict is not kept. */
export async function containerCheck(deps: Deps, ctx: UseActionContext, client: DbClient): Promise<DbClientVerdict> {
  const runtime = deps.container.runtime;
  if (runtime === undefined) {
    return { ok: false, sentence: CONTAINER_NOT_READY };
  }
  const answer = kept.get(runtime.image);
  return answer === undefined ? probed(deps, ctx, client, runtime) : verdictOn(deps, client, 0, answer);
}

/** The image was not built (or the tool cannot find it): `--pull never` makes the run end at once. */
const imageMissing = (outcome: Pick<SshExecOutcome, 'exitCode' | 'stderr'>): boolean => outcome.exitCode === 125 || /No such image|not found/i.test(outcome.stderr);

const verdictOn = (deps: Deps, client: DbClient, exit: number | null, stdout: string): DbClientVerdict => containerVerdict(deps.profiles ?? BRIDGED_DB_PROFILES, client, exit, stdout);

async function probed(deps: Deps, ctx: UseActionContext, client: DbClient, runtime: ContainerRuntime): Promise<DbClientVerdict> {
  const outcome = await inEmptyFolder(deps, 'probe', (dir) =>
    runner(deps)(runtime.tool, probeArgv(runtime), { env: toolEnv(), cwd: dir, timeoutMs: 60_000, ...launchGuards(deps.signal, ctx) }),
  );
  const verdict = imageMissing(outcome) ? { ok: false as const, sentence: IMAGE_NOT_READY } : verdictOn(deps, client, outcome.exitCode, outcome.stdout);
  if (verdict.ok) {
    kept.set(runtime.image, outcome.stdout);
  }
  return verdict;
}

/** Forgets the kept verdicts (a test; a rebuilt image is a new tag anyway). */
export function forgetContainerVerdicts(): void {
  kept.clear();
}
