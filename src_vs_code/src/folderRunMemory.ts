import { PICKS_KEY } from './sharedStateKeys';
import { changeIn } from './stateStore';
import * as crypto from 'node:crypto';

/**
 * What the folder run picker remembers (#463): per (account, folder, search), which entries
 * it listed the last time and which of them were ticked. Pure; the store is passed in, as `treeExpansion.ts` does.
 *
 * <p>One `globalState` key on THIS computer: nothing calls `setKeysForSync`, so it does not travel with Settings Sync, and it is
 * never in the vault. It holds ids and one hash per pair: no name, no line, no search text, no secret. The search is kept as the
 * SHA-256 of the search's own split (`searchTerms(query).join(' ')`), so two spellings the search treats alike share a pair, and
 * the typed text itself, which can be a fragment of what the tree seals at rest, is never stored. The value is read as untrusted
 * input: a shape that does not parse is an empty memory, never a throw.</p>
 *
 * <p>Bounded ({@link MAX_PAIRS} pairs, {@link MAX_REMEMBERED_ROWS} rows in all, about 240 KB): every write first drops the pairs
 * of accounts no longer signed in, then this account's pairs whose folder is gone, then the oldest pairs. The pair being written
 * is the newest and is never dropped. Two windows that write at once can lose one pair's update: the cost is ticks to set again,
 * never a run, because a remembered tick is restored only for a line approved on this machine ({@link openState}).</p>
 */

export { PICKS_KEY };

/** The most (account, folder, search) pairs kept: chosen, not measured. */
export const MAX_PAIRS = 200;

/** The most remembered rows across every pair: chosen, not measured. */
export const MAX_REMEMBERED_ROWS = 5000;

/** One pair: the account, the folder and the search's key (`''` for no search). */
export interface PairKey {
  readonly a: string;
  readonly f: string;
  readonly s: string;
}

export interface StoredPair extends PairKey {
  /** Every entry the picker listed for the pair the last time: 1 ticked, 0 not. */
  readonly rows: Readonly<Record<string, 0 | 1>>;
}

/** The stored value. `pairs` is oldest first. */
export interface Picks {
  readonly v: 1;
  readonly pairs: readonly StoredPair[];
}

/** A listed row as the memory judges it: whether it has a checkbox, and whether its exact line is approved here. */
export interface ListedFact {
  readonly id: string;
  readonly canRun: boolean;
  readonly approved: boolean;
}

export interface OpenRow {
  readonly ticked: boolean;
  readonly isNew: boolean;
}

/** What is still there, for the prunings: the accounts signed in, and whether a folder of the written account exists. */
export interface Live {
  readonly accounts: ReadonlySet<string>;
  readonly folderExists: (folderId: string) => boolean;
}

/** `context.globalState` satisfies it, and so does a fake. */
export interface PicksStore {
  get(key: string): unknown;
  update(key: string, value: unknown): Thenable<void>;
}

export const EMPTY_PICKS: Picks = { v: 1, pairs: [] };

