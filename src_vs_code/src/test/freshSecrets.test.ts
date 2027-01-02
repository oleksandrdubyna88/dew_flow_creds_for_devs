import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as nodePath from 'node:path';
import { after, test } from 'node:test';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { FreshSecrets } from '../freshSecrets';
import { LeasedQueue } from '../leasedQueue';
import { OPEN_RECORD_KEY } from '../lockRecord';
import { RecordFiles } from '../recordFiles';
import { nodeStateFs } from '../stateFile';
import { WindowLock, nodeLockFs } from '../windowLock';
import { LateKeychain, LateSecrets } from './lateKeychain';

/**
 * A window never takes a value that another window has replaced for the current one (#582): the real lease and the real files, over a
 * keychain that is late. The clock is the test's own.
 */
const scope = cleanupScope();
after(() => scope.close());

const KEY = 'cred.acc-1.entry-1.password';
const DEVICE = 'device-key';
const STILL = /Another window is still storing a value of "Mail"/;
const CLOSED = /Another window closed while it stored a value of "Mail"/;

interface Window {
  readonly secrets: FreshSecrets;
  readonly writes: LeasedQueue;
  readonly late: LateSecrets;
  readonly pid: number;
}

class Computer {
  now = 1_000_000;
  /** How long a pause of the test's clock really takes, in ms. */
  slow = 0;
  readonly folder = ownedDir(scope, 'fresh-secrets');
  readonly keychain = new LateKeychain();
  readonly running = new Set<number>();
  private readonly planned: { at: number; run: () => void }[] = [];

  in(ms: number, run: () => void): void {
    this.planned.push({ at: this.now + ms, run });
  }

  async pass(ms: number): Promise<void> {
    this.now += ms;
    for (const due of this.planned.filter(({ at }) => at <= this.now)) {
      this.planned.splice(this.planned.indexOf(due), 1);
      due.run();
    }
    await new Promise((resolve) => setTimeout(resolve, this.slow));
  }

  prepare(): Window {
    const late = this.keychain.open();
    const pid = 100 + this.running.size;
    this.running.add(pid);
    const writes = new LeasedQueue(new WindowLock(nodePath.join(this.folder, 'write.lock'), nodeLockFs()), { wait: () => new Promise((resolve) => setTimeout(resolve, 1)) });
    const secrets = new FreshSecrets({
      raw: late as never,
      files: new RecordFiles(nodePath.join(this.folder, 'records'), nodeStateFs(false)),
      writes,
      here: { pid, boot: 0, alive: (one) => this.running.has(one) },
      nameOf: () => '"Mail"',
      now: () => this.now,
      pause: (ms) => this.pass(ms),
    });
    return { secrets, writes, late, pid };
  }

  async open(): Promise<Window> {
    const window = this.prepare();
    await window.secrets.start(DEVICE);
    return window;
  }

  /** Two windows that both know `value`, which a version from before the records stored. */
  async two(value: string): Promise<[Window, Window]> {
    await this.keychain.open().store(KEY, value);
    return [await this.open(), await this.open()];
  }
}

const write = ({ secrets }: Window, value: string | undefined): Promise<void> => (value === undefined ? secrets.delete(KEY) : secrets.store(KEY, value));

for (const [what, values, other] of [
  ['a changed value', ['secret-1']],
  ['a deleted one', [undefined]],
  ['the last of several', ['secret-1', undefined, 'secret-2']],
  ['a value that came back', ['secret-1', 'secret-0']],
  ['the last of two windows in turn, when it has heard of the first', ['secret-1', 'secret-2'], true],
] as const) {
  test(`a window that has not heard yet reads ${what}, not the one before it`, async () => {
    const computer = new Computer();
    const [a, b] = await computer.two('secret-0');
    const writers = other ? [a, await computer.open()] : [a];
    for (const [i, value] of values.entries()) {
      await write(writers[i % writers.length], value);
      void (i < writers.length - 1 && b.late.hear());
    }
    const before = computer.now;
    computer.in(220, () => b.late.hear());
    assert.equal(await b.secrets.get(KEY), values.at(-1));
    assert.ok(computer.now - before <= 300);
    assert.equal(fs.readdirSync(nodePath.join(computer.folder, 'records')).some((name) => /secret-\d/.test(fs.readFileSync(nodePath.join(computer.folder, 'records', name), 'utf8'))), false);
  });
}

test('a value that is late stops no save of another window, and the turn that met it runs again', async () => {
  const computer = new Computer();
  const [a, b] = await computer.two('secret-0');
  await write(a, 'secret-1');
  let saved = false;
  computer.in(200, () => void a.secrets.store('another', 'x').then(() => (saved = true)).then(() => b.late.hear()));
  const turns: (string | undefined)[] = [];
  await b.writes.run(async () => {
    turns.push(undefined);
    turns.push(await b.secrets.get(KEY));
  });
  assert.deepEqual([turns, saved], [[undefined, undefined, 'secret-1'], true]);
});

test('a value that does not come is refused, and only a window that started after its writer was gone takes what is there', async () => {
  const computer = new Computer();
  const [a, b] = await computer.two('secret-0');
  const old = computer.keychain.open();
  await write(a, 'secret-1');
  await old.store(KEY, 'secret-0'); // the editor was killed before it had stored secret-1
  const c = await computer.open();
  await assert.rejects(b.secrets.get(KEY), STILL);
  const before = computer.now;
  await assert.rejects(b.writes.run(() => b.secrets.get(KEY)), STILL);
  assert.equal(computer.now, before, 'who has waited 10 s does not wait again');

  await old.store(KEY, 'secret-1');
  c.late.hear();
  assert.equal(await c.secrets.get(KEY), 'secret-1', 'it came after all');
  await old.store(KEY, 'secret-0');
  c.late.hear();

  computer.running.delete(a.pid);
  await assert.rejects(b.secrets.get(KEY), CLOSED);
  await assert.rejects(c.secrets.get(KEY), CLOSED);
  const d = await computer.open();
  assert.equal(await d.secrets.get(KEY), 'secret-0');
  assert.equal(await b.secrets.get(KEY), 'secret-0', 'settled for every window');
});

