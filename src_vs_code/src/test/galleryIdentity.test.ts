import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run } from '../../scripts/gallery-identity.cjs';
import type { Clock, FetchLike, RunIo } from '../../scripts/gallery-identity.cjs';

/**
 * T3 of todo/PLAN_marketplace_entra_publish_E1.md (E1.2): the gallery gate, proven with no publish and no network.
 *
 * <p>One version is one set of bytes. `vsce publish --skip-duplicate` takes "the version exists" as success and does not show which package
 * is published, so every path of the release ends at this gate: the SHA-256 of what the PUBLIC gallery serves for the exact tagged version
 * against the SHA-256 of this run's package. The decision is one function of `gallery-identity.cjs` with `fetch` and the clock passed in; the
 * fixtures below are a `fetch` that answers from a map of version to bytes, and a clock whose `sleep` moves `now`.</p>
 *
 * <p>What the suite does NOT prove: that the real gallery answers as F17 measured (V9 does that by hand, read-only), and how long after an
 * upload a new version is served (not measured).</p>
 */

const PUBLISHER = 'remsoftdev';
const NAME = 'creds-for-devs';
const MANIFEST = { publisher: PUBLISHER, name: NAME };

/** The first four bytes of every zip, and so of every `.vsix`: the one thing the gate asks of a body before it hashes it. */
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
/** A package body: the zip signature, then `text`. */
const bytesOf = (text: string): Buffer => Buffer.concat([ZIP_MAGIC, Buffer.from(text, 'utf8')]);
const ONE_ZERO = bytesOf('package of 1.0.0');
const ONE_ONE = bytesOf('package of 1.1.0 (newer)');

/** A clock whose `sleep` moves `now`; `timeouts: true` makes every request's ceiling already passed, as when the gallery never answers. */
function fakeClock(options: { timeouts?: boolean } = {}): Clock & { sleeps: number[]; elapsed(): number } {
  let t = 0;
  const sleeps: number[] = [];
  return {
    sleeps,
    elapsed: () => t,
    now: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
    timeoutSignal: () => (options.timeouts === true ? AbortSignal.abort(new Error('the request ceiling passed')) : new AbortController().signal),
  };
}

interface Recorded {
  fetch: FetchLike;
  readonly urls: string[];
}

/** The gallery as a map of version to bytes: the version is read back from the address the gate asked for. */
function registry(published: Record<string, Uint8Array>): Recorded {
  const urls: string[] = [];
  return {
    urls,
    fetch: async (url) => {
      urls.push(url);
      const version = /\/extension\/[^/]+\/([^/]+)\/assetbyname\//.exec(url)?.[1] ?? '';
      const bytes = published[version];
      return bytes === undefined ? new Response('', { status: 404 }) : new Response(bytes, { status: 200 });
    },
  };
}

/** The command line over the same fixtures; `files` is what `--package` can read. */
function cli(argv: string[], gallery: Recorded, clock: Clock, files: Record<string, Uint8Array> = { 'creds-for-devs.vsix': ONE_ZERO }) {
  const lines: string[] = [];
  const io: RunIo = {
    fetch: gallery.fetch,
    clock,
    manifest: MANIFEST,
    readFile: (file) => {
      const bytes = files[file];
      if (bytes === undefined) {
        throw new Error(`ENOENT: no such file, open '${file}'`);
      }
      return bytes;
    },
    out: (line) => lines.push(line),
  };
  return { lines, exit: run(argv, io) };
}

const GATE_ARGS = ['--version', '1.0.0', '--package', 'creds-for-devs.vsix'];


test('without --report-only the exit code is 0 for same and 1 for different and for unknown', async () => {
  const same = cli(GATE_ARGS, registry({ '1.0.0': ONE_ZERO }), fakeClock());
  const different = cli(GATE_ARGS, registry({ '1.0.0': ONE_ONE }), fakeClock());
  const unknown = cli(GATE_ARGS, registry({}), fakeClock());

  assert.deepEqual([await same.exit, await different.exit, await unknown.exit], [0, 1, 1]);
});
