import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import {
  ASK_WINDOW_MS,
  ConsentStampStore,
  STAMPS_KEY,
  consentDue,
  consentStampsFor,
  stampKey,
} from '../mcpConsentPolicy';

/**
 * The way out (#95, S4.1).
 *
 * <p>`every12h` remembers an answer for twelve hours on this machine. Changing the policy takes
 * effect on the NEXT call, because the policy is read fresh — but it does not undo a window
 * somebody already opened by clicking Allow. This command is what does, and it is machine-wide
 * because the record is: the stamps never sync, so there is nothing per-entry to revoke anywhere
 * else.</p>
 *
 * <p>The handler is captured from a `commands.registerCommand` stub rather than imported, so what
 * these tests invoke is what the extension REGISTERED. A command whose title is in the help and
 * whose handler sits under another id is a palette entry that throws when pressed, and importing
 * the function directly would not notice.</p>
 */

const NOW = 1_700_000_000_000;
const A1 = 'a1';
const E1 = 'e1';
const RUNGS = 'true,true,false,false,,false,false,';

type Handler = (...args: unknown[]) => unknown;

interface Captured {
  handlers: Map<string, Handler>;
  state: ConsentStampStore & { keys: () => string[] };
  warned: string[];
  told: string[];
}

/** A `Memento` that holds what it is given and reports which keys were written. */
function memento(): ConsentStampStore & { keys: () => string[] } {
  const held = new Map<string, unknown>();
  return {
    keys: () => [...held.keys()],
    get: <T,>(key: string): T | undefined => held.get(key) as T | undefined,
    update: (key: string, value: unknown): Thenable<void> => Promise.resolve(void held.set(key, value)),
  };
}

/**
 * Register the real agent commands against a stubbed editor, and hand back what they registered.
 *
 * <p>`confirm` is what the person does with the confirmation: pressing the button, or dismissing
 * it — which VS Code reports as `undefined` and which has to leave the record alone, since this is
 * not recoverable. A BOOLEAN rather than the answer itself, because a parameter defaulted to
 * `'Forget them'` and called with an explicit `undefined` takes the DEFAULT — so the dismiss case
 * silently tested the confirm case, and this test caught it by failing.</p>
 */
function registered(confirm = true, store = memento()): Captured {
  const answer = confirm ? 'Forget them' : undefined;
  const warned: string[] = [];
  const told: string[] = [];
  const handlers = new Map<string, Handler>();
  const state = store;
  const mod = loadWithVscode<{ registerAgentCommands(host: Record<string, unknown>): void }>(
    '../commands/agentCommands',
    {
      window: {
        showWarningMessage: (message: string): Thenable<string | undefined> => {
          warned.push(message);
          return Promise.resolve(answer);
        },
        showInformationMessage: (message: string): Thenable<undefined> => {
          told.push(message);
          return Promise.resolve(undefined);
        },
        showErrorMessage: (message: string): Thenable<undefined> => {
          told.push(message);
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
    sshAgent: {},
    state,
    storage: { getAccounts: () => [], getNodes: () => [], getNode: () => undefined },
    storageDir: '',
    vaultKeys: {},
  });
  return { handlers, state, warned, told };
}

async function forget(world: Captured): Promise<void> {
  const handler = world.handlers.get('credSshManager.forgetAgentConsents');
  assert.ok(handler !== undefined, `the command is not registered; registered: ${[...world.handlers.keys()].join(', ')}`);
  await handler();
}

test('E1.4: the command forgets what was answered through a Remote Bridge too — a server stamp inside its old window asks again', async () => {
  // The Forget command is the one way out of a remembered answer; an answer given through a server must not outlive it.
  const world = registered();
  const viaServer = stampKey(A1, E1, 'server-A');
  const inside = NOW + ASK_WINDOW_MS - 1;
  await consentStampsFor(world.state).remember(viaServer, RUNGS, NOW);
  assert.equal(consentDue('every12h', consentStampsFor(world.state).get(viaServer, inside), RUNGS, inside), false, 'it was silent before');

  await forget(world);

  assert.deepEqual(world.state.get(STAMPS_KEY), {}, 'the map holds no server record either');
  assert.equal(consentDue('every12h', consentStampsFor(world.state).get(viaServer, inside), RUNGS, inside), true);
});

/** A `globalState` that cannot be written — what a locked or read-only profile answers. */
function refusing(): ConsentStampStore & { keys: () => string[] } {
  return {
    keys: () => [],
    get: () => undefined,
    update: (): Thenable<void> => Promise.reject(new Error('globalState is read-only')),
  };
}

test('a store that refuses the write says so, through the REGISTERED handler', () => {
  // Driven through the command rather than through `forgetAll`, because the thing under test is the
  // handler's catch branch: a rejected write that escaped it would be an unhandled command failure,
  // and calling the store directly would never reach that code at all.
  const world = registered(true, refusing());

  return forget(world).then(() => {
    assert.equal(world.told.length, 1, 'the person was told nothing at all');
    assert.match(world.told[0], /Could not forget agent consents/);
    assert.match(world.told[0], /read-only/, 'and not told what went wrong');
    assert.doesNotMatch(world.told[0], /have been forgotten/, 'it claimed success over a failed write');
  });
});

