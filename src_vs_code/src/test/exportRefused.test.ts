import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXPORT_REFUSED } from '../brokerProtocol';
import { credentialExportEnvAction } from '../agentUseActions';
import { call, share, world } from './brokerWorld';

/**
 * E1.1, X3 — an agent's `exportEnv` in a Remote-SSH window is refused through the real broker, on
 * both token doors, before any dialog (`PLAN_remote_bridge_scoped_E1.md`).
 *
 * <p>The action is the REAL one over a stubbed `applyEnv`; the broker is the real server over real
 * HTTP. The scripted harness registers whichever action it is given under the `exec` route, which is
 * all the broker needs: the action's own `validate` is the subject.</p>
 */

function deps(applied: string[], local = false): never {
  return {
    remoteName: local ? undefined : 'ssh-remote',
    storage: { getNode: () => ({ details: { id: 'e1', name: 'prod', envBindings: { password: 'PROD_PW' } } }) },
    applyEnv: async () => {
      applied.push('applied');
      return { written: ['PROD_PW'], withheld: [] };
    },
  } as never;
}

/**
 * The same refusal on the routes a client really posts to: `exportEnv` is the action's own name, on a
 * `credential` grant. The two tests above serve the action under `exec` and prove the broker's side
 * of `validate`; these prove the route grammar and the registry lookup reach the action at all.
 */

test('X3: /v1/use/exportEnv with a credential token answers 403 denied with EXPORT_REFUSED, asks nobody, applies nothing', async () => {
  const applied: string[] = [];
  const w = world({ kind: 'credential', realAction: credentialExportEnvAction(deps(applied)), supports: ['exportEnv'] });
  try {
    const { port, secret } = await share(w);

    const answer = await call(port, '/v1/use/exportEnv', { token: secret, body: {} });

    assert.equal(answer.status, 403);
    assert.deepEqual(answer.body, { error: { code: 'denied', message: EXPORT_REFUSED } });
    assert.deepEqual(w.dialogs, [], 'a person was asked to allow something that is refused');
    assert.deepEqual(applied, []);
  } finally {
    w.server.dispose();
  }
});

test('X3 control: the same route in a local window reaches the action, asks once, and applies', async () => {
  // Every case above is a refusal. This one makes something happen with the same fixture, so a
  // fixture the broker quietly declined (wrong kind, wrong route) cannot pass for a refusal.
  const applied: string[] = [];
  const w = world({ kind: 'credential', realAction: credentialExportEnvAction(deps(applied, true)), supports: ['exportEnv'] });
  try {
    const { port, secret } = await share(w);

    const answer = await call(port, '/v1/use/exportEnv', { token: secret, body: {} });

    assert.equal(answer.status, 200);
    assert.deepEqual(answer.body, { written: ['PROD_PW'] });
    assert.equal(w.dialogs.length, 1, 'the person is asked once, as before');
    assert.deepEqual(applied, ['applied']);
  } finally {
    w.server.dispose();
  }
});
