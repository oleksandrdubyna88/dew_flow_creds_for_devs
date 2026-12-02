// Types for `gallery-identity.cjs`: the gate that asks the public gallery for one exact version and compares its package with this run's.

/** What the gate needs from time. A test passes a fake whose `sleep` moves `now` and whose `timeoutSignal` aborts when the test says so. */
export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
  /** A signal that aborts after `ms`: the ceiling of one request, body included. */
  timeoutSignal(ms: number): AbortSignal;
}

/** The part of `fetch` the gate uses. */
export type FetchLike = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<Response>;

export type Verdict = 'same' | 'different' | 'unknown';

export interface Attempt {
  /** One line: the status, or why there was no answer. */
  readonly result: string;
  readonly elapsedMs: number;
}

export interface Decision {
  readonly verdict: Verdict;
  readonly version: string;
  readonly url: string;
  readonly localSha256: string;
  /** Present when the gallery answered 200. */
  readonly gallerySha256?: string;
  readonly attempts: readonly Attempt[];
}

export interface DecideOptions {
  readonly publisher: string;
  readonly name: string;
  readonly version: string;
  /** The SHA-256 (lower-case hex) of this run's package. */
  readonly localSha256: string;
  readonly fetch: FetchLike;
  readonly clock: Clock;
  readonly log?: (line: string) => void;
  readonly intervalMs?: number;
  readonly deadlineMs?: number;
  readonly requestTimeoutMs?: number;
  readonly maxBytes?: number;
}

export interface Defaults {
  readonly intervalMs: number;
  readonly deadlineMs: number;
  readonly requestTimeoutMs: number;
  readonly maxBytes: number;
}

export interface RunIo {
  readonly fetch: FetchLike;
  readonly clock: Clock;
  /** `publisher` and `name` of the extension's manifest. */
  readonly manifest: { readonly publisher: string; readonly name: string };
  readonly readFile: (file: string) => Uint8Array;
  readonly out: (line: string) => void;
  readonly limits?: Partial<Defaults>;
}

export const DEFAULTS: Defaults;
/** The one place the address of a version's package is made. Throws a usage error for a name or a version of the wrong shape, before any request. */
export function galleryUrl(publisher: string, name: string, version: string): string;
export function decide(options: DecideOptions): Promise<Decision>;
/** The command line: returns the exit code (0 same or report-only, 1 different or unknown, 2 a usage error). */
export function run(argv: readonly string[], io: RunIo): Promise<number>;
