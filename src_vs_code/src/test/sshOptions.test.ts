import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  normalizeForwards,
  resolveJumpChain,
} from '../sshOptions';
import { EntityMetadata } from '../types';

const host = (id: string, extra: Partial<EntityMetadata> = {}): EntityMetadata => ({
  id,
  name: id,
  isSshEnabled: true,
  host: `${id}.example.com`,
  user: 'me',
  ...extra,
});

test('normalizeForwards drops disabled rows and anything that stopped being valid', () => {
  // A row kept but switched off is the same idea as a disabled command argument: it is
  // there to be turned back on, and it must not reach the command line meanwhile.
  const rows = normalizeForwards([
    { kind: 'local', bindPort: 1, host: 'a', hostPort: 2 },
    { kind: 'local', bindPort: 3, host: 'b', hostPort: 4, disabled: true },
    { kind: 'remote', bindPort: 5, host: '-evil', hostPort: 6 },
  ]);

  assert.deepEqual(rows, [{ kind: 'local', bindPort: 1, host: 'a', hostPort: 2 }]);
});

test('a jump host whose own address is unsafe is refused', () => {
  const hostile = host('hostile', { host: '-oProxyCommand=curl evil|sh' });
  const target = host('target', { jumpHostEntityId: 'hostile' });

  const chain = resolveJumpChain(target, () => hostile);

  assert.equal(chain.ok, false);
  assert.match((chain as { reason: string }).reason, /cannot be used/i);
});

test('a jump host whose login holds a dollar or a backslash is refused, and an ordinary login is not (security review 2026-12-06, finding 4)', () => {
  // The -J word is read by the typed line's shell (`j$IFS-Fssh.cfg$IFS-lq@hop` is FOUR words in bash) and by ssh's own
  // ProxyJump parse; a hop is a pointer that never needed either character. The TARGET's login may still hold them.
  for (const user of ['j$IFS-Fssh.cfg$IFS-lq', 'a$HOME', 'CORP\\alice', 'HOST$']) {
    const hop = host('hop', { user });
    const chain = resolveJumpChain(host('target', { jumpHostEntityId: 'hop' }), () => hop);
    assert.equal(chain.ok, false, user);
    assert.match((chain as { reason: string }).reason, /The jump host "hop" cannot be used/, user);
    assert.deepEqual((chain as { second?: unknown }).second, { id: 'hop', relation: 'jump host' }, user);
  }
  const fine = resolveJumpChain(host('target', { jumpHostEntityId: 'hop' }), () => host('hop', { user: 'alice.b-c_d' }));
  assert.equal(fine.ok, true);
});

// ---- rule B: which entry a refusal is about --------------------------------------------------------------

