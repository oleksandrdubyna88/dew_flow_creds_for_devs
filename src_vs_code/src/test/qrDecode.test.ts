import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeMatrix } from '../qrDecode';
import { QR_CORPUS, matrixOf } from './qrCorpus';

// eslint-disable-next-line complexity -- a loop that damages or draws a picture, then asserts on it
test('damage past the limit is refused, never guessed', () => {
  const fixture = QR_CORPUS.find((entry) => entry.name === 'otpauth github');
  assert.ok(fixture !== undefined);
  // The guarantee is not "it repairs a lot" — it is that it never invents a payload. A wrong
  // seed stored silently is the one outcome this feature must not have, so every damage level
  // must end in the true text or in a refusal, and nothing else.
  for (let damage = 4; damage <= 260; damage += 8) {
    const matrix = matrixOf(fixture);
    let broken = 0;
    for (let row = 9; row < matrix.length && broken < damage; row++) {
      for (let column = 9; column < matrix.length && broken < damage; column++) {
        matrix[row][column] = !matrix[row][column];
        broken++;
      }
    }
    const result = decodeMatrix(matrix);
    if (result.ok) {
      assert.equal(result.text, fixture.text, `invented a payload after ${damage} broken modules`);
    }
  }
});
