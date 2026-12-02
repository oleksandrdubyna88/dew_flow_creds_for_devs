import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as http from 'node:http';
import { gzipSync } from 'node:zlib';
import { test } from 'node:test';
import { DEFAULTS, decide, galleryUrl, run } from '../../scripts/gallery-identity.cjs';
import type { Clock, DecideOptions, FetchLike, RunIo } from '../../scripts/gallery-identity.cjs';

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
/** The address F17 measured with `curl`, spelled out: the function that builds it is not asked for its own expectation. */
const EXPECTED_URL_1_24_2 =
  'https://remsoftdev.gallery.vsassets.io/_apis/public/gallery/publisher/remsoftdev/extension/creds-for-devs/1.24.2/assetbyname/Microsoft.VisualStudio.Services.VSIXPackage';

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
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

type Reply = (() => Response) | Error | 'hang';
interface Recorded {
  fetch: FetchLike;
  readonly urls: string[];
}

/** A `fetch` that plays the replies in order and repeats the last one; a reply is made afresh for each ask, as a body is read once. A thrown `Error` is a network error; `'hang'` waits for the signal, as `fetch` does. */
function scripted(replies: readonly Reply[]): Recorded {
  const urls: string[] = [];
  const answer = (reply: Reply, signal: AbortSignal): Promise<Response> => {
    if (reply === 'hang') {
      return new Promise((_, reject) => (signal.aborted ? reject(signal.reason) : signal.addEventListener('abort', () => reject(signal.reason))));
    }
    return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply());
  };
  return {
    urls,
    fetch: (url, init) => {
      urls.push(url);
      return answer(replies[Math.min(urls.length, replies.length) - 1]!, init.signal);
    },
  };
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

