import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { CREDS_CLI,
  assetNameFor,
  entryPathIn,
  digestIn,
} from '../credsInstall';

test('the asset name matches what the workflow packages, extension included', () => {
  // `NAME="creds-$VERSION-$RID"`, then `.zip` on Windows and `.tar.gz` elsewhere.
  assert.equal(assetNameFor(CREDS_CLI, 'linux-x64', '0.1.0'), 'creds-0.1.0-linux-x64.tar.gz');
  assert.equal(assetNameFor(CREDS_CLI, 'win-arm64', '1.2.3'), 'creds-1.2.3-win-arm64.zip');
});

test('the binary sits inside a directory of the same name — that is how it is packaged', () => {
  assert.equal(entryPathIn(CREDS_CLI, 'linux-x64', '0.1.0'), 'creds-0.1.0-linux-x64/creds');
  assert.equal(entryPathIn(CREDS_CLI, 'win-x64', '0.1.0'), 'creds-0.1.0-win-x64/creds.exe');
});


/**
 * The checksum, and the asymmetry a security pass found on 2026-08-27.
 *
 * <p>`install.sh` has verified every download since it was written and refuses a mismatch. The
 * extension's own installer — the same binary, from the same release, for the same person — did
 * not check at all. Two ways in, one of them trusting whatever arrived.</p>
 *
 * <p>The parser is what is testable without a network, and it is the half that decides. An HTML
 * error page a proxy substituted, or a truncated file, must read as "no checksum published"
 * rather than as a checksum that does not match: the first proceeds with a warning, the second
 * refuses the install with a baffling message.</p>
 */
test('a sha256sum line yields its digest and nothing else', () => {
  const digest = 'a'.repeat(64);

  assert.equal(digestIn(`${digest}  creds-0.1.0-linux-x64.tar.gz\n`), digest);
  assert.equal(digestIn(`${digest.toUpperCase()} *creds.zip`), digest, 'case-folded, as hex is');
  assert.equal(digestIn(`  ${digest}\n`), digest);
});
