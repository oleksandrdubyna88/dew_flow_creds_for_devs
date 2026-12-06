import { isBindableEnvName } from './envBinding';

/**
 * The names an earlier build left in the window's environment collection that this build would no longer write (security re-check of
 * 2026-12-06, finding M9). The collection is persistent: a variable written under a name that is a start-up hook (or merely not the name
 * of a secret) goes on reaching every new terminal until something clears it, and a binding refused now never re-writes it.
 * Pure: the names are an argument, the answer is the ones to clear. The widest field is assumed (a connection string may take a `_URL`
 * name), so a name that no field could ever take is the only one cleared.
 */
export function namesToSweep(names: Iterable<string>): string[] {
  return [...new Set(names)].filter((name) => !isBindableEnvName(name, 'dbConnection'));
}

/** What the sweep needs of the collection: to list its names and to drop one. */
export interface SweepableCollection {
  forEach(callback: (variable: string) => void): void;
  delete(variable: string): void;
}

/** Drop every refused name from the collection, once, at activation; answer the names dropped (the caller says them to the person). */
export function sweepEnvCollection(collection: SweepableCollection): string[] {
  // A stand-in collection that cannot list its names (a test's) has nothing to sweep.
  if (typeof collection.forEach !== 'function') {
    return [];
  }
  const present: string[] = [];
  collection.forEach((variable) => present.push(variable));
  const dropped = namesToSweep(present);
  dropped.forEach((name) => collection.delete(name));
  return dropped;
}

/** The sentence for the names dropped: by name, and what to do. */
export function sweptNotice(dropped: readonly string[]): string {
  const many = dropped.length > 1;
  return `CredsForDevs cleared ${dropped.map((name) => `$${name}`).join(', ')} from the terminal variables an earlier version had set: ${many ? 'they are not names' : 'it is not a name'} for a secret (or ${many ? 'can' : 'could'} start a program in a terminal). Rename the binding in Edit to set it again.`;
}
