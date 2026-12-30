import type { DbAddress, DbTunnel } from './bridgedDbRoad';
import { tunnelOf } from './dbTunnel';
import type { ErrorBody } from './brokerProtocol';
import { describeError } from './describeError';
import { startLive } from './liveChild';
import { stdioWord } from './sshExecCommand';
import type { JumpChain } from './sshOptions';
import { type Ready, type SshUseDeps, bridgedRefusal, fail, readied, refusedBeforeSlot } from './sshUseActions';
import type { EntityMetadata } from './types';
import { type OverSshCall, type UseActionContext, type UseActionResult, launchGuards } from './useActions';

/**
 * The opening of a database tunnel (issue #519). It loads `vscode` through `sshUseActions.ts`, whose road of a bridged `ssh` it takes; what a
 * tunnel is and how it ended is in `dbTunnel.ts`, which does not.
 */

/** What a tunnel needs: the bridge's own SSH entry, its jump chain, and the address as that server sees it. */
export interface TunnelCall {
  readonly ssh: EntityMetadata;
  readonly jump: () => JumpChain;
  readonly to: DbAddress;
}

export type OpenTunnel = (ctx: UseActionContext, call: TunnelCall) => Promise<{ ok: true; tunnel: DbTunnel } | { ok: false; result: UseActionResult }>;

/**
 * One live connection to a database, from the bridge's server: `execOverSsh`'s contained `ssh` with `-W` in place of a command. `ctx` names the SSH
 * entry and its account. Answers when `ssh` RUNS, not when the database answered: that is in `ended` (`tunnelFailure`). It takes no exec slot.
 */
export function openTunnelOverSsh(deps: SshUseDeps): OpenTunnel {
  return async (ctx, call) => {
    const to = stdioWord(call.to);
    const refused = tunnelRefused(deps, ctx, call.ssh, to);
    if (refused !== undefined) {
      return { ok: false, result: refused };
    }
    const asExec: OverSshCall = { ssh: call.ssh, jump: call.jump, remoteCommand: '', stdioTo: to, timeoutMs: 0, ownAgentOnly: true };
    const ready = await readied(deps, ctx, asExec);
    return ready.ok ? startTunnel(deps, ctx, ready) : ready;
  };
}

/** What stops a tunnel before a key is written: no bridge, an address outside the alphabet, or what stops every bridged `ssh`. */
function tunnelRefused(deps: SshUseDeps, ctx: UseActionContext, ssh: EntityMetadata, to: string | undefined): UseActionResult | undefined {
  if (ctx.bridge === undefined) {
    return fail('not_supported', 'A tunnel to a database is opened for a Remote Bridge only.');
  }
  return to === undefined ? bridgedRefusal(deps, ctx)('invalid_request', 'the database address is not a host name or an IP address with a port') : serverRefused(deps, ctx, ssh);
}

/** `ctx` names the database's entry, so what stops the bridge's own SSH entry is said to the person under its name, and the agent reads the general sentence. */
function serverRefused(deps: SshUseDeps, ctx: UseActionContext, ssh: EntityMetadata): UseActionResult | undefined {
  const stopped = refusedBeforeSlot(deps, { ...ctx, entityName: ssh.name }, ssh);
  return stopped && bridgedRefusal(deps, ctx)('denied', `the Remote Bridge's own SSH entry cannot be used: ${(stopped.body as ErrorBody).error.message}`);
}

async function startTunnel(deps: SshUseDeps, ctx: UseActionContext, ready: Ready): ReturnType<OpenTunnel> {
  try {
    const live = startLive(ready.launch.program, ready.launch.argv, { env: ready.launch.env, cwd: ready.launch.cwd, ...launchGuards(deps.signal, ctx) });
    await live.started;
    return { ok: true, tunnel: tunnelOf(live, () => ready.finish()) };
  } catch (error) {
    ready.finish();
    return { ok: false, result: bridgedRefusal(deps, ctx)('internal', `Could not run ssh: ${describeError(error)}`) };
  }
}