test('without a usable record the keychain counts as it is, and a start that failed is made again', async () => {
  const computer = new Computer();
  const [a, b] = await computer.two('secret-0');
  const folder = nodePath.join(computer.folder, 'records');
  const before = new Set(fs.readdirSync(folder));
  await a.secrets.store(OPEN_RECORD_KEY, 'open');
  assert.equal(fs.readdirSync(folder).length, before.size, 'the shared lock has an order of its own');
  await write(a, 'secret-1');
  const [record] = fs.readdirSync(folder).filter((name) => !before.has(name));
  fs.truncateSync(nodePath.join(folder, record), 10);
  assert.equal(await b.secrets.get(KEY), 'secret-0');

  b.late.hear();
  fs.rmSync(folder, { recursive: true });
  fs.writeFileSync(folder, 'no folder can be made here');
  const c = computer.prepare();
  await assert.rejects(c.secrets.start(DEVICE));
  assert.equal(await c.secrets.get(KEY), 'secret-1');
  fs.rmSync(folder);
  await computer.pass(1_000);
  await write(c, 'secret-2');
  computer.in(200, () => b.late.hear());
  assert.equal(await b.secrets.get(KEY), 'secret-2');
});

test('a window that settles a change which never came leaves the older values old for the others', async () => {
  const computer = new Computer();
  const [a, b] = await computer.two('secret-0');
  await write(a, 'secret-1');
  const old = computer.keychain.open();
  await write(a, 'secret-2');
  await old.store(KEY, 'secret-1'); // the editor was killed before it had stored secret-2
  computer.running.delete(a.pid);
  const c = await computer.open();
  await computer.pass(10_000);
  await c.secrets.tidy(); // nobody has to read it there
  await assert.rejects(b.secrets.get(KEY), /value of "Mail"/, 'b still reads secret-0');
  b.late.hear();
  assert.equal(await b.secrets.get(KEY), 'secret-1');
  assert.equal(await c.secrets.get(KEY), 'secret-1');
});

test('the values of one entry share a file, which goes once every open window has heard, and no sooner', async () => {
  const computer = new Computer();
  const [a, b] = await computer.two('secret-0');
  const folder = nodePath.join(computer.folder, 'records');
  const files = (): number => fs.readdirSync(folder).length - 2; // the windows and the device key have a file of their own
  const tidy = async (...windows: Window[]): Promise<number> => {
    for (const { secrets } of windows) {
      await secrets.tidy();
    }
    return files();
  };
  await write(a, 'secret-1');
  await a.secrets.store(`${KEY}:notes`, 'n');
  await a.secrets.store('other', 'o');
  assert.equal(await tidy(a, b), 2);

  await computer.pass(10_000);
  const c = await computer.open();
  b.late.hear();
  assert.equal(await tidy(a, b, c, a), 2, 'a window that has just started may have started with the old value');
  await write(a, 'secret-2');
  await computer.pass(10_000);
  c.late.hear();
  assert.equal(await tidy(a, b, c, a), 1, 'b has not heard of the last change');
  await assert.rejects(b.secrets.get(KEY), STILL);

  computer.running.delete(a.pid);
  assert.equal(await tidy(c, b, c), 1);
  computer.running.delete(b.pid);
  assert.equal(await tidy(c), 0, 'a closed window needs none');
  assert.equal(await c.secrets.get(KEY), 'secret-2');
});

test('a value the keychain refused is not called new', async () => {
  const computer = new Computer();
  const [a, b] = await computer.two('secret-0');
  computer.keychain.refuses = true;
  await assert.rejects(write(a, 'secret-1'), /locked/);
  assert.equal(await b.secrets.get(KEY), 'secret-0');

  const other = new Computer();
  other.keychain.refuses = true;
  await assert.rejects(other.open(), /locked/);
  const before = other.now;
  await other.open();
  assert.equal(other.now, before, 'nobody waits for a device key that was not stored');
});

test('a turn that is only taken when it is free may save too', async () => {
  const [a] = await new Computer().two('secret-0');
  await a.writes.runOrSkip(() => write(a, 'secret-1'), () => assert.fail('skipped'));
  assert.equal(await a.secrets.get(KEY), 'secret-1');
});

test('two windows that start together make one device key, and a lost one is made again', async () => {
  const computer = new Computer();
  const [a, b] = [computer.prepare(), computer.prepare()];
  // Either may be the first; the other polls, and hears once the key is there.
  const hearing = setInterval(() => [a, b].filter(() => computer.keychain.written.length > 0).forEach(({ late }) => late.hear()), 30);
  computer.slow = 5;
  await Promise.all([a.secrets.start(DEVICE), b.secrets.start(DEVICE)]);
  clearInterval(hearing);
  computer.slow = 0;
  const key = await a.late.get(DEVICE);
  assert.deepEqual([key?.length, await b.late.get(DEVICE), computer.keychain.written], [44, key, [DEVICE]]);

  await a.late.delete(DEVICE);
  const c = await computer.open();
  assert.notEqual(await c.late.get(DEVICE), undefined);
  assert.notEqual(await c.late.get(DEVICE), key);
});
