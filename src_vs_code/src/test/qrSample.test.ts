import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeQr } from '../qrSample';
import { QR_CORPUS, RenderOptions, matrixOf, renderQr } from './qrCorpus';

/**
 * The picture half of the reader: thresholding, the finder search, the grid and the sampling.
 *
 * <p>Every case here goes in as pixels, the way a paste arrives. The corpus is forty real
 * payloads — app stores, a device sign-in, one-time-code enrolment and a Google Authenticator
 * export, a café's wi-fi and menu and card, payments, a poster campaign, a calendar invitation,
 * Ukrainian and Japanese text — so a regression in the reader shows up as "the café wi-fi one
 * stopped working", which is a sentence somebody can act on.</p>
 */

function decodeOf(fixture: (typeof QR_CORPUS)[number], options: RenderOptions = {}): string {
  const result = decodeQr(renderQr(matrixOf(fixture), options));
  return result.ok ? result.text : `REFUSED: ${result.reason}`;
}

test('every payload in the corpus decodes from a rendered picture', () => {
  for (const fixture of QR_CORPUS) {
    assert.equal(decodeOf(fixture), fixture.text, `${fixture.name} (v${fixture.version}${fixture.ec})`);
  }
});