/** `''` for no search; else the SHA-256 (base64) of the search's own terms. The caller passes `searchTerms(query)`. */
export function searchKeyOf(terms: readonly string[]): string {
  return terms.length === 0 ? '' : crypto.createHash('sha256').update(terms.join(' ')).digest('base64');
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function isRows(value: unknown): value is Record<string, 0 | 1> {
  return isRecord(value) && Object.values(value).every((tick) => tick === 0 || tick === 1);
}

const KEY_FIELDS: readonly (keyof PairKey)[] = ['a', 'f', 's'];

function isPair(value: unknown): value is StoredPair {
  return isRecord(value) && KEY_FIELDS.every((field) => typeof value[field] === 'string') && isRows(value.rows);
}

function isPicks(raw: unknown): raw is { readonly v: 1; readonly pairs: readonly StoredPair[] } {
  return isRecord(raw) && raw.v === 1 && Array.isArray(raw.pairs) && raw.pairs.every(isPair);
}

/** The stored value checked field by field; anything else is the empty memory. */
export function parsePicks(raw: unknown): Picks {
  return isPicks(raw) ? { v: 1, pairs: raw.pairs.map((pair) => ({ a: pair.a, f: pair.f, s: pair.s, rows: { ...pair.rows } })) } : EMPTY_PICKS;
}

const samePair = (key: PairKey) => (pair: PairKey): boolean => pair.a === key.a && pair.f === key.f && pair.s === key.s;

export function pairOf(picks: Picks, key: PairKey): StoredPair | undefined {
  return picks.pairs.find(samePair(key));
}

/**
 * The page's opening state (D9, D10). No memory: nothing ticked, nothing new. With one: a row the memory holds is kept, ticked
 * when the memory says so AND it can run AND its exact line is approved here; a row it does not hold is new, unticked.
 */
export function openState(pair: StoredPair | undefined, listed: readonly ListedFact[]): readonly OpenRow[] {
  return listed.map((fact) => {
    if (pair === undefined) {
      return { ticked: false, isNew: false };
    }
    const remembered = tickIn(pair.rows, fact.id);
    return { ticked: remembered === 1 && fact.canRun && fact.approved, isNew: remembered === undefined };
  });
}

/**
 * The remembered tick of `id`, read as an OWN property only: ids arrive by sync, and `rows['constructor']` on a plain object
 * would find a function on its prototype (the security review's L6).
 */
function tickIn(rows: Readonly<Record<string, 0 | 1>>, id: string): 0 | 1 | undefined {
  return Object.prototype.hasOwnProperty.call(rows, id) ? rows[id] : undefined;
}

/** `picks` with `key`'s pair set to `rows` and moved to the end (the newest). */
function withPair(picks: Picks, key: PairKey, rows: Readonly<Record<string, 0 | 1>>): Picks {
  return { v: 1, pairs: [...picks.pairs.filter((pair) => !samePair(key)(pair)), { a: key.a, f: key.f, s: key.s, rows }] };
}

/**
 * At Run, the one write of a picker (Cancel writes nothing, so a new row stays green until a Run): the pair's rows become exactly
 * the listed ids. A row ticked on the page is 1. A row the page showed ticked (it can run and its line is approved) and that is
 * not ticked now was unticked by the person: 0. Any other row was shown unticked whatever the memory said, because it cannot run
 * or its line is not approved here, and was not ticked: it keeps its remembered tick (0 for none), which waits for the approval.
 */
export function afterRun(picks: Picks, key: PairKey, shown: readonly ListedFact[], tickedIds: ReadonlySet<string>): Picks {
  const remembered = pairOf(picks, key)?.rows ?? {};
  const tickOf = (fact: ListedFact): 0 | 1 => (tickedIds.has(fact.id) ? 1 : untickedAtRun(fact, remembered));
  return withPair(picks, key, Object.fromEntries(shown.map((fact) => [fact.id, tickOf(fact)])));
}

/** A row not ticked at Run: 0 when the page showed it tickable and approved; else its remembered tick, 0 for none. */
function untickedAtRun(fact: ListedFact, remembered: Readonly<Record<string, 0 | 1>>): 0 | 1 {
  return fact.canRun && fact.approved ? 0 : (tickIn(remembered, fact.id) ?? 0);
}

const rowCount = (pairs: readonly StoredPair[]): number => pairs.reduce((sum, pair) => sum + Object.keys(pair.rows).length, 0);

/** The growth budget's three prunings, in its order. The written pair (`key`) is never dropped. */
export function pruned(picks: Picks, key: PairKey, live: Live): Picks {
  const isKey = samePair(key);
  const signedIn = picks.pairs.filter((pair) => isKey(pair) || live.accounts.has(pair.a));
  const present = signedIn.filter((pair) => isKey(pair) || pair.a !== key.a || live.folderExists(pair.f));
  let kept = present;
  while (kept.length > 1 && (kept.length > MAX_PAIRS || rowCount(kept) > MAX_REMEMBERED_ROWS)) {
    const oldest = kept.findIndex((pair) => !isKey(pair));
    kept = [...kept.slice(0, oldest), ...kept.slice(oldest + 1)];
  }
  return { v: 1, pairs: kept };
}

/** Writes the changed ticks, and nothing when `of` changes none. A failed write rejects, for the caller to say so. */
export async function writePicks(store: PicksStore, of: (picks: Picks) => Picks): Promise<void> {
  const before = parsePicks(store.get(PICKS_KEY));
  if (JSON.stringify(before) !== JSON.stringify(of(before))) {
    await changeIn<unknown>(store, PICKS_KEY, (raw) => of(parsePicks(raw)));
  }
}
