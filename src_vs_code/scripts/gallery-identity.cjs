'use strict';
// The gallery gate of the extension release (todo/PLAN_marketplace_entra_publish_E1.md, E1.2): ONE VERSION IS ONE SET OF BYTES.
//
// `vsce publish --skip-duplicate` takes "this version already exists" as success, and a hand upload is a success nobody measured. Neither shows
// WHICH package the Marketplace serves, and the GitHub release would then carry other bytes than the ones users install. So every path of the
// release (the stored PAT, the Entra identity, the manual upload) ends here, and the release job needs this step green.
//
//   node scripts/gallery-identity.cjs --version 1.24.2 --package creds-for-devs.vsix [--report-only]
//
// It asks the PUBLIC gallery, with no credential, for the package of ONE exact version, and compares the SHA-256 of the decoded body with the
// SHA-256 of this run's file:
//
//   200, equal      -> same        (exit 0)
//   200, different  -> different   (exit 1, at once: nothing will make two sets of bytes one)
//   anything else   -> not an answer: 404 (the version is not served yet), 429, a 5xx, a network error, a request that passed its ceiling, a body
//                      over the limit, and a 200 whose body is not a zip (an empty body, an HTML or JSON error page: it does not begin with `PK\x03\x04`). The gate asks again each interval until the deadline, and then says `unknown` (exit 1): the identity is
//                      not established. A failed download is never a success.
//
// The version is in the address, so a newer version in the gallery changes nothing and an older tag can still be recovered. The gate never reads
// "the newest version" of anything.
//
// `--report-only` is for a dry run (a dispatch on a branch, which publishes nothing). Its output begins "report only: this run published nothing". It
// asks ONCE, because ten minutes of waiting for a version that nobody published is waste, prints the answer, and asserts nothing (exit 0). The
// answer is not the normal case of a 404: the manifest's version is usually ALREADY published, and the dry run REBUILT the .vsix, so `different` is
// expected there, and there is nothing to reconcile. A usage error is still exit 2.
//
// The decision (`decide`) takes `fetch` and the clock as arguments, so its tests need no network and no waiting. What they cannot show is how the
// real gallery answers: that was measured by hand (F17) and is checked again by hand after a change (V9).
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/** The package of a version is this asset of the extension. */
const ASSET_NAME = 'Microsoft.VisualStudio.Services.VSIXPackage';
/** major.minor.patch, no leading zeros, nothing else: the shape of every version of this extension. */
const VERSION_SHAPE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
/** A publisher id or an extension name: it goes into a host name and a path, so nothing else may. */
const NAME_SHAPE = /^[A-Za-z0-9][A-Za-z0-9-]*$/;
const MIB = 1024 * 1024;
/** Every zip, and so every `.vsix`, begins with this signature. A 200 that does not is an error page, not a package. */
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

const DEFAULTS = Object.freeze({
  /** Between two asks: a new upload shows after minutes. */
  intervalMs: 30_000,
  /** The whole wait, counted from the first ask. */
  deadlineMs: 600_000,
  /** One request, body included. */
  requestTimeoutMs: 20_000,
  /** The package is about 1.3 MB; a body over this is not it. */
  maxBytes: 50 * MIB,
});

/** A wrong argument: the caller is told what is legal, and no request was made. */
class UsageError extends Error {}

const sha256Of = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** The one place the address of a version's package is made. Throws a UsageError for a name or a version of the wrong shape. */
function galleryUrl(publisher, name, version) {
  if (!NAME_SHAPE.test(publisher)) throw new UsageError(`the publisher ${JSON.stringify(publisher)} is not an id of letters, digits and dashes`);
  if (!NAME_SHAPE.test(name)) throw new UsageError(`the name ${JSON.stringify(name)} is not an id of letters, digits and dashes`);
  if (!VERSION_SHAPE.test(version)) throw new UsageError(`the version ${JSON.stringify(version)} is not major.minor.patch`);
  return `https://${publisher}.gallery.vsassets.io/_apis/public/gallery/publisher/${publisher}/extension/${name}/${version}/assetbyname/${ASSET_NAME}`;
}

/** Lets go of a body we will not read. Not awaited: a cancel that waits for the other end must never hold the gate (every wait has a ceiling). */
function discard(response) {
  response.body?.cancel().catch(() => {});
}

