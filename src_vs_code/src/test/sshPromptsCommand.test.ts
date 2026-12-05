import assert from 'node:assert/strict';
import { test } from 'node:test';
import type * as Command from '../sshPromptsCommand';
import { loadEachWithVscode } from './vscodeStub';
import { NO_PAUSED_PROMPTS, promptsResumedNotice } from '../sshAgentTexts';

/**
 * *Resume SSH Agent Prompts* (#260, coai code round finding 1): the way back once the pause notice is closed. From the
 * Command Palette it resumes the one paused key, offers a pick among several, and says so when none is paused; from a
 * paused key's row it resumes that key. Driven through a `vscode` stub and a fake agent.
 */

interface Seen {
  infos: string[];
  picks: { labels: string[]; placeHolder?: string }[];
  resumed: string[];
}

function load(paused: { entityId: string; name: string }[], pick?: string): { run: (target?: unknown) => Promise<boolean>; seen: Seen } {
  const seen: Seen = { infos: [], picks: [], resumed: [] };
  const stub = {
    window: {
      showInformationMessage: (text: string) => {
        seen.infos.push(text);
        return Promise.resolve(undefined);
      },
      showQuickPick: (items: { label: string }[], options: { placeHolder?: string }) => {
        seen.picks.push({ labels: items.map((item) => item.label), placeHolder: options.placeHolder });
        return Promise.resolve(items.find((item) => item.label === pick));
      },
    },
  };
  const [mod] = loadEachWithVscode([require.resolve('../sshPromptsCommand')], stub) as [typeof Command];
  const still = new Set(paused.map((key) => key.entityId));
  const agent = {
    pausedKeys: () => paused.filter((key) => still.has(key.entityId)),
    resumePrompts: (entityId: string) => {
      seen.resumed.push(entityId);
      return still.delete(entityId);
    },
  };
  return { run: (target) => mod.resumeAgentPrompts(agent, target), seen };
}

const PROD = { entityId: 'k1', name: 'prod' };
const DEV = { entityId: 'k2', name: 'dev' };
const row = (id: string, name: string): unknown => ({ kind: 'node', accountId: 'a1', node: { id, name, type: 'entity', details: { id, name, isSshKey: true } } });

test('R1 from the palette with no paused key: it says so, offers no pick and resumes nothing', async () => {
  const { run, seen } = load([]);
  assert.equal(await run(), false);
  assert.deepEqual(seen, { infos: [NO_PAUSED_PROMPTS], picks: [], resumed: [] });
});

test('R2 from the palette with one paused key: it is resumed without a pick, and the person is told', async () => {
  const { run, seen } = load([PROD]);
  assert.equal(await run(), true);
  assert.deepEqual(seen, { infos: [promptsResumedNotice('prod')], picks: [], resumed: ['k1'] });
});

test('R3 from the palette with several paused keys: a pick names them, and the picked one is resumed', async () => {
  const { run, seen } = load([PROD, DEV], 'dev');
  assert.equal(await run(), true);
  assert.deepEqual(seen.picks, [{ labels: ['prod', 'dev'], placeHolder: 'Which key should ask again?' }]);
  assert.deepEqual(seen.resumed, ['k2']);
  assert.deepEqual(seen.infos, [promptsResumedNotice('dev')]);
});

test('R4 a pick closed with Escape resumes nothing and says nothing', async () => {
  const { run, seen } = load([PROD, DEV]);
  assert.equal(await run(), false);
  assert.deepEqual([seen.resumed, seen.infos], [[], []]);
});

test('R5 from a paused key\'s row: that key is resumed, with no pick', async () => {
  const { run, seen } = load([PROD, DEV]);
  assert.equal(await run(row('k2', 'dev')), true);
  assert.deepEqual(seen, { infos: [promptsResumedNotice('dev')], picks: [], resumed: ['k2'] });
});

test('R6 a row whose pause has already ended: nothing to resume, and it says so', async () => {
  const { run, seen } = load([PROD]);
  assert.equal(await run(row('k2', 'dev')), false);
  assert.deepEqual(seen.infos, [NO_PAUSED_PROMPTS]);
});

test('W1 the wiring hands the tree the agent\'s answer: a paused key\'s row asks promptsPaused, per account and key', () => {
  const [wiring] = loadEachWithVscode([require.resolve('../sshAgentWiring')], { window: {}, workspace: {}, commands: {} }) as [typeof import('../sshAgentWiring')];
  const provider = { refresh: (): void => undefined, signWindowLabel: (): string => '', promptsPaused: (_accountId: string, _nodeId: string): boolean => false };
  const asked: string[] = [];
  const agent = {
    windowsFor: () => ({}),
    onWindowsChanged: (): void => undefined,
    promptsPaused: (accountId: string, entityId: string): boolean => {
      asked.push(`${accountId}/${entityId}`);
      return entityId === 'k1';
    },
  };
  wiring.connectAgentToTree(provider, agent);
  assert.deepEqual([provider.promptsPaused('a1', 'k1'), provider.promptsPaused('a1', 'k2')], [true, false]);
  assert.deepEqual(asked, ['a1/k1', 'a1/k2']);
});
