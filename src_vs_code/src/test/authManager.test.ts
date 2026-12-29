import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import { StoredAccount } from '../types';

/**
 * Proving there is still a session for THIS account (audit A3).
 *
 * <p>Everything that reaches the vault server goes through this first, so the property that
 * matters is narrow and absolute: a session for a DIFFERENT account of the same provider is
 * not a session for this one. Accepting it would let a person signed in as someone else read
 * an account that is not theirs, and the mistake is easy to make because the silent probe
 * happily returns whoever is signed in.</p>
 *
 * <p>The second case is a defect this module already carries a comment about: the Google
 * provider THROWS from the silent probe when its client id is not configured, and letting
 * that reach the outer catch skipped the "sign in now?" offer entirely — telling the user to
 * sign in, from the command that could have signed them in.</p>
 */

type Auth = typeof import('../authManager');

const ACCOUNT: StoredAccount = { accountId: 'acct-1', email: 'me@corp.com', provider: 'microsoft' };

interface Calls {
  silent: number;
  interactive: number;
  asked: string[];
}

/** One stubbed `getSession` answer: a session, nothing, or the throw a provider can do. */
function session(which: string, result: { id: string } | 'throw' | undefined): Promise<unknown> {
  if (result === 'throw') {
    return Promise.reject(new Error(`${which} provider not configured`));
  }
  return Promise.resolve(
    result === undefined ? undefined : { account: { id: result.id, label: 'me@corp.com' } },
  );
}

function world(options: {
  silent?: { id: string } | 'throw';
  interactive?: { id: string } | 'throw';
  answer?: string;
}): { mod: Auth; calls: Calls } {
  const calls: Calls = { silent: 0, interactive: 0, asked: [] };
  const mod = loadWithVscode<Auth>('../authManager', {
    authentication: {
      getSession: (
        _provider: string,
        _scopes: string[],
        o: { createIfNone?: boolean },
      ): Promise<unknown> => {
        const which = o.createIfNone === true ? 'interactive' : 'silent';
        calls[which] += 1;
        return session(which, which === 'interactive' ? options.interactive : options.silent);
      },
    },
    window: {
      showWarningMessage: (m: string): Promise<string | undefined> => {
        calls.asked.push(m);
        return Promise.resolve(options.answer);
      },
    },
    workspace: { getConfiguration: () => ({ get: <T>(_k: string, d: T): T => d }) },
  });
  return { mod, calls };
}

test('a session for a DIFFERENT account of the same provider is NOT this account', async () => {
  // The whole point. Accepting it would let whoever is signed in read an account that is
  // not theirs, and the silent probe returns that person quite happily.
  const w = world({ silent: { id: 'someone-else' }, answer: undefined });

  assert.equal(await w.mod.verifyAccountSession(ACCOUNT), false);
  assert.equal(w.calls.asked.length, 1, 'it offers a sign-in rather than failing mutely');
});

test('signing in as the WRONG account after the offer is still a refusal', async () => {
  const w = world({
    silent: undefined,
    interactive: { id: 'someone-else' },
    answer: 'Sign in',
  });

  assert.equal(await w.mod.verifyAccountSession(ACCOUNT), false);
});
