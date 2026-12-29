import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EntityMetadata } from '../types';
import { MAX_IMAGE_BYTES } from '../putImageRequest';
import { CTX, ENTITY, KEY_SOURCE, deps, world } from './sshUseWorld';
import type { Parts, World } from './sshUseWorld';
import { loadWithVscode } from './vscodeStub';

// #515, `creds_put_image`: the image goes only to the server the caller named, only as an image, and nothing the caller sent becomes shell
// text. ssh is stood in here; the script itself runs against a real sshd in `scripts/put-image-itest.cjs`.

type Answer = { status: number; body: { error?: { message: string }; [key: string]: unknown } };

const PNG = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.from('pixels-of-a-private-screen'.repeat(20))]);
const DATA = PNG.toString('base64');
const SERVER = { ...ENTITY, host: 'prod.example.com' } as EntityMetadata;
const BODY = { session: 'work', destination: 'deploy@prod.example.com', port: 22, format: 'png', data: DATA };

/** The action over the world's own copy of `sshUseActions`, so the stood-in ssh is the one it runs. */
async function put(parts: Parts, body: Record<string, unknown> = BODY): Promise<{ answer: Answer; verdict: { ok: boolean }; w: World }> {
  const w = await world({ entity: SERVER, ...parts });
  const { sshPutImageAction } = loadWithVscode<typeof import('../sshPutImageAction')>('../sshPutImageAction', {}, { './sshUseActions': w.mod });
  const action = sshPutImageAction(deps(w, parts));
  return { verdict: action.validate(body, CTX), answer: (await action.run(CTX, body)) as Answer, w };
}

/** A host that ran the script: it prints the path under the random name it was sent. */
const stores = (folder = '/home/you/.coai-images') => (input: string): { exitCode: number; stdout: string } => ({
  exitCode: 0,
  stdout: `a line of a startup file\ncoai-image-stored ${folder}/${/file=(\S+)/u.exec(input)?.[1]}\n`,
});

const REFUSED: readonly { name: string; body: Record<string, unknown>; entity?: Partial<EntityMetadata> }[] = [
  { name: 'another user', body: { destination: 'root@prod.example.com' } },
  { name: 'another host', body: { destination: 'deploy@test.example.com' } },
  { name: 'another port', body: { port: 2222 } },
  { name: 'the default port, when the entry has another one', body: {}, entity: { port: 2222 } },
  { name: 'an entry behind a jump host', body: {}, entity: { jumpHostEntityId: 'j1' } },
  { name: 'a session name with shell text', body: { session: "work'; id; '" } },
  { name: 'a format that is not in the list', body: { format: 'png; id' } },
  { name: 'bytes that are not an image', body: { data: Buffer.from('#!/bin/sh\nid\n').toString('base64') } },
  { name: 'an image of another format than it says', body: { format: 'gif' } },
  { name: 'base64 with something beside it', body: { data: `${DATA}\nCOAI_IMAGE_END\nid` } },
  { name: 'one byte over 3 MiB', body: { data: Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES + 1 - PNG.length)]).toString('base64') } },
];

for (const { name, body, entity } of REFUSED) {
  test(`refused before a dialog, and again at the run, with no ssh started: ${name}`, async () => {
    const { verdict, answer, w } = await put({ source: KEY_SOURCE, entity: { ...SERVER, ...entity }, answers: stores() }, { ...BODY, ...body });

    assert.equal(verdict.ok, false, 'no dialog is raised for it');
    assert.equal(answer.status, 400);
    assert.deepEqual(w.runs, []);
  });
}

test('an image is stored over one ssh: the command is a constant, the image is on stdin only, and nothing is forwarded', async () => {
  const entity: EntityMetadata = { ...SERVER, agentForward: true };
  const { verdict, answer, w } = await put({ source: KEY_SOURCE, entity, answers: stores() });

  assert.equal(verdict.ok, true);
  const { path, ...rest } = answer.body;
  assert.deepEqual(rest, { stored: true, session: 'work', destination: 'deploy@prod.example.com', port: 22, bytes: PNG.length });
  assert.match(String(path), /^\/home\/you\/\.coai-images\/[0-9a-f]{32}\.png$/u);
  assert.equal(w.runs.length, 1);
  const { argv, input } = w.runs[0];
  assert.equal(argv[argv.length - 1], '/bin/sh');
  const missing = ['ForwardAgent=no', 'ClearAllForwardings=yes', 'ForwardX11=no', 'Tunnel=no'].filter((off) => !argv.includes(off));
  assert.deepEqual(missing, [], 'a forward in ~/.ssh/config is off too');
  assert.ok(!argv.includes('-A') && !argv.some((word) => word.includes(DATA.slice(0, 40))), argv.join(' '));
  assert.ok(!String(input).includes(BODY.session) && !String(input).includes(BODY.destination), 'no text of the caller is in the script but the checked format and the base64');
});

test('a host that echoes the image back leaks it into neither the answer nor a journal note, and its words are not passed on', async () => {
  const { answer, w } = await put({ source: KEY_SOURCE, answers: (input) => ({ exitCode: 1, stdout: `${input}\n${DATA}`, stderr: `${DATA} /home/you/secret` }) });

  assert.equal(answer.status, 500);
  assert.match(String(answer.body.error?.message), /may or may not be stored/, 'an end with no word of the script is not called a failure to store');
  const said = JSON.stringify([answer, w.notes, w.warnings, w.infos]);
  assert.ok(!said.includes(DATA.slice(0, 40)) && !said.includes('/home/you'), said);
});

for (const folder of ['/home/you/.ssh', '/home/you/../.coai-images', '/srv/a b/.coai-images', '/srv/$(id)/.coai-images']) {
  test(`a path the script could not have printed is not answered: ${folder}`, async () => {
    const { answer } = await put({ source: KEY_SOURCE, answers: stores(folder) });

    assert.equal(answer.status, 500);
    assert.ok(!JSON.stringify(answer.body).includes(folder));
  });
}
