/**
 * *Decline All…* in *Shared with me*: every share of a sender, or every share, removed without importing.
 *
 * <p>The owner, 2026-12-01: *Accept All* had a button on the sender row and on the root, and declining nineteen
 * items took nineteen clicks and nineteen modals. One modal names the count; each removal runs on its own, so one
 * that fails does not stop the rest, and the sentence after says how many went and how many did not.</p>
 *
 * <p>Pure and `vscode`-free; the command wires it.</p>
 */

import { describeError } from './describeError';

export interface DeclineAllResult {
  declined: number;
  failed: number;
  /** The first failure's words, for the sentence. */
  firstError: string | undefined;
}

export function declineAllQuestion(count: number, fromEmail: string | undefined): string {
  const what = count === 1 ? '1 shared item' : `${count} shared items`;
  return fromEmail === undefined
    ? `Decline all ${what}? They are removed without importing.`
    : `Decline all ${what} from ${fromEmail}? They are removed without importing.`;
}

export const DECLINE_ALL = 'Decline All';

/** One removal: undefined when it went, its words when it did not. */
async function tryRemove<T>(share: T, remove: (share: T) => Promise<void>): Promise<string | undefined> {
  try {
    await remove(share);
    return undefined;
  } catch (error) {
    return describeError(error);
  }
}

export async function declineAll<T>(
  shares: readonly T[],
  remove: (share: T) => Promise<void>,
): Promise<DeclineAllResult> {
  // One at a time, in order: the server sees one removal after another, as from the single Decline.
  let errors: readonly string[] = [];
  for (const share of shares) {
    const error = await tryRemove(share, remove);
    errors = error === undefined ? errors : [...errors, error];
  }
  return { declined: shares.length - errors.length, failed: errors.length, firstError: errors[0] };
}

export function declineAllSentence(result: DeclineAllResult): { kind: 'info' | 'error'; text: string } {
  if (result.failed === 0) {
    return { kind: 'info', text: `Declined ${result.declined} shared item(s).` };
  }
  return {
    kind: 'error',
    text: `Declined ${result.declined} of ${result.declined + result.failed}; ${result.failed} could not be removed: ${result.firstError ?? 'unknown error'}`,
  };
}
