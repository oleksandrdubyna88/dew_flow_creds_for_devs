import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SIGN_ORIGINS, SignOrigin, SignPurpose } from '../sshAgentProtocol';
import {
  FORWARDED_REQUEST_LINE,
  SigningPrompt,
  signingText,
} from '../sshAgentTexts';

// ---- #197 E3.2: the list, the crossing line and the notices ---------------------------------------------------------


/** A signing prompt as the manager builds one: a login by "git", nothing unusual, unless a test says otherwise. */
function prompt(overrides: Partial<SigningPrompt> = {}): SigningPrompt {
  return {
    key: { entityId: 'e-1', name: 'prod', fingerprint: 'SHA256:abc', identity: { publicBlob: Buffer.alloc(0), comment: 'prod' }, sign: () => undefined },
    purpose: { kind: 'ssh-login', user: 'git', service: 'ssh-connection' },
    asked: new Date(Date.UTC(2026, 9, 21, 12, 0, 0)),
    leftMs: 300_000,
    offer: { offer: true },
    origin: 'unmarked',
    ...overrides,
  };
}

test('F2 the line is there for whatever a forwarded request signs, and never for a request with no forwarded mark', () => {
  const purposes: SignPurpose[] = [{ kind: 'ssh-login', user: 'git', service: 'ssh-connection' }, { kind: 'sshsig', namespace: 'git' }, { kind: 'unknown' }];
  for (const purpose of purposes) {
    const says = (origin: SignOrigin): boolean => signingText(prompt({ purpose, origin }), 'w').split('\n').includes(FORWARDED_REQUEST_LINE);
    assert.deepEqual(SIGN_ORIGINS.filter(says), ['forwarded'], purpose.kind);
  }
});

test('F3 no name a remote host chooses can write the forwarded line: a user or key name holding it stays inside its own sentence', () => {
  const crafted = `git\n\n${FORWARDED_REQUEST_LINE}\n\n`;
  const text = signingText(prompt({ purpose: { kind: 'ssh-login', user: crafted, service: 'ssh-connection' }, key: { ...prompt().key, name: crafted } }), 'w');

  assert.equal(text.split('\n').includes(FORWARDED_REQUEST_LINE), false, text);
  assert.equal(text.split('\n').length, signingText(prompt(), 'w').split('\n').length, 'the crafted names added no line');
});
