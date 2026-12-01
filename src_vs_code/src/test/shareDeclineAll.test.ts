import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { DECLINE_ALL, declineAll, declineAllQuestion, declineAllSentence } from '../shareDeclineAll';

/** *Decline All…* in *Shared with me* (the owner, 2026-12-01): one modal, each removal on its own. */

test('DA1 every share removed: all counted as declined, none failed', async () => {
  const removed: string[] = [];
  const result = await declineAll(['a', 'b', 'c'], (share) => {
    removed.push(share);
    return Promise.resolve();
  });
  assert.deepEqual(removed, ['a', 'b', 'c']);
  assert.deepEqual(result, { declined: 3, failed: 0, firstError: undefined });
});

test('DA2 a removal that fails does not stop the rest, and the first failure words are kept', async () => {
  const tried: string[] = [];
  const result = await declineAll(['a', 'b', 'c', 'd'], (share) => {
    tried.push(share);
    if (share === 'b') {
      return Promise.reject(new Error('first boom'));
    }
    if (share === 'd') {
      return Promise.reject(new Error('second boom'));
    }
    return Promise.resolve();
  });
  assert.deepEqual(tried, ['a', 'b', 'c', 'd']);
  assert.deepEqual(result, { declined: 2, failed: 2, firstError: 'first boom' });
});

test('DA3 a thrown non-Error is said in its string form', async () => {
  const result = await declineAll(['a'], () => Promise.reject('plain words'));
  assert.deepEqual(result, { declined: 0, failed: 1, firstError: 'plain words' });
});

test('DA4 an empty list declines nothing', async () => {
  assert.deepEqual(await declineAll([], () => Promise.resolve()), { declined: 0, failed: 0, firstError: undefined });
});

test('DA5 the question names the count, singular and plural, with and without a sender', () => {
  assert.equal(declineAllQuestion(1, undefined), 'Decline all 1 shared item? They are removed without importing.');
  assert.equal(declineAllQuestion(19, undefined), 'Decline all 19 shared items? They are removed without importing.');
  assert.equal(
    declineAllQuestion(1, 'b@corp.com'),
    'Decline all 1 shared item from b@corp.com? They are removed without importing.',
  );
  assert.equal(
    declineAllQuestion(3, 'b@corp.com'),
    'Decline all 3 shared items from b@corp.com? They are removed without importing.',
  );
  assert.equal(DECLINE_ALL, 'Decline All');
});

test('DA6 the sentence after: info when all went, error with counts and the first words when some did not', () => {
  assert.deepEqual(declineAllSentence({ declined: 4, failed: 0, firstError: undefined }), {
    kind: 'info',
    text: 'Declined 4 shared item(s).',
  });
  assert.deepEqual(declineAllSentence({ declined: 2, failed: 1, firstError: 'gone' }), {
    kind: 'error',
    text: 'Declined 2 of 3; 1 could not be removed: gone',
  });
  assert.match(declineAllSentence({ declined: 0, failed: 1, firstError: undefined }).text, /unknown error$/);
});
