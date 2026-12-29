import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';

/**
 * *Add Key to Agent*, reached from the refusal a WSL window now shows.
 *
 * <p>Reported by a person clicking that button, 2026-09-17, with the entry `proxy-toolbox` whose
 * <b>Key source</b> is <i>entity: server key 2</i> — a connection that POINTS AT a key rather than
 * carrying one. Two things went wrong, and the screenshots showed both:</p>
 *
 * <ul>
 *   <li>the agent was handed the CONNECTION, so it looked for a key on `proxy-toolbox`, found none,
 *       and said <i>"proxy-toolbox" has no private key stored in the vault</i> — true of the
 *       connection, false of the question, and confusing because the key was right there;</li>
 *   <li>the remedy reported success regardless, so the connect retried, refused for the same
 *       reason, and put a second identical dialog on screen the instant the first was dismissed.</li>
 * </ul>
 *
 * <p>The handler is captured from the real `register` rather than imported, so what these drive is
 * what the extension REGISTERED — the same reason `forgetAgentConsents.test.ts` does it that way.</p>
 */

type Handler = (...args: unknown[]) => unknown;

interface Loaded {
  accountId: string;
  entityId: string;
  entityName: string;
}

interface World {
  handler: Handler;
  /** Any command the extension registered, by name — the harness captures all of them. */
  handlerFor(command: string): Handler;
  loads: Loaded[];
  /** The entity ids `sshAgent.endWindows` was asked to end (*Ask for Every Use Again*, #197 E2.2). */
  ends: string[];
  /** The entity ids `sshAgent.unload` was asked to drop (*Remove from SSH Agent*). */
  unloads: string[];
  marked: { id: string; fields: unknown }[];
  warned: string[];
  told: string[];
}

const CONNECTION = {
  id: 'c1',
  name: 'proxy-toolbox',
  details: { id: 'c1', name: 'proxy-toolbox', host: '203.0.113.10', sshKeyEntityId: 'k2' },
};
const KEY = { id: 'k2', name: 'server key 2', details: { id: 'k2', name: 'server key 2' } };

function world(loadFails = false, hadWindow = false): World {
  const loads: Loaded[] = [];
  const ends: string[] = [];
  const unloads: string[] = [];
  const marked: { id: string; fields: unknown }[] = [];
  const warned: string[] = [];
  const told: string[] = [];
  const handlers = new Map<string, Handler>();
  const mod = loadWithVscode<{ registerAgentCommands(host: Record<string, unknown>): void }>(
    '../commands/agentCommands',
    {
      window: {
        showWarningMessage: (m: string): Thenable<undefined> => {
          warned.push(m);
          return Promise.resolve(undefined);
        },
        showInformationMessage: (m: string): Thenable<undefined> => {
          told.push(m);
          return Promise.resolve(undefined);
        },
        showErrorMessage: (m: string): Thenable<undefined> => {
          told.push(m);
          return Promise.resolve(undefined);
        },
      },
    },
  );
  mod.registerAgentCommands({
    MACHINES: [],
    agentServer: { setFolderHooks: (): void => undefined },
    aliasMap: () => ({}),
    bridges: {},
    log: {},
    mutated: (): void => undefined,
    offerInstall: (): Promise<void> => Promise.resolve(),
    provider: {},
    register: (command: string, handler: Handler): void => void handlers.set(command, handler),
    setAliasMap: (): Thenable<void> => Promise.resolve(),
    sshAgent: {
      endWindows: (entityId: string): boolean => {
        ends.push(entityId);
        return hadWindow;
      },
      unload: (entityId: string): boolean => {
        unloads.push(entityId);
        return true;
      },
      load: (accountId: string, details: { id: string; name: string }): Promise<unknown> => {
        loads.push({ accountId, entityId: details.id, entityName: details.name });
        return Promise.resolve(
          loadFails
            ? { ok: false, reason: `"${details.name}" has no private key stored in the vault.` }
            : { ok: true, fingerprint: 'SHA256:test' },
        );
      },
    },
    state: { get: (): undefined => undefined, update: (): Thenable<void> => Promise.resolve() },
    storage: {
      getAccounts: () => [],
      getNodes: () => [],
      getNode: (_a: string, id: string): unknown => (id === 'k2' ? KEY : undefined),
      updateDetailsFields: (_a: string, id: string, fields: unknown): Thenable<void> => {
        marked.push({ id, fields });
        return Promise.resolve();
      },
    },
    storageDir: '',
    vaultKeys: { noteUserActivity: (): void => undefined },
    wslRelay: { serving: () => [], socketPathFor: () => '' },
  });
  const handler = handlers.get('credSshManager.addKeyToAgent');
  assert.ok(handler !== undefined, `not registered; got: ${[...handlers.keys()].join(', ')}`);
  const handlerFor = (command: string): Handler => {
    const found = handlers.get(command);
    assert.ok(found !== undefined, `not registered: ${command}`);
    return found;
  };
  return { handler, handlerFor, loads, ends, unloads, marked, warned, told };
}


test('Ask for Every Use Again on a CONNECTION row ends the windows of the key it points at', async () => {
  // The same reference `addKeyToAgent` follows: the agent holds the KEY, so the button must name the key, not the row.
  const w = world(false, true);

  await w.handlerFor('credSshManager.askEveryUseAgain')({ kind: 'node', accountId: 'a1', node: CONNECTION });

  assert.deepEqual(w.ends, ['k2'], 'the id of the connection itself reached the agent');
});

test('Remove from SSH Agent on a connection unloads the KEY it points at', async () => {
  const w = world();

  await w.handlerFor('credSshManager.removeKeyFromAgent')({ kind: 'node', accountId: 'a1', node: CONNECTION });

  assert.deepEqual(w.unloads, ['k2'], 'the id of the connection itself reached the agent');
  assert.deepEqual(w.marked, [{ id: 'k2', fields: { sshAgent: undefined } }]);
});
