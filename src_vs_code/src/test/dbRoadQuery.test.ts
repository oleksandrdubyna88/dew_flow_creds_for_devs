import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';
import { after, test } from 'node:test';
import * as tls from 'node:tls';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import type { DbRoadPerson } from '../bridgedDbRoad';
import { DbCertStore } from '../dbCertStore';
import type { DbRoad } from '../dbRoadCall';
import { type RoadDeps, queryFromServer } from '../dbRoadQuery';
import type { OpenTunnel } from '../sshTunnel';
import type { UseActionContext, UseActionResult } from '../useActions';
import { type MadeCertificate, NO_OPENSSL, SERVER, certificatesIn } from './dbCertWorld';

/**
 * The order of a bridged query from the server (issue #519): a server that is not accepted gets no second tunnel and no client, so no password; the
 * person gets the reason and the agent does not. The database is a real TLS server; the container tool writes down what it was asked.
 */

const scope = cleanupScope();
after(() => scope.close());
const SKIP = { skip: process.platform === 'win32' ? 'the tool is a shell script' : NO_OPENSSL };
const PASSWORD = 'pw-of-the-entry';
const VERDICT = { ok: true, vendor: 'postgresql', version: '16.16', tag: '', file: { program: 'psql', path: '/opt/creds/psql', realPath: '/opt/creds/psql', size: 0, mtimeMs: 0, launcher: false } } as const;

const made = NO_OPENSSL === false && process.platform !== 'win32' ? certificatesIn(scope) : undefined;
const FIRST = made?.('first', '/CN=db', SERVER('DNS:localhost')) as MadeCertificate;
const SECOND = made?.('second', '/CN=db', SERVER('DNS:localhost')) as MadeCertificate;

/** A PostgreSQL up to the end of its TLS handshake, or one with no TLS. */
async function database(shows: MadeCertificate | undefined): Promise<number> {
  const server = net.createServer((socket) => {
    socket.on('error', () => undefined);
    socket.once('data', () => {
      socket.write(shows === undefined ? 'N' : 'S');
      if (shows !== undefined) {
        new tls.TLSSocket(socket, { isServer: true, secureContext: tls.createSecureContext(shows) }).on('error', () => undefined);
      }
    });
  });
  scope.after(() => server.close());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as net.AddressInfo).port;
}

const tunnelTo = (port: number): Awaited<ReturnType<OpenTunnel>> => {
  const stream = net.connect(port, '127.0.0.1');
  stream.on('error', () => undefined);
  const ended = new Promise<{ exitCode: null; stderr: string }>((resolve) => stream.on('close', () => resolve({ exitCode: null, stderr: '' })));
  return { ok: true, tunnel: { stream, ended, close: async () => { stream.destroy(); await ended; } } };
};

type Changed = Parameters<DbRoadPerson['certificateChanged']>[0];

interface World {
  shows: MadeCertificate | undefined;
  accepts: boolean;
  /** The address the dialog named. */
  address?: string;
  readonly certsDir: string;
  readonly changed: Changed[];
  readonly journal: string[];
  /** How many tunnels were opened, and what the container tool was asked for the client, in one call. */
  ask(certs?: DbRoad['certs']): Promise<{ result: UseActionResult; tunnels: number; clients: string[] }>;
}

