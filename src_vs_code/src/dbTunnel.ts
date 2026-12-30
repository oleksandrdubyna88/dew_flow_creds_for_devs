import type { DbTunnel } from './bridgedDbRoad';
import type { ChildEnd, LiveChild } from './liveChild';

/**
 * The live half of a database tunnel (issue #519): the `ssh -W` that `openTunnelOverSsh` (`sshTunnel.ts`) prepared and started, as the
 * {@link DbTunnel} the road uses, and what its ending says. Pure of `vscode`.
 */

/** `finish` removes the files of the call: once, when `ssh` has ended, whatever ended it. */
export function tunnelOf(live: LiveChild, finish: () => void): DbTunnel {
  const ended = live.ended.then((end) => {
    try {
      finish();
    } catch {
      /* `ended` never rejects, and what could not be removed is in the journal */
    }
    return end;
  });
  return {
    stream: live.stream,
    ended,
    close: async () => {
      await live.stop();
      await ended;
    },
  };
}

export type TunnelFailure = 'forwarding-forbidden' | 'nothing-answers' | 'ssh-failed';

/**
 * Why a tunnel ended, from what its `ssh` said; `undefined` when it did its work or was ended from here. Only a line about the CHANNEL speaks of
 * the database: `ssh: connect to host … Connection refused` is the bridge's own server.
 */
export function tunnelFailure(ended: ChildEnd): TunnelFailure | undefined {
  const channel = /\bopen failed: (.*)/.exec(ended.stderr);
  if (channel !== null) {
    return channel[1].startsWith('administratively prohibited') ? 'forwarding-forbidden' : 'nothing-answers';
  }
  return [0, null].includes(ended.exitCode) ? undefined : 'ssh-failed';
}
