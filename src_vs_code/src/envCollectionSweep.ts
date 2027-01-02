import { BINDABLE_FIELDS, BindableField, isBindableEnvName } from './envBinding';
import { AGENT_SOCKET_ENV } from './sshProgram';
import type { TreeNode } from './types';
import { WINDOW_VARIABLE } from './windowVariable';

/** Every variable name the stored entries bind, with the fields that bind it. */
export type BoundFields = ReadonlyMap<string, readonly BindableField[]>;

/** The bound names of these nodes (the entries' stored `envBindings`; a key this build does not know is ignored). */
export function boundFieldsOf(nodes: readonly TreeNode[]): BoundFields {
  const bound = new Map<string, BindableField[]>();
  for (const [key, name] of nodes.flatMap((node) => Object.entries(node.details?.envBindings ?? {}))) {
    const field = BINDABLE_FIELDS.find((known) => known === key);
    if (field !== undefined) {
      bound.set(name, [...(bound.get(name) ?? []), field]);
    }
  }
  return bound;
}

/**
 * The names an earlier build left in the window's environment collection that this build would no longer write (security re-check of
 * 2026-12-06, finding M9). The collection is persistent: a variable written under a name that is a start-up hook (or merely not the name
 * of a secret) goes on reaching every new terminal until something clears it, and a binding refused now never re-writes it.
 * Pure: the names are an argument, the answer is the ones to clear. A name some stored entry binds is judged by the field that binds it (a
 * `FOO_URL` an earlier build wrote for a password goes; the `DATABASE_URL` of a connection string stays). A name no entry binds keeps the benefit
 * of the doubt of the widest field, so only a name no field could ever take is cleared.
 */
export function namesToSweep(names: Iterable<string>, bound: BoundFields = new Map()): string[] {
  return [...new Set(names)].filter((name) => !kept(name, bound.get(name)));
}

function kept(name: string, fields: readonly BindableField[] | undefined): boolean {
  return fields === undefined ? isBindableEnvName(name, 'dbConnection') : fields.some((field) => isBindableEnvName(name, field));
}

/** What the sweep needs of the collection: to list its names and to drop one. */
export interface SweepableCollection {
  forEach(callback: (variable: string, mutator?: { readonly type: number }) => void): void;
  delete(variable: string): void;
}

/** `vscode.EnvironmentVariableMutatorType.Append`. */
const APPEND = 2;

/** The extension's own append of the folder `creds` is in (#159). A binding only ever replaces, so an earlier build's `PATH` still goes. */
function ownPathEntry(variable: string, mutator: { readonly type: number } | undefined): boolean {
  return variable === 'PATH' && mutator?.type === APPEND;
}

/**
 * What the extension sets itself, anew at every start. What the last run left is dropped like the others, but without
 * a word: an old binding to one of these names cannot be told from it (#629).
 */
const OWN_NAMES: readonly string[] = [WINDOW_VARIABLE, AGENT_SOCKET_ENV];

/** Drop every refused name from the collection, once, at activation; answer the names a person may have bound (the caller says them). */
export function sweepEnvCollection(collection: SweepableCollection, bound?: BoundFields): string[] {
  // A stand-in collection that cannot list its names (a test's) has nothing to sweep.
  if (typeof collection.forEach !== 'function') {
    return [];
  }
  const present: string[] = [];
  collection.forEach((variable, mutator) => {
    if (!ownPathEntry(variable, mutator)) {
      present.push(variable);
    }
  });
  const dropped = namesToSweep(present, bound);
  dropped.forEach((name) => collection.delete(name));
  return dropped.filter((name) => !OWN_NAMES.includes(name));
}

/** The sentence for the names dropped: by name, and what to do. */
export function sweptNotice(dropped: readonly string[]): string {
  const many = dropped.length > 1;
  return `CredsForDevs cleared ${dropped.map((name) => `$${name}`).join(', ')} from the terminal variables an earlier version had set: ${many ? 'they are not names' : 'it is not a name'} for a secret (or ${many ? 'can' : 'could'} start a program in a terminal). Rename the binding in Edit to set it again.`;
}
