import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstControlCharacter, hasControlCharacter, typedLineRefusal } from '../controlCharacters';
import { validateAgentFields } from '../agentFieldValidation';

/** Finding H1 of the re-check of 2026-12-06: a terminal's line editor acts on a control character instead of typing it. */

test('T13 a word holds no C0 control, DEL, C1 control or Unicode separator; letters and spaces are fine', () => {
  for (const bad of ['a\u0000b', 'a\u0001b', 'a\u0015b', 'a\u001bb', 'a\tb', 'a\nb', 'a\rb', 'a\u007fb', 'a\u0085b', 'a\u009fb', 'a\u2028b', 'a\u2029b']) {
    assert.equal(hasControlCharacter(bad), true, JSON.stringify(bad));
  }
  for (const ok of ['~/.ssh/id_ed25519', 'C:\\Users\\<you>\\key', 'a b', 'é', '\u00a0', '日本']) {
    assert.equal(hasControlCharacter(ok), false, JSON.stringify(ok));
  }
  assert.equal(firstControlCharacter('x\u0015y'), 'U+0015');
});

test('T13 a whole line may hold tab, line feed and carriage return (its own structure) and no editing control', () => {
  for (const ok of ['echo a\tb', 'echo a\nb', 'echo a\r\nb']) {
    assert.equal(typedLineRefusal(ok), undefined, JSON.stringify(ok));
  }
  for (const bad of ['echo a\u0015touch m', 'echo a\u0001b', 'echo \u001b\u007f', 'echo a\u0000', 'echo a\u0085b']) {
    assert.match(String(typedLineRefusal(bad)), /control character \(U\+[0-9A-F]{4}\).*Nothing was typed/s, JSON.stringify(bad));
  }
});

test('T13 an agent that creates an ssh entry with a control character in a one-line field is refused, naming it', () => {
  const verdict = validateAgentFields('ssh', { host: 'example.com', sshKeyPath: 'x\u0015touch m #' });
  assert.equal(verdict.ok, false);
  assert.match(String((verdict as { message: string }).message), /sshKeyPath.*control character \(U\+0015\)/s);
  assert.equal(validateAgentFields('ssh', { host: 'example.com', sshKeyPath: '~/.ssh/id_ed25519' }).ok, true);
});
