import assert from 'node:assert/strict';
import { TestContext, after, test } from 'node:test';
import { claudeRowsHtml } from '../entityCommandRows';
import { CopiedLine, RemotePlan, copiedLineOf, planLaunch, sshLinkOf, typedLine } from '../remoteLaunch';
import type { EntityMetadata, TreeNode } from '../types';
import { arrowWorld, windowMemory } from './arrowWorld';
import { FolderWorld, FolderWorldOptions, T, folderWorld, session } from './folderWorld';
import { FakeRoad, fakeRoad, sshNode } from './sshRoadWorld';
import { EXIT_REASON, memoryTrust, ownerChain, startVpn, world } from './vpnWorld';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';

/**
 * #593: an entry that keeps Claude Code in tmux, on every road that runs or refuses a Terminal entry, with the REAL handlers. The
 * preparation of the SSH session is the fake road's. What the typed line does on a server is `claudeTmuxLine.test.ts`.
 */

const scope = cleanupScope();
after(() => scope.close());

const keeps = (name: string, claudeTmux: EntityMetadata['claudeTmux'], extra: Partial<EntityMetadata> = {}): EntityMetadata =>
  session(name, { command: undefined, commandArgs: undefined, claudeTmux, ...extra });

const TYPED = keeps('api-work', { host: 'root@dev-server', folder: '/srv/app' });
const LINKED = keeps('web-work', {}, { sshEntityId: 's1' });
const S1 = sshNode('s1', { port: 2222, jumpHostEntityId: 'j1', portForwards: [{ kind: 'local', bindPort: 8080, host: 'localhost', hostPort: 80 }] });
const J1 = sshNode('j1', { name: 'jump', host: 'jump-host', user: 'gate' });
const SERVERS = [S1, J1];

interface Setup {
  readonly w: FolderWorld;
  readonly road: FakeRoad;
}

function setup(entries: readonly EntityMetadata[], o: FolderWorldOptions = {}): Setup {
  const box: { w?: FolderWorld } = {};
  const road = fakeRoad(undefined, (id) => box.w?.nodes.find((node) => node.id === id));
  const w = (box.w = folderWorld(entries, { more: SERVERS, sshRoad: road, ...o }));
  return { w, road };
}

const typed = (w: FolderWorld): string[] => w.terminals.flatMap((terminal) => [...terminal.sent, ...terminal.executed]);
const ours = (line: string, name: string, target: string): boolean => line.startsWith('ssh ') && line.includes(` -t `) && line.includes(target) && line.includes(`tmux new-session -A -s ${name} -- /bin/sh -c`);

/** Edit the entry or the SSH entry `id` in the vault, as a sync does. */
function change(w: FolderWorld, id: string, details: Partial<EntityMetadata>): void {
  const at = w.nodes.findIndex((node) => node.id === id);
  const node = w.nodes[at];
  w.nodes[at] = { ...node, details: { ...(node.details as EntityMetadata), ...details } };
}

test('the arrow shows the facts once, for a typed host and for an SSH entry, and types the line', async () => {
  const { w } = setup([TYPED, LINKED]);
  for (const id of ['api-work', 'web-work']) {
    await w.arrow(id);
    w.exit(w.live[T(id)]);
    await w.arrow(id);
  }

  assert.deepEqual(w.warnings.map((text) => text.split('\n\n').slice(0, 3)), [
    ['Run "api-work" on this server?', 'Attaches the tmux session, or makes it and starts Claude Code in it.', 'Server: root@dev-server\nSession: api-work\nFolder: /srv/app'],
    ['Run "web-work" on this server?', 'Attaches the tmux session, or makes it and starts Claude Code in it.', 'Server: deploy@prod.example, port 2222\nThrough: gate@jump-host\nForwards: -L 8080:localhost:80\nSession: web-work'],
  ]);
  assert.equal(typed(w).length, 4);
  assert.ok(typed(w).slice(0, 2).every((line) => ours(line, 'api-work', 'root@dev-server')), typed(w)[0]);
  assert.ok(typed(w).slice(2).every((line) => ours(line, 'web-work', '-J gate@jump-host') && line.includes('-p 2222')), typed(w)[2]);
});

