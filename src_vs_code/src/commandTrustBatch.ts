import { TrustStore, commandFingerprint } from './commandTrust';

/** One line to vouch for: the entry and the exact line that was shown. */
export interface TrustedLine {
  readonly id: string;
  readonly line: string;
}

/** Where `commandTrust.ts` keeps the list (its `KEY`): the batch reads and writes the same list. */
const KEY = 'credSshManager.trustedCommands';

/**
 * Vouch for every line at once: the list is read once, the lines not already on it are added, and it is written once, and not
 * at all when nothing is new. Approving a folder of a hundred sessions is one write, not a hundred rewrites of the whole list.
 */
export function trustCommands(store: TrustStore, lines: readonly TrustedLine[]): Thenable<void> {
  const trusted = store.get(KEY) ?? [];
  const added = [...new Set(lines.map((entry) => commandFingerprint(entry.id, entry.line)))].filter((print) => !trusted.includes(print));
  return added.length === 0 ? Promise.resolve() : store.update(KEY, [...trusted, ...added]);
}
