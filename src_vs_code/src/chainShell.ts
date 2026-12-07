import { ShellContext, entryShell, windowKind } from './hostShell';
import type { RunStep } from './dependencyRun';

/**
 * One terminal for the whole chain: the default profile when every step would have run there on
 * its own (no OS recorded, or a default shell of the right system), the native shell otherwise —
 * and the modal then names that shell, so a step written for the default profile is not typed
 * into PowerShell without the person being told. A linked step is composed for the local shell, so in a local window it
 * pins the chain (E2.S3).
 */
export function chainShellOf(ctx: ShellContext, steps: readonly RunStep[]): ChainShell | { readonly refusal: string } {
  const localPinned = steps.some((step) => step.remote === undefined && entryShell(step.name, step.terminalOs, ctx).kind === 'pinned');
  const hasRemote = steps.some((step) => step.remote !== undefined);
  const kind = windowKind(ctx.remoteName);
  return hasRemote && kind === 'wsl' ? wslChain(localPinned) : localChain(localPinned, hasRemote, kind);
}

/** A local window composes an ssh step for the native shell (the same one a pinned local step uses); another computer's window pins nothing for it. */
function localChain(localPinned: boolean, hasRemote: boolean, kind: ReturnType<typeof windowKind>): ChainShell {
  return localPinned || (hasRemote && kind === 'local') ? 'native' : 'default';
}

/** A WSL window composes an ssh step for LINUX and types it into /bin/sh; a step of the Windows shell cannot share that terminal (finding M6). */
function wslChain(localPinned: boolean): ChainShell | { readonly refusal: string } {
  return localPinned
    ? { refusal: 'This chain holds a step that runs in Windows and a step that runs over ssh, and a WSL window cannot type both into one terminal: the ssh line is written for Linux. Nothing ran. Run them from separate entries.' }
    : 'composed';
}

/** The shell a chain's one terminal is opened with: the native one, the WSL window's `/bin/sh` for lines composed for Linux, or the default profile. */
export type ChainShell = 'native' | 'composed' | 'default';