test('a change of the host, the folder, the name or the port of the SSH entry asks again', async () => {
  const { w } = setup([TYPED, LINKED]);
  const changes: [string, string, Partial<EntityMetadata>][] = [
    ['api-work', 'api-work', { claudeTmux: { host: 'root@other', folder: '/srv/app' } }],
    ['api-work', 'api-work', { claudeTmux: { host: 'root@other', folder: '/srv/other' } }],
    ['api-work', 'api-work', { name: 'api-next' }],
    ['web-work', 's1', { port: 2200 }],
  ];
  await w.arrow('api-work');
  await w.arrow('web-work');
  for (const [entry, changed, details] of changes) {
    const asked = w.warnings.length;
    Object.values(w.live).filter((terminal) => terminal.exitStatus === undefined).forEach((terminal) => w.exit(terminal));
    change(w, changed, details);
    await w.arrow(entry);
    assert.equal(w.warnings.length, asked + 1, JSON.stringify(details));
    assert.match(w.warnings[asked], /^Run "/);
  }
});

test('a folder run lists the facts, approves them for the arrow too, and types both', async () => {
  const { w } = setup([TYPED, LINKED]);
  await w.click();

  assert.ok(w.warnings[0].includes('Claude Code in tmux · Server: root@dev-server · Session: api-work · Folder: /srv/app'), w.warnings[0]);
  assert.ok(!w.warnings[0].includes('new-session'), 'the long line is not shown');
  assert.deepEqual([ours(typed(w)[0], 'api-work', 'root@dev-server'), ours(typed(w)[1], 'web-work', 'deploy@prod.example')], [true, true]);
  w.exit(w.live[T('api-work')]);
  await w.arrow('api-work');
  assert.equal(w.warnings.length, 1, 'approved');
});

test('an entry that came with a bad name, folder or host, or with no server, is refused with what to change; a command beside the box never runs', async () => {
  const cases: [EntityMetadata, RegExp][] = [
    [keeps('api work', { host: 'dev-server' }), /"api work" will not run: its name .* Edit it and change the name\./],
    [keeps('a', { host: 'dev-server', folder: '/srv/$(id)' }), /"a" will not run: its folder .* Edit it and change the folder\./],
    [keeps('b', { host: '-oProxyCommand=x' }), /"b" will not run: its host .* Edit it and choose an SSH entry or type a host\./],
    [keeps('c', { host: '@dev-server' }), /"c" will not run: its host /],
    [keeps('d', {}, { command: 'echo bad' }), /"d" will not run: it keeps Claude Code in tmux but has no server\. Edit it and choose an SSH entry or type a host\./],
    [keeps('e', {}, { sshEntityId: 'gone' }), /"e" runs over an SSH connection that is no longer in this vault\. .* or type a host\./],
  ];
  const { w } = setup(cases.map(([entry]) => entry));
  for (const [entry, says] of cases) {
    await w.arrow(entry.id);
    assert.match(w.warnings[w.warnings.length - 1], says);
  }
  await w.click();
  assert.deepEqual(typed(w), []);
});

test('no road without a person at a terminal starts it: a dependency, a VPN\'s starter, Run with Secrets; the command beside the box does not run either', async () => {
  const both = { ...TYPED, command: 'echo bad creds://me/alert/password' };
  const why = /it keeps Claude Code in tmux, which does not end and needs a person at a terminal\. Run it with its own arrow\./;
  const { w } = setup([session('root', { dependsOn: ['api-work'], runDependencies: true })], { outside: [both] });
  await w.arrow('root');
  assert.deepEqual(typed(w), []);
  assert.match(w.warnings.join('\n'), why);

  const secrets = arrowWorld({ sshRoad: fakeRoad() });
  await secrets.runWithSecrets(both);
  assert.deepEqual(secrets.masked, []);
  assert.match(secrets.warnings.join('\n'), why);

  const { vpn } = ownerChain();
  for (const sshRoad of [fakeRoad(), undefined]) {
    const started = world({});
    const nodes = { start: { ...both, id: 'start' }, vpn: { ...vpn, dependsOn: [], runDependencies: false } };
    assert.equal((await startVpn(scope, started, nodes, { sshRoad })).started, false);
    assert.deepEqual(started.terminals, []);
    assert.match(started.warnings.join('\n'), why);
  }
});

/** What is ready to happen has happened, on a clock that the test moves. */
async function settled(): Promise<void> {
  for (let turn = 0; turn < 60; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test('after a restart both come back by themselves and keep the keyboard where it is; a changed host is not opened', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const pc = { windowMemory: windowMemory(), store: memoryTrust() };
  const moved = keeps('moved', { host: 'dev-server' });
  const first = setup([TYPED, LINKED, moved], pc).w;
  for (const id of ['api-work', 'web-work', 'moved']) {
    await first.arrow(id);
  }
  Object.values(first.live).forEach((terminal) => first.exit(terminal, 1, EXIT_REASON.Shutdown));

  const { w } = setup([TYPED, LINKED, { ...moved, claudeTmux: { host: 'elsewhere' } }], { ...pc, holdDialogs: /^Not/ });
  await settled();

  assert.deepEqual(w.terminals.map((one) => [one.name, one.shown, one.location, one.transient]), [[T('api-work'), 0, 1, true], [T('web-work'), 0, 1, true]]);
  assert.deepEqual([ours(typed(w)[0], 'api-work', 'root@dev-server'), ours(typed(w)[1], 'web-work', 'deploy@prod.example')], [true, true]);
  assert.deepEqual(w.infos, ['Not opened again: claude sessions / moved — its command changed since it was opened.']);
});

// ---- a new terminal on macOS -------------------------------------------------------------------------------------------

/** A Mac whose shells do not report by themselves: the test says when one is ready. */
function mac(t: TestContext, o: FolderWorldOptions = {}): { w: FolderWorld; ready: () => void; wait: () => Promise<void> } {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor;
  Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
  t.after(() => Object.defineProperty(process, 'platform', platform));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { w } = setup([TYPED], { integration: 'absent', holdDialogs: /has not said that it is ready/, ...o });
  const listeners = new Set<(event: unknown) => void>();
  (w.vscode.window as Record<string, unknown>).onDidChangeTerminalShellIntegration = (listener: (event: unknown) => void) => {
    listeners.add(listener);
    return { dispose: () => listeners.delete(listener) };
  };
  const ready = (): void => [...listeners].forEach((listener) => listener({ terminal: w.live[T('api-work')] }));
  const wait = async (): Promise<void> => {
    t.mock.timers.tick(10_000);
    await settled();
  };
  return { w, ready, wait };
}

test('on macOS the long line waits until the shell of a new terminal is ready, and is typed once', async (t) => {
  const { w, ready, wait } = mac(t);
  await w.arrow('api-work');
  assert.deepEqual(typed(w), []);
  ready();
  ready();
  await wait();
  assert.equal(typed(w).length, 1);
  assert.deepEqual(w.held, []);
});

test('on macOS a shell that says nothing for ten seconds gets the line from the notice, unless its tab is closed by then', async (t) => {
  const { w, ready, wait } = mac(t);
  await w.arrow('api-work');
  await wait();
  ready();
  assert.deepEqual([typed(w), w.held.map((dialog) => dialog.buttons)], [[], [['Type It Now']]]);
  w.held[0].answer('Type It Now');
  await settled();
  assert.equal(typed(w).length, 1);

  w.exit(w.live[T('api-work')]);
  await w.arrow('api-work');
  await wait();
  w.exit(w.live[T('api-work')]);
  w.held[1].answer('Type It Now');
  await settled();
  assert.equal(typed(w).length, 1, 'nothing into a closed tab');
});

// ---- the line for each local shell, and the copy ------------------------------------------------------------------------

function lineOf(...given: Parameters<typeof typedLine>): string {
  const line = typedLine(...given);
  assert.equal(line.kind, 'typed', JSON.stringify(line));
  return (line as { line: string }).line;
}

const lookup = (id: string): TreeNode | undefined => SERVERS.find((node) => node.id === id);

test('the line is one word for ssh in PowerShell 5.1 and in bash, the viewer shows its facts, and Copy Command copies it whole', () => {
  const plan = planLaunch(TYPED, sshLinkOf(TYPED, lookup), { stayOpen: true }) as RemotePlan;
  const script = /-c '(.*)'$/.exec(plan.remoteCommand)?.[1] as string;
  const prepared = { entity: plan.ssh, options: { program: 'ssh' }, prefix: undefined, acceptNew: false };
  const windows = lineOf(plan, { ...prepared, platform: 'win32' }, { shellPath: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', family: 'powershell' });
  const linux = lineOf(plan, { ...prepared, platform: 'linux' }, { shellPath: '/bin/bash', family: 'posix' });

  assert.ok(windows.endsWith(` 'tmux new-session -A -s api-work -- /bin/sh -c ''${script}'''`), windows);
  const inBash = ` -t -- root@dev-server 'tmux new-session -A -s api-work -- /bin/sh -c '"'"'${script}'"'"''`;
  assert.ok(linux.endsWith(inBash), linux);
  const copied = (platform: NodeJS.Platform, entry = TYPED) => copiedLineOf(entry, lookup, platform) as Extract<CopiedLine, { kind: 'linked' }>;
  const copy = copied('linux');
  assert.deepEqual([copy.line, copied('win32').line], [`ssh${inBash}`, windows], 'the copy is for the shell of this system');
  assert.ok(copied('linux', keeps('api-work', { host: 'a$HOME@dev-server' })).line.includes(" -- 'a$HOME@dev-server' "), 'a login with a dollar sign stays whole');
  const viewed = claudeRowsHtml(TYPED, copy);
  assert.deepEqual([...viewed.matchAll(/<label>([^<]*)<.*?value="([^"]*)"/g)].map(([, label, value]) => `${label}: ${value}`), ['Server: root@dev-server', 'Session: api-work', 'Folder: /srv/app']);
  assert.ok(!viewed.includes('new-session') && viewed.includes('Copy Command'), 'the viewer shows the facts and a button, not the line');
});