function options(over: Partial<DecideOptions> & Pick<DecideOptions, 'fetch' | 'clock'>): DecideOptions {
  return { publisher: PUBLISHER, name: NAME, version: '1.0.0', localSha256: sha256(ONE_ZERO), ...over };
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

test('the gallery serves the same bytes: same, after one request, and both hashes are printed', async () => {
  const gallery = registry({ '1.0.0': ONE_ZERO });
  const lines: string[] = [];
  const clock = fakeClock();

  const got = await decide(options({ fetch: gallery.fetch, clock, log: (line) => lines.push(line) }));

  assert.equal(got.verdict, 'same');
  assert.equal(got.gallerySha256, sha256(ONE_ZERO));
  assert.deepEqual(gallery.urls, [galleryUrl(PUBLISHER, NAME, '1.0.0')], 'one request, for the exact version');
  assert.deepEqual(clock.sleeps, [], 'an answer is not polled for');
  assert.ok(lines.join('\n').includes(sha256(ONE_ZERO)), 'the hash is printed');
});

test('the gallery serves other bytes: different at once, with no second request, and both hashes are printed', async () => {
  const gallery = registry({ '1.0.0': bytesOf('somebody else') });
  const clock = fakeClock();

  const done = cli(GATE_ARGS, gallery, clock);

  assert.equal(await done.exit, 1, 'different is red');
  assert.equal(gallery.urls.length, 1, 'no second request');
  assert.deepEqual(clock.sleeps, []);
  const printed = done.lines.join('\n');
  assert.ok(printed.includes('the gallery serves a different package for 1.0.0'), printed);
  assert.ok(printed.includes(sha256(bytesOf('somebody else'))) && printed.includes(sha256(ONE_ZERO)), 'the gallery hash and this run hash are both printed');
});

test('a 404 first and then the equal bytes is same: a new upload shows after a while, so the gate asks again', async () => {
  const gallery = scripted([() => new Response('', { status: 404 }), () => new Response(ONE_ZERO, { status: 200 })]);
  const clock = fakeClock();

  const got = await decide(options({ fetch: gallery.fetch, clock }));

  assert.equal(got.verdict, 'same');
  assert.equal(gallery.urls.length, 2);
  assert.deepEqual(clock.sleeps, [DEFAULTS.intervalMs], 'one wait of the interval between the two asks');
});

test('404 until the deadline is unknown, never same, and the exit code is not 0 [the version is not served, F17]', async () => {
  const gallery = scripted([() => new Response('', { status: 404 })]);
  const clock = fakeClock();

  const done = cli(GATE_ARGS, gallery, clock);

  assert.equal(await done.exit, 1);
  assert.equal(gallery.urls.length, DEFAULTS.deadlineMs / DEFAULTS.intervalMs + 1, 'asked each interval, from the start to the deadline');
  assert.ok(clock.elapsed() <= DEFAULTS.deadlineMs, 'it never waits past the deadline');
  assert.ok(done.lines.join('\n').includes('the identity is not established'), done.lines.join('\n'));
});

/** Each of these is "not an answer": until the deadline the verdict is unknown, whatever the gallery said last. */
const NOT_ANSWERS: ReadonlyArray<{ name: string; replies: Reply[]; clock?: { timeouts: true }; maxBytes?: number }> = [
  { name: '429', replies: [() => new Response('', { status: 429 })] },
  { name: 'a 5xx', replies: [() => new Response('', { status: 503 })] },
  { name: 'a thrown network error', replies: [new Error('getaddrinfo ENOTFOUND')] },
  { name: 'a request that never answers and meets its own ceiling', replies: ['hang'], clock: { timeouts: true } },
  { name: 'a 200 with an empty body', replies: [() => new Response('', { status: 200 })] },
  { name: 'a 200 that is an HTML error page', replies: [() => new Response('<html><body>Service unavailable</body></html>', { status: 200 })] },
  { name: 'a 200 that is a JSON error', replies: [() => new Response('{"message":"rate limited"}', { status: 200 })] },
  { name: 'a 200 that begins PK but is shorter than the signature', replies: [() => new Response('PK', { status: 200 })] },
  { name: 'a body larger than the limit', replies: [() => new Response(Buffer.alloc(11), { status: 200 })], maxBytes: 10 },
  {
    name: 'a body larger than the limit that says nothing of its size in advance',
    replies: [() => new Response(new ReadableStream({ start: (c) => { c.enqueue(Buffer.alloc(6)); c.enqueue(Buffer.alloc(6)); c.close(); } }), { status: 200 })],
    maxBytes: 10,
  },
];

for (const c of NOT_ANSWERS) {
  test(`${c.name} until the deadline is unknown, never same`, async () => {
    const gallery = scripted(c.replies);
    const clock = fakeClock(c.clock);

    const got = await decide(options({ fetch: gallery.fetch, clock, ...(c.maxBytes === undefined ? {} : { maxBytes: c.maxBytes }) }));

    assert.equal(got.verdict, 'unknown');
    assert.equal(got.gallerySha256, undefined);
    assert.equal(got.attempts.length, DEFAULTS.deadlineMs / DEFAULTS.intervalMs + 1, 'it asked until the deadline');
    assert.ok(got.attempts.every((a) => a.result.length > 0), 'each result is printed with its reason');
  });
}

test('a body at exactly the limit is an answer (the companion of the oversized body), and so is any body that begins with the zip signature', async () => {
  const atLimit = Buffer.concat([ZIP_MAGIC, Buffer.alloc(6)]);
  const gallery = scripted([() => new Response(atLimit, { status: 200 })]);

  const got = await decide(options({ fetch: gallery.fetch, clock: fakeClock(), maxBytes: 10, localSha256: sha256(atLimit) }));

  assert.equal(got.verdict, 'same');
});

test('a newer version in the gallery changes nothing: 1.0.0 is asked for and compared by its own bytes', async () => {
  const gallery = registry({ '1.0.0': ONE_ZERO, '1.1.0': ONE_ONE });

  const old = await decide(options({ fetch: gallery.fetch, clock: fakeClock(), version: '1.0.0', localSha256: sha256(ONE_ZERO) }));
  const wrong = await decide(options({ fetch: gallery.fetch, clock: fakeClock(), version: '1.0.0', localSha256: sha256(ONE_ONE) }));

  assert.equal(old.verdict, 'same', 'an older tag can be recovered while a newer version is published');
  assert.equal(wrong.verdict, 'different', 'the bytes of 1.1.0 are not the package of 1.0.0');
  assert.deepEqual(
    gallery.urls.map((u) => /\/creds-for-devs\/([^/]+)\//.exec(u)?.[1]),
    ['1.0.0', '1.0.0'],
    'only the tagged version is asked for, never the newest',
  );
});

test('the address comes from one function of publisher, name and version', () => {
  assert.equal(galleryUrl('remsoftdev', 'creds-for-devs', '1.24.2'), EXPECTED_URL_1_24_2);
});

test('a version that is not major.minor.patch, and a name of another shape, are refused before any request is made', async () => {
  for (const version of ['1.2', '1.2.3.4', '1.2.3-beta', '01.2.3', 'latest', '', ' 1.2.3', '1.2.3\n', '1.2.3/../x', '1.2.3?x=1']) {
    assert.throws(() => galleryUrl(PUBLISHER, NAME, version), /version/, `version ${JSON.stringify(version)} must be refused`);
  }
  for (const bad of ['', 'a/b', 'a.b', '../x', 'a b', '-x']) {
    assert.throws(() => galleryUrl(bad, NAME, '1.0.0'), /publisher/, `publisher ${JSON.stringify(bad)} must be refused`);
    assert.throws(() => galleryUrl(PUBLISHER, bad, '1.0.0'), /name/, `name ${JSON.stringify(bad)} must be refused`);
  }
  const gallery = registry({});
  const done = cli(['--version', 'latest', '--package', 'creds-for-devs.vsix'], gallery, fakeClock());
  assert.equal(await done.exit, 2, 'a usage error is its own exit code');
  assert.deepEqual(gallery.urls, [], 'no request was made');
  assert.ok(done.lines.join('\n').includes('version'), done.lines.join('\n'));
});

test('an unknown flag, a missing flag and an unreadable package fail with a usage error and name what is legal', async () => {
  const gallery = registry({ '1.0.0': ONE_ZERO });
  const unknown = cli([...GATE_ARGS, '--latest'], gallery, fakeClock());
  const missing = cli(['--version', '1.0.0'], gallery, fakeClock());
  const unreadable = cli(['--version', '1.0.0', '--package', 'absent.vsix'], gallery, fakeClock());

  assert.equal(await unknown.exit, 2);
  assert.ok(unknown.lines.join('\n').includes('--report-only'), 'the message lists the legal flags');
  assert.equal(await missing.exit, 2);
  assert.ok(missing.lines.join('\n').includes('--package'));
  assert.equal(await unreadable.exit, 2);
  assert.deepEqual(gallery.urls, [], 'no request on a usage error');
});

test('--report-only prints each answer and the exit code is 0; the gate asks once, because on a dry run a 404 is not the normal case but waiting for it is waste', async () => {
  const cases: ReadonlyArray<{ name: string; gallery: Recorded; says: string }> = [
    { name: 'same', gallery: registry({ '1.0.0': ONE_ZERO }), says: 'is equal to' },
    { name: 'different', gallery: registry({ '1.0.0': ONE_ONE }), says: 'another package' },
    { name: 'unknown', gallery: registry({}), says: 'the identity is not established' },
  ];
  for (const c of cases) {
    const clock = fakeClock();
    const done = cli([...GATE_ARGS, '--report-only'], c.gallery, clock);

    assert.equal(await done.exit, 0, `${c.name}: report-only asserts nothing`);
    assert.ok(done.lines.join('\n').includes(c.says), `${c.name}: the answer is printed: ${done.lines.join('\n')}`);
    assert.equal(c.gallery.urls.length, 1, `${c.name}: one request`);
    assert.deepEqual(clock.sleeps, [], `${c.name}: no waiting`);
  }
});

test('--report-only says first that this run published nothing, that a published version is expected to differ, and does not send the reader to the reconciliation', async () => {
  const different = cli([...GATE_ARGS, '--report-only'], registry({ '1.0.0': ONE_ONE }), fakeClock());
  const same = cli([...GATE_ARGS, '--report-only'], registry({ '1.0.0': ONE_ZERO }), fakeClock());
  const real = cli(GATE_ARGS, registry({ '1.0.0': ONE_ONE }), fakeClock());

  await different.exit;
  await same.exit;
  await real.exit;
  assert.ok(different.lines[0]!.startsWith('report only: this run published nothing'), different.lines[0]);
  assert.ok(same.lines[0]!.startsWith('report only: this run published nothing'), 'the first line, whatever the answer');
  const printed = different.lines.join('\n');
  assert.ok(printed.includes('rebuilt'), `says that the dry run rebuilt the .vsix: ${printed}`);
  assert.ok(printed.includes('expected'), 'an already-published version is expected to differ');
  assert.doesNotMatch(printed, /PUBLISHING|reconcil|The gallery serves a different package/, 'the dry run has nothing to reconcile');
  assert.doesNotMatch(real.lines.join('\n'), /report only/, 'the companion: a tag run says nothing of the kind');
  assert.ok(real.lines.join('\n').includes('PUBLISHING.md'), 'and a tag run still sends the reader to the reconciliation');
});

test('without --report-only the exit code is 0 for same and 1 for different and for unknown', async () => {
  const same = cli(GATE_ARGS, registry({ '1.0.0': ONE_ZERO }), fakeClock());
  const different = cli(GATE_ARGS, registry({ '1.0.0': ONE_ONE }), fakeClock());
  const unknown = cli(GATE_ARGS, registry({}), fakeClock());

  assert.deepEqual([await same.exit, await different.exit, await unknown.exit], [0, 1, 1]);
});

test('the hash is of the DECODED body: the real fetch undoes gzip and the gate compares what it got', async () => {
  const body = bytesOf('the vsix, compressed on the wire');
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-encoding': 'gzip', 'content-type': 'application/octet-stream' });
    response.end(gzipSync(body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as { port: number };
    const throughLoopback: FetchLike = (url, init) => fetch(`http://127.0.0.1:${port}${new URL(url).pathname}`, init);

    const got = await decide(options({ fetch: throughLoopback, clock: fakeClock(), localSha256: sha256(body) }));

    assert.equal(got.verdict, 'same', 'the digest of the compressed bytes would differ');
    assert.notEqual(sha256(gzipSync(body)), sha256(body));
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
