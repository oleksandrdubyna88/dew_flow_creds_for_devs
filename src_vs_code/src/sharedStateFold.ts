import { DEVICE_ID_KEY, DEVICE_SEQ_KEY, FORGOTTEN_KEY, PINNED_RECOVERY_KEY, PINNED_SENDERS_KEY, isGrant } from './sharedStateKeys';

/**
 * What becomes of one value that a window of an older version wrote into `globalState` (#582); an account's tree has `treeFold.ts`.
 * `vscode`-free. `unchanged`: the value here is still the one that was last copied there, so only the older window changed it.
 */
export function foldValue(key: string, here: unknown, old: unknown, unchanged: boolean): unknown {
  return ruleOf(key)(here, old, unchanged);
}

type Rule = (here: unknown, old: unknown, unchanged: boolean) => unknown;
type Entries = Readonly<Record<string, unknown>>;

const entriesOf = (value: unknown): Entries => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Entries) : {});
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Only what stands in BOTH: a "forget" made in the older window holds, and nothing is ever granted by it. */
const inBoth: Rule = (here, old) => (Array.isArray(here) ? here.filter((one) => listOf(old).includes(one)) : here && sameEntries(entriesOf(here), entriesOf(old)));

const sameEntries = (here: Entries, old: Entries): Entries => Object.fromEntries(Object.entries(here).filter(([id, value]) => same(value, old[id])));

const highest: Rule = (here, old) => Math.max(numberOf(here), numberOf(old));
const numberOf = (value: unknown): number => (typeof value === 'number' ? value : 0);

const mine: Rule = (here, old) => here ?? old;
const theirsWhenOnlyTheyChanged: Rule = (here, old, unchanged) => (unchanged ? old : here);

const PINNED = [`${PINNED_SENDERS_KEY}.`, `${PINNED_RECOVERY_KEY}.`, DEVICE_ID_KEY];
const HIGHEST: ReadonlySet<string> = new Set([DEVICE_SEQ_KEY, FORGOTTEN_KEY]);

function ruleOf(key: string): Rule {
  if (isGrant(key)) {
    return inBoth;
  }
  if (HIGHEST.has(key)) {
    return highest;
  }
  return PINNED.some((prefix) => key.startsWith(prefix)) ? mine : theirsWhenOnlyTheyChanged;
}