function world(): World {
  const storageDir = ownedDir(scope, 'road');
  const tool = path.join(storageDir, 'tool');
  const log = path.join(storageDir, 'log');
  fs.writeFileSync(tool, `#!/bin/sh\nprintf '%s ' "$@" | tr '\\n' ' ' >> '${log}'\necho >> '${log}'\n`, { mode: 0o755 });
  const certsDir = path.join(storageDir, 'certs');
  const self: World = {
    shows: FIRST, accepts: true, certsDir, changed: [], journal: [],
    ask: async (certs = new DbCertStore(certsDir)) => {
      fs.writeFileSync(log, '');
      const port = await database(self.shows);
      let tunnels = 0;
      const road: DbRoad = {
        openTunnel: () => { tunnels += 1; return Promise.resolve(tunnelTo(port)); },
        person: { acceptsSelfSigned: () => self.accepts, settingWouldHelp: () => undefined, certificateChanged: (notice) => self.changed.push(notice), passwordInPlain: () => undefined },
        plain: { allowed: () => false, allow: () => undefined },
        certs,
      };
      const deps = {
        storage: { getNode: () => ({ details: { id: 'server', name: 'web' } }) }, storageDir, signal: new AbortController().signal, acquireExecSlot: () => () => undefined,
        note: (line: string) => self.journal.push(line), road, runtime: { tool, image: 'image' },
      } as unknown as RoadDeps;
      const ctx = { accountId: 'a', entityId: 'e', entityName: 'orders', signal: new AbortController().signal, bridge: { accountId: 'b', serverEntityId: 's', serverName: 'web' }, address: self.address } as unknown as UseActionContext;
      const result = await queryFromServer(deps, ctx, { dbType: 'postgres', stored: `postgresql://app:${PASSWORD}@localhost:5432/x`, query: 'select 1', verdict: VERDICT });
      return { result, tunnels, clients: fs.readFileSync(log, 'utf8').split('\n').filter((line) => line.includes('/opt/creds/psql')) };
    },
  };
  return self;
}

/** Refused before the second tunnel, with no client and nothing but the general sentence for the agent. */
async function refusedWithNothingSent(w: World, certs?: DbRoad['certs']): Promise<void> {
  const { result, tunnels, clients } = await w.ask(certs);
  assert.equal(tunnels, 1, 'the certificate was read, and no second tunnel was opened');
  assert.deepEqual(clients, []);
  assert.notEqual(result.status, 200);
  assert.doesNotMatch(JSON.stringify(result.body), /certificate|TLS|5432|setting/i);
  assert.ok(w.journal.length > 0 && !w.journal.join('\n').includes(PASSWORD));
}

test('a_server_that_is_not_accepted_gets_no_client_and_the_agent_no_reason', SKIP, async () => {
  const off = world();
  off.accepts = false;
  await refusedWithNothingSent(off);

  const changed = world();
  assert.equal((await changed.ask()).result.status, 200);
  changed.shows = SECOND;
  await refusedWithNothingSent(changed);
  changed.shows = undefined;
  await refusedWithNothingSent(changed);
});

test('the_client_is_held_to_the_certificate_that_was_judged_and_a_changed_one_waits_for_the_person', SKIP, async () => {
  const w = world();
  const first = await w.ask();
  assert.equal(first.tunnels, 2);
  assert.equal(first.clients.length, 1);
  assert.match(first.clients[0], /sslmode='verify-full' sslrootcert='\/tmp\/anchor\.pem'/);
  assert.ok(!first.clients[0].includes(PASSWORD));

  w.shows = SECOND;
  await refusedWithNothingSent(w);
  w.changed[0].trust();
  assert.equal((await w.ask()).result.status, 200);
});

test('an_entry_edited_while_its_question_was_open_opens_no_tunnel_to_the_address_nobody_allowed', SKIP, async () => {
  const w = world();
  w.address = 'localhost:5433';
  const { result, tunnels } = await w.ask();
  assert.deepEqual([result.status === 200, tunnels], [false, 0]);
  assert.doesNotMatch(JSON.stringify(result.body), /543|address/);
  assert.match(w.journal.join('\n'), /localhost:5432.*not the one the question named \(localhost:5433\)/);
  w.address = 'localhost:5432';
  assert.equal((await w.ask()).result.status, 200);
});

test('a_server_that_showed_a_public_certificate_before_is_not_met_anew_with_a_self_signed_one', SKIP, async () => {
  const w = world();
  await refusedWithNothingSent(w, { remembered: () => 'public', remember: () => 'kept', trust: () => undefined, trustedByPerson: () => undefined });
  assert.equal(w.changed.length, 1, 'the person is asked');
  assert.equal(w.changed[0].remembered, 'public');
});

test('a_damaged_record_and_a_record_another_window_made_meanwhile_refuse_the_server', SKIP, async () => {
  const damaged = world();
  assert.equal((await damaged.ask()).result.status, 200);
  const [record] = fs.readdirSync(damaged.certsDir);
  fs.writeFileSync(path.join(damaged.certsDir, record), '{');
  await refusedWithNothingSent(damaged);

  await refusedWithNothingSent(world(), { remembered: () => undefined, remember: () => 'other', trust: () => undefined, trustedByPerson: () => undefined });
});
