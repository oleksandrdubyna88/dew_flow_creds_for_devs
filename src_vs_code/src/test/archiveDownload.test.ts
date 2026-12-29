import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { writeArchiveTo } from '../archiveDownload';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

/**
 * The archive download's one property: what appears at the chosen path is the WHOLE archive or
 * nothing.
 *
 * <p>The failure this guards is the quiet one. A truncated archive at the chosen path looks exactly
 * like a good one — same name, plausible size — and the moment anybody finds out is a restore, which
 * is the moment there is nothing to fall back on. Worse, the chosen path is usually where the
 * previous archive already is.</p>
 */

function tempDir(): string {
  return ownedDir(scope, 'download');
}

function streamOf(...chunks: readonly (Uint8Array | Error)[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= chunks.length) {
        controller.close();
        return;
      }
      const next = chunks[index];
      index += 1;
      if (next instanceof Error) {
        controller.error(next);
        return;
      }
      controller.enqueue(next);
    },
  });
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

test('a failed download does NOT destroy the archive already at that path', async () => {
  // The worst version of this failure: the person is saving over last week's archive, the download
  // dies, and now neither copy exists.
  const dir = tempDir();
  const destination = path.join(dir, 'cred-vault-20260907-030405Z.cvbk');
  fs.writeFileSync(destination, 'last week, and it opens');

  await assert.rejects(
    () => writeArchiveTo(streamOf(bytes('abc'), new Error('the connection dropped')), destination),
    /connection dropped/,
  );

  assert.equal(fs.readFileSync(destination, 'utf8'), 'last week, and it opens');
});
