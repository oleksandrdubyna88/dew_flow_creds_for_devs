import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigHolder, ConfigReadAudit, configRouteResult } from '../brokerConfigRoute';
import { configKeyHash, newConfigKey } from '../configKey';
import type { FieldReading } from '../fieldReading';
import { EntityMetadata } from '../types';
import { clickVscode, locked, memoryStorage, seedEntry, sinks } from './pinWorld';
import { loadWithVscode } from './vscodeStub';

/**
 * The one authenticated route on the broker that is not a use.
 *
 * <p>Everything else there either discloses something small without a token, or performs an
 * action and ends in a human answering a modal. This returns a config file entire, to a caller
 * that answered no dialog — so what stands in the modal's place is asserted here: the key, the
 * fact that it opens exactly one entry, and that every attempt reaches the log.</p>
 */

function world(bodies: Record<string, string> = {}) {
  const audit: ConfigReadAudit[] = [];
  const holders: ConfigHolder[] = [];
  return {
    audit,
    holders,
    add(entityId: string, key: string, format = 'json'): void {
      holders.push({
        accountId: 'acc',
        entityId,
        entityName: entityId,
        format,
        configKeyHash: configKeyHash(key),
      });
    },
    sources: {
      holders: (): readonly ConfigHolder[] => holders,
      body: (holder: ConfigHolder): Promise<FieldReading> =>
        Promise.resolve(bodies[holder.entityId] === undefined ? { kind: 'absent' } : { kind: 'value', value: bodies[holder.entityId] }),
      audit: (line: ConfigReadAudit): void => {
        audit.push(line);
      },
    },
  };
}

test('a key opens exactly one entry, never a neighbour', async () => {
  const mine = newConfigKey();
  const theirs = newConfigKey();
  const w = world({ mine: 'MINE=1', theirs: 'THEIRS=1' });
  w.add('mine', mine, 'env');
  w.add('theirs', theirs, 'env');

  const result = await configRouteResult(mine, w.sources);

  assert.equal(result.status === 200 ? result.body.body : '', 'MINE=1');
});

test('a key nobody minted is refused', async () => {
  const w = world({ x: '{}' });
  w.add('x', newConfigKey());

  const result = await configRouteResult(newConfigKey(), w.sources);

  assert.equal(result.status, 401);
});

test('the audit never carries the key itself', async () => {
  const key = newConfigKey();
  const w = world({ x: '{}' });
  w.add('x', key);

  await configRouteResult(key, w.sources);

  assert.equal(w.audit[0].key.includes(key), false, 'the whole key reached the log');
  assert.ok(w.audit[0].key.endsWith('…'), 'the label is not truncated');
  assert.ok(key.startsWith(w.audit[0].key.slice(0, -1)), 'the label is not a prefix of the key');
});

// ---------------------------------------------------------------------------------------------
// Entry-PIN plan, D7: the route's body reader is the one `extension.ts` wires in (`configBodyReading`),
// over the real vault. A PIN-protected config was SERVED — the envelope, as the config file.
// ---------------------------------------------------------------------------------------------

async function vaultRoute(body: string, pinProtected: boolean): Promise<{ key: string; audit: ConfigReadAudit[]; result: Awaited<ReturnType<typeof configRouteResult>> }> {
  const s = sinks();
  const stub = clickVscode([], s);
  const storage = memoryStorage(stub);
  const key = newConfigKey();
  const details = { id: 'cfg1', name: 'appsettings', kind: 'config', configFormat: 'json', configKeyHash: configKeyHash(key), isSshEnabled: false, pinProtected } as EntityMetadata;
  await seedEntry(storage, details, { 'config body': body });
  const { configBodyReading, collectConfigHolders } = loadWithVscode<typeof import('../configCommands')>('../configCommands', stub);
  const audit: ConfigReadAudit[] = [];
  const result = await configRouteResult(key, {
    holders: () => collectConfigHolders(storage),
    body: (holder) => configBodyReading(storage, holder),
    audit: (line) => audit.push(line),
  });
  assert.equal(s.boxes, 0, 'an automatic path never prompts');
  return { key, audit, result };
}

test('a PIN-protected config answers 401 with the invented-key sentence, and the audit says withheld (PIN)', async () => {
  const { audit, result } = await vaultRoute(await locked('{"db":"s3cret"}'), true);

  assert.equal(result.status, 401, `the route served ${JSON.stringify(result).slice(0, 60)}…`);
  assert.deepEqual(result, await configRouteResult(newConfigKey(), {}), 'the same answer an invented key gets');
  assert.deepEqual(audit.map((line) => line.outcome), ['withheld (PIN)']);
});

test('an unprotected config is still served through the same reader', async () => {
  const { audit, result } = await vaultRoute('{"db":"plain"}', false);

  assert.equal(result.status, 200);
  assert.deepEqual(result.status === 200 ? result.body : undefined, { format: 'json', body: '{"db":"plain"}' });
  assert.deepEqual(audit.map((line) => line.outcome), ['served']);
});
