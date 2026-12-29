import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BridgeProcess, SshBridgeManager } from '../sshBridgeManager';

/**
 * The lifetime of a live bridge.
 *
 * <p>Every assertion here is really the same one: a forwarded socket is an opening into this
 * machine's broker, so a bridge that outlives the window authorizing it means a remote host can
 * still reach a broker nobody is watching. The rest is bookkeeping that keeps the map from
 * lying about what is actually open.</p>
 */

interface Fake extends BridgeProcess {
  killed: number;
  end(code: number | null): void;
}

function fakeProcess(): Fake {
  let settle: (code: number | null) => void = () => {};
  const exited = new Promise<number | null>((resolve) => {
    settle = resolve;
  });
  return {
    killed: 0,
    exited,
    kill(): void {
      this.killed += 1;
      settle(null);
    },
    end: (code) => settle(code),
  };
}

function manager(onEnded: (key: string, code: number | null) => void = () => {}): {
  m: SshBridgeManager;
  spawned: Fake[];
  argv: string[][];
} {
  const spawned: Fake[] = [];
  const argv: string[][] = [];
  const m = new SshBridgeManager((_cmd, args) => {
    argv.push([...args]);
    const p = fakeProcess();
    spawned.push(p);
    return p;
  }, onEnded);
  return { m, spawned, argv };
}

const start = (m: SshBridgeManager, key = 'a1:e1'): void => {
  m.start(key, `/tmp/creds-dev-${key}.sock`, 'ssh', ['-N', '-R', 'x'], {});
};

test('stopping kills the child and forgets it', () => {
  const { m, spawned } = manager();
  start(m);

  assert.equal(m.stop('a1:e1'), true);
  assert.equal(spawned[0].killed, 1);
  assert.equal(m.isOpen('a1:e1'), false);
});

test('disposing takes every bridge with it — a socket must not outlive the window', () => {
  const { m, spawned } = manager();
  start(m, 'a1:e1');
  start(m, 'a1:e2');

  m.dispose();

  assert.deepEqual(m.keys(), []);
  assert.deepEqual(spawned.map((p) => p.killed), [1, 1]);
});

test('a start after dispose spawns nothing and holds nothing — a window that closed while the pin question waited', () => {
  // G1 E2: the bridge guard awaits the pin writer (the `ssh -V` question) BEFORE it starts. A window that goes away meanwhile has
  // already disposed the manager, so a start that came later must not even SPAWN an `ssh -N -R`: a bridge that is killed right after
  // it was spawned can still connect in between (gate finding, Major). The answer is `undefined`: nothing started.
  const { m, spawned } = manager();
  m.dispose();

  const bridge = m.start('a1:e1', '/tmp/creds-dev-a1:e1.sock', 'ssh', ['-N', '-R', 'x'], {});

  assert.equal(bridge, undefined, 'nothing started, and the caller is told so');
  assert.equal(spawned.length, 0, 'no ssh was spawned at all');
  assert.equal(m.isOpen('a1:e1'), false, 'the bridge is not in the map');
  assert.deepEqual(m.keys(), []);
});

test('starting twice replaces rather than leaking the first handle', () => {
  // The usual reason to ask twice is that the first one died invisibly. Refusing would leave
  // a bridge that looks open and is not, which is worse than a moment of churn.
  const { m, spawned } = manager();
  start(m);
  start(m);

  assert.equal(spawned.length, 2);
  assert.equal(spawned[0].killed, 1, 'the first was killed, not abandoned');
  assert.equal(m.isOpen('a1:e1'), true);
});

test('an old process ending does not close the bridge that replaced it', async () => {
  // The trap in "replace on restart": the first child's exit handler fires AFTER the second is
  // in the map, and a naive delete would close a live tunnel and leave the map claiming it is
  // shut.
  const ended: string[] = [];
  const { m, spawned } = manager((key) => ended.push(key));
  start(m);
  start(m); // replaces; kills the first, whose exited promise settles

  await new Promise((r) => setImmediate(r));

  assert.equal(m.isOpen('a1:e1'), true, 'the replacement is still open');
  assert.deepEqual(ended, [], 'and nothing was reported as ended');
  assert.equal(spawned[1].killed, 0);
});