/** The body of `response`, or `undefined` once it passes `maxBytes`. The count is of the decoded bytes, so a compressed bomb is stopped too. */
async function readBounded(response, maxBytes) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    discard(response);
    return undefined;
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body ?? []) {
    total += chunk.length;
    if (total > maxBytes) return undefined; // leaving the loop cancels the stream
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** One ask: `{ answered: true, sha256 }`, or `{ answered: false, why }`. It never throws: a failure is a value, and never an answer. */
async function ask(fetchLike, url, { clock, requestTimeoutMs, maxBytes }) {
  const signal = clock.timeoutSignal(requestTimeoutMs);
  try {
    const response = await fetchLike(url, { signal, headers: { accept: 'application/octet-stream' } });
    if (response.status !== 200) {
      discard(response);
      return { answered: false, why: `HTTP ${response.status}` };
    }
    const body = await readBounded(response, maxBytes);
    if (body === undefined) return { answered: false, why: `the body is larger than ${maxBytes} bytes` };
    if (!body.subarray(0, ZIP_MAGIC.length).equals(ZIP_MAGIC)) return { answered: false, why: `HTTP 200, but the body (${body.length} bytes) is not a zip package` };
    return { answered: true, sha256: sha256Of(body) };
  } catch (error) {
    const reason = signal.aborted ? `no answer within ${requestTimeoutMs} ms` : String(error?.message ?? error);
    return { answered: false, why: `no answer: ${reason}` };
  }
}

/**
 * The decision: `same`, `different` or `unknown`. Asks for `version` only, at once when there is an answer, and again each `intervalMs` until
 * `deadlineMs` when there is none. `deadlineMs: 0` asks once.
 */
async function decide(options) {
  const { publisher, name, version, localSha256, fetch: fetchLike, clock } = options;
  const log = options.log ?? (() => {});
  const limits = Object.fromEntries(Object.entries(DEFAULTS).map(([key, fallback]) => [key, options[key] ?? fallback]));
  const url = galleryUrl(publisher, name, version);
  const started = clock.now();
  const attempts = [];
  for (;;) {
    const got = await ask(fetchLike, url, { clock, requestTimeoutMs: limits.requestTimeoutMs, maxBytes: limits.maxBytes });
    const elapsedMs = clock.now() - started;
    const result = got.answered ? `HTTP 200, sha256 ${got.sha256}` : got.why;
    attempts.push({ result, elapsedMs });
    log(`ask ${attempts.length} for ${version} after ${Math.round(elapsedMs / 1000)} s: ${result}`);
    const base = { version, url, localSha256, attempts };
    if (got.answered) return { ...base, verdict: got.sha256 === localSha256 ? 'same' : 'different', gallerySha256: got.sha256 };
    if (elapsedMs + limits.intervalMs > limits.deadlineMs) return { ...base, verdict: 'unknown' };
    await clock.sleep(limits.intervalMs);
  }
}

/** The lines that say what the verdict means. */
function describe(decision, reportOnly) {
  const { verdict, version, localSha256, gallerySha256, attempts } = decision;
  if (verdict === 'same') {
    return [`the gallery serves ${version} with sha256 ${gallerySha256}, which is equal to this run's package`];
  }
  if (verdict === 'different' && reportOnly) {
    return [
      `the gallery serves another package for ${version}: expected on a dry run, which rebuilt the .vsix, and nothing here is wrong`,
      `  gallery:  ${gallerySha256}`,
      `  this run: ${localSha256}`,
    ];
  }
  if (verdict === 'different') {
    return [`the gallery serves a different package for ${version}`, `  gallery:  ${gallerySha256}`, `  this run: ${localSha256}`, 'see docs/PUBLISHING.md, "The gallery serves a different package"'];
  }
  const last = attempts[attempts.length - 1]?.result ?? 'no ask was made';
  const seen = reportOnly ? 'asked once' : `asked ${attempts.length} times over ${Math.round((attempts[attempts.length - 1]?.elapsedMs ?? 0) / 1000)} s`;
  return [`the identity is not established: the gallery gave no answer for ${version} (${seen}; the last: ${last})`];
}

const FLAGS = ['--version', '--package', '--report-only'];

/** `argv` as `{ version, packageFile, reportOnly }`; a UsageError names what is legal. */
function parseArgs(argv) {
  const found = { reportOnly: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--report-only') found.reportOnly = true;
    else if (flag === '--version' || flag === '--package') {
      const value = argv[(i += 1)];
      if (value === undefined || value.startsWith('--')) throw new UsageError(`${flag} needs a value`);
      found[flag === '--version' ? 'version' : 'packageFile'] = value;
    } else throw new UsageError(`unknown argument ${JSON.stringify(flag)}; the legal ones are ${FLAGS.join(', ')}`);
  }
  for (const [key, flag] of [['version', '--version'], ['packageFile', '--package']]) {
    if (found[key] === undefined) throw new UsageError(`${flag} is required; the legal arguments are ${FLAGS.join(', ')}`);
  }
  return found;
}

/** The SHA-256 of the file, or a UsageError that says it could not be read: a missing artifact is a broken build, not "unknown". */
function hashOfFile(readFile, file) {
  try {
    return sha256Of(readFile(file));
  } catch (error) {
    throw new UsageError(`cannot read the package ${JSON.stringify(file)}: ${String(error?.message ?? error)}`);
  }
}

/** The command line. Returns the exit code: 0 same (or `--report-only`), 1 different or unknown, 2 a usage error. */
async function run(argv, io) {
  const { fetch: fetchLike, clock, manifest, readFile, out } = io;
  try {
    const { version, packageFile, reportOnly } = parseArgs(argv);
    const url = galleryUrl(manifest.publisher, manifest.name, version); // refuses a bad version before the file is read or a request made
    if (reportOnly) out('report only: this run published nothing; the answer below asserts nothing, and a version that is already published is expected to differ because this run rebuilt the .vsix');
    out(`asking ${url}`);
    const limits = { ...DEFAULTS, ...io.limits, ...(reportOnly ? { deadlineMs: 0 } : {}) };
    const decision = await decide({ ...limits, publisher: manifest.publisher, name: manifest.name, version, localSha256: hashOfFile(readFile, packageFile), fetch: fetchLike, clock, log: out });
    for (const line of describe(decision, reportOnly)) out(line);
    return decision.verdict === 'same' || reportOnly ? 0 : 1;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    out(`usage error: ${error.message}`);
    return 2;
  }
}

const realClock = Object.freeze({
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  timeoutSignal: (ms) => AbortSignal.timeout(ms),
});

async function main() {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  process.exitCode = await run(process.argv.slice(2), {
    fetch: globalThis.fetch,
    clock: realClock,
    manifest,
    readFile: (file) => fs.readFileSync(file),
    out: (line) => process.stdout.write(`${line}\n`),
  });
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`gallery-identity: ${error?.stack ?? error}\n`);
    process.exitCode = 2;
  });
}

module.exports = { DEFAULTS, galleryUrl, decide, run };
