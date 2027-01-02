/** The accounts that got a snapshot, and a line for each that did not. */
export interface SnapshotPass {
  readonly written: readonly string[];
  readonly notFor: readonly string[];
}

/** What **Snapshot Vault Now** says. It used to say "taken" whatever had happened (#611). */
export function snapshotSaid({ written, notFor }: SnapshotPass): { readonly done: boolean; readonly text: string } {
  if (written.length === 0) {
    return { done: false, text: `No snapshot was taken. ${notFor.join(' ') || 'No account is signed in.'}` };
  }
  return notFor.length === 0
    ? { done: true, text: 'Vault snapshot taken.' }
    : { done: false, text: `Vault snapshot taken for ${written.join(', ')}. Not for ${notFor.join(' ')}` };
}
