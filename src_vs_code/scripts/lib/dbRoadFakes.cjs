'use strict';
// The servers that lie, for the road rig (`bridged-db-road-itest.cjs`): each speaks the start of PostgreSQL, MySQL or SQL Server, shows each connection what the leg says (one certificate to
// the first and another to the second, TLS to one and none to the other, silence, a broken handshake), asks for the password in the way the leg says, and keeps every byte it was sent.
//
// They run in this process, on its loopback, and the bridge's server reaches them through the rig's own `ssh -R` (`dbRoadServers.cjs`), so to the product each is a database at `127.0.0.1` of that server.
//
// A connection's record: `raw`, the bytes as they came off the wire; `opened`, what TLS let this server read; `secured`, whether the client finished the handshake; `login`, whether it began to
// sign in; `nonces`, the numbers this server sent; `proof`, whether a SCRAM proof came.
const net = require('node:net');
const tls = require('node:tls');
const crypto = require('node:crypto');
const { Duplex } = require('node:stream');
const { openedByKey } = require('./dbRoadLeaks.cjs');

const GONE = new Error('the other side closed the connection');

/** Bytes read by count from a stream, each one also given to `keep`. */
function readerOf(stream, keep) {
  let held = Buffer.alloc(0);
  let ended = false;
  let wake = () => undefined;
  const taken = (chunk) => {
    keep(chunk);
    held = Buffer.concat([held, chunk]);
    wake();
  };
  const over = () => {
    ended = true;
    wake();
  };
  stream.on('data', taken);
  ['end', 'close', 'error'].forEach((name) => stream.on(name, over));
  const more = () => new Promise((resolve) => {
    wake = resolve;
  });
  return {
    async take(count) {
      while (held.length < count) {
        if (ended) {
          throw GONE;
        }
        await more();
      }
      const bytes = held.subarray(0, count);
      held = held.subarray(count);
      return bytes;
    },
    /** Whatever is there, waiting for the first byte. */
    async some() {
      while (held.length === 0) {
        if (ended) {
          throw GONE;
        }
        await more();
      }
      const bytes = held;
      held = Buffer.alloc(0);
      return bytes;
    },
  };
}

/** SQL Server carries its TLS handshake inside its own packets, and what follows the handshake bare. */
const TDS_HEAD = 8;
const tdsPacket = (type, body) => {
  const head = Buffer.from([type, 1, 0, 0, 0, 0, 1, 0]);
  head.writeUInt16BE(body.length + TDS_HEAD, 2);
  return Buffer.concat([head, body]);
};
async function readTds(reader) {
  const head = await reader.take(TDS_HEAD);
  return { type: head[0], last: (head[1] & 1) === 1, body: await reader.take(head.readUInt16BE(2) - TDS_HEAD) };
}
const APPLICATION_DATA = 0x17;

const BARE = { next: (reader) => reader.some(), wrap: (chunk) => chunk };
/** A TLS record's head is five bytes, its length in the last two. */
async function tdsNext(reader) {
  const first = await reader.take(1);
  if (first[0] === 0x12) {
    const rest = await reader.take(TDS_HEAD - 1);
    return reader.take(rest.readUInt16BE(1) - TDS_HEAD);
  }
  const head = await reader.take(4);
  return Buffer.concat([first, head, await reader.take(head.readUInt16BE(2))]);
}
const IN_TDS = { next: tdsNext, wrap: (chunk) => (chunk[0] === APPLICATION_DATA ? chunk : tdsPacket(0x12, chunk)) };

/** The server's side of TLS over a connection whose first bytes were already read. Resolves when the client finished the handshake, rejects when it did not. */
function secured(connection, pair, framing) {
  const under = new Duplex({
    read() { /* the loop below pushes */ },
    write(chunk, _encoding, done) {
      connection.socket.write(framing.wrap(chunk), done);
    },
  });
  under.on('error', () => undefined);
  (async () => {
    for (;;) {
      under.push(await framing.next(connection.reader));
    }
  })().catch(() => under.push(null));
  const options = framing === IN_TDS ? { maxVersion: 'TLSv1.2' } : {};
  const server = new tls.TLSSocket(under, { isServer: true, secureContext: tls.createSecureContext({ cert: pair.cert, key: pair.key, ...options }) });
  return new Promise((resolve, reject) => {
    server.on('secure', () => {
      connection.record.secured = true;
      resolve({ socket: server, reader: readerOf(server, (chunk) => connection.record.opened.push(chunk)), record: connection.record });
    });
    ['error', 'close', 'end'].forEach((name) => server.on(name, () => reject(GONE)));
  });
}

/** Breaks a handshake that has begun: the client's hello is read, and it gets bytes that are no TLS. */
async function broken(connection) {
  await connection.reader.some();
  connection.socket.end(Buffer.from('this is not a TLS record'));
  throw GONE;
}

const enter = (connection, how, framing = BARE) => (how.breaks ? broken(connection) : secured(connection, how.tls, framing));

// ---- PostgreSQL ----------------------------------------------------------------------------------------------------------------------

const PG_SSL = 80877103;
const PG_GSS = 80877104;
const pgMessage = (letter, body) => {
  const head = Buffer.alloc(5);
  head.write(letter, 0, 'latin1');
  head.writeUInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
};
const int32 = (value) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};
async function pgAnswer(connection) {
  const head = await connection.reader.take(5);
  return connection.reader.take(head.readUInt32BE(1) - 4);
}

/** The whole of SCRAM up to the client's proof, with one round of hashing, which is what a server that wants to guess would ask for. */
async function pgScram(connection, plus) {
  const names = plus ? 'SCRAM-SHA-256-PLUS\0SCRAM-SHA-256\0\0' : 'SCRAM-SHA-256\0\0';
  connection.socket.write(pgMessage('R', Buffer.concat([int32(10), Buffer.from(names)])));
  const first = (await pgAnswer(connection)).toString('latin1');
  const nonce = /,r=([^,\0]+)/.exec(first)?.[1] ?? '';
  connection.socket.write(pgMessage('R', Buffer.concat([int32(11), Buffer.from(`r=${nonce}rig,s=${Buffer.from('salt-of-the-rig!').toString('base64')},i=1`)])));
  connection.record.proof = /,p=/.test((await pgAnswer(connection)).toString('latin1'));
}

const PG_ASKS = {
  clear: async (connection) => {
    connection.socket.write(pgMessage('R', int32(3)));
    await pgAnswer(connection);
  },
  md5: async (connection) => {
    const salt = crypto.randomBytes(4);
    connection.record.nonces.push(salt);
    connection.socket.write(pgMessage('R', Buffer.concat([int32(5), salt])));
    await pgAnswer(connection);
  },
  scram: (connection) => pgScram(connection, false),
  'scram-plus': (connection) => pgScram(connection, true),
};

/** One request of the start: `undefined` when it was the login itself, else the connection to go on with. */
async function pgRequest(connection, how, code) {
  if (code === PG_GSS || (code === PG_SSL && how.tls === undefined)) {
    connection.socket.write('N');
    return connection;
  }
  connection.socket.write('S');
  return enter(connection, how);
}

async function postgres(start, how) {
  let connection = start;
  for (;;) {
    const head = await connection.reader.take(8);
    const code = head.readUInt32BE(4);
    if (code !== PG_SSL && code !== PG_GSS) {
      await connection.reader.take(head.readUInt32BE(0) - 8);
      break;
    }
    connection = await pgRequest(connection, how, code);
  }
  connection.record.login = true;
  await PG_ASKS[how.asks ?? 'clear'](connection);
  connection.socket.end(pgMessage('E', Buffer.from('SFATAL\0C28P01\0Mthe rig ends here\0\0')));
}

// ---- MySQL ---------------------------------------------------------------------------------------------------------------------------

const MY_SSL = 0x0800;
/** Long password, connect with database, protocol 4.1, transactions, secure connection; plugins; and the wider lengths of the answer. */
const MY_ABLE = 0x0001 | 0x0008 | 0x0200 | 0x2000 | 0x8000 | 0x00080000 | 0x00200000;
const myPacket = (sequence, body) => {
  const head = Buffer.alloc(4);
  head.writeUIntLE(body.length, 0, 3);
  head[3] = sequence;
  return Buffer.concat([head, body]);
};
async function readMy(connection) {
  const head = await connection.reader.take(4);
  return { sequence: head[3], body: await connection.reader.take(head.readUIntLE(0, 3)) };
}
/** The greeting's twenty numbers: no zero byte, as a server's have none. */
const myNonce = () => Buffer.from(crypto.randomBytes(20).map((byte) => (byte % 126) + 1));

function greeting(nonce, plugin, withTls) {
  const able = Buffer.alloc(4);
  able.writeUInt32LE((MY_ABLE | (withTls ? MY_SSL : 0)) >>> 0);
  return Buffer.concat([
    Buffer.from('\x0a8.4.99-rig\0', 'latin1'), Buffer.from([9, 0, 0, 0]), nonce.subarray(0, 8), Buffer.from([0]), able.subarray(0, 2), Buffer.from([45, 2, 0]), able.subarray(2),
    Buffer.from([21]), Buffer.alloc(10), nonce.subarray(8), Buffer.from([0]), Buffer.from(`${plugin}\0`),
  ]);
}

/** Asks for the whole login of `caching_sha2_password`; a client that then asks for this server's RSA key gets it, and what it sends is opened with it. */
async function myFullLogin(connection, sequence, nonce) {
  connection.socket.write(myPacket(sequence + 1, Buffer.from([1, 4])));
  const answer = await readMy(connection);
  if (answer.body.length !== 1 || answer.body[0] !== 2) {
    return;
  }
  connection.record.askedForKey = true;
  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  connection.socket.write(myPacket(answer.sequence + 1, Buffer.concat([Buffer.from([1]), Buffer.from(pair.publicKey)])));
  connection.record.opened.push(openedByKey((await readMy(connection)).body, pair.privateKey, Buffer.concat([nonce, Buffer.from([0])])));
}

async function mySwitch(connection, sequence, plugin, nonce) {
  connection.socket.write(myPacket(sequence + 1, Buffer.concat([Buffer.from([0xfe]), Buffer.from(`${plugin}\0`), nonce, Buffer.from([0])])));
  await readMy(connection);
}
const MY_ASKS = {
  full: myFullLogin,
  clear: (connection, sequence, nonce) => mySwitch(connection, sequence, 'mysql_clear_password', nonce),
};

async function mysql(start, how) {
  let connection = start;
  const nonce = myNonce();
  connection.record.nonces.push(nonce);
  connection.socket.write(myPacket(0, greeting(nonce, 'caching_sha2_password', how.tls !== undefined)));
  let answer = await readMy(connection);
  if (answer.body.length === 32) {
    connection = await enter(connection, how);
    answer = await readMy(connection);
  }
  connection.record.login = true;
  await MY_ASKS[how.asks ?? 'full'](connection, answer.sequence, nonce);
  connection.socket.end();
}

// ---- SQL Server ----------------------------------------------------------------------------------------------------------------------

const ENCRYPT_ON = 1;
const ENCRYPT_NOT_SUPPORTED = 2;
/** The answer to PRELOGIN: a version, and what this server says of encryption. */
const prelogin = (encryption) => Buffer.from([0, 0, 11, 0, 6, 1, 0, 17, 0, 1, 0xff, 16, 0, 0x10, 0, 0, 0, encryption]);

async function mssql(start, how) {
  let connection = start;
  await readTds(connection.reader);
  connection.socket.write(tdsPacket(4, prelogin(how.tls === undefined ? ENCRYPT_NOT_SUPPORTED : ENCRYPT_ON)));
  if (how.tls !== undefined) {
    connection = await enter(connection, how, IN_TDS);
  }
  let packet = await readTds(connection.reader);
  connection.record.login = true;
  while (!packet.last) {
    packet = await readTds(connection.reader);
  }
  connection.socket.end();
}

const SPEAKERS = { postgres, mysql, mssql };

/**
 * A lying server of `type` on this process's loopback. `shows(n)` says how it meets connection `n` (from 0): `{ tls, asks, breaks, silent }`, where `tls` is a `{ cert, key }` pair or nothing and
 * `silent` is `start` (never a byte). Answers `{ port, connections, received() }`.
 */
async function startFake(scope, type, shows) {
  const connections = [];
  const open = new Set();
  const server = net.createServer((socket) => {
    const how = shows(connections.length);
    const record = { raw: [], opened: [], nonces: [], secured: false, login: false, proof: false, askedForKey: false, at: Date.now() };
    connections.push(record);
    open.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => open.delete(socket));
    const reader = readerOf(socket, (chunk) => record.raw.push(chunk));
    if (how.silent !== true) {
      SPEAKERS[type]({ socket, reader, record }, how).catch(() => socket.destroy());
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  scope.after(() => new Promise((resolve) => {
    open.forEach((socket) => socket.destroy());
    server.close(resolve);
  }));
  return {
    type, port: server.address().port, connections,
    received: () => Buffer.concat(connections.flatMap((one) => [...one.raw, ...one.opened])),
    nonces: () => connections.flatMap((one) => one.nonces),
  };
}

/** A plain relay to `target` (`{ host, port }`) that counts its connections and can cut them all at once. */
async function startRelay(scope, target) {
  const open = new Set();
  const relay = { connections: 0, cut: () => open.forEach((socket) => socket.destroy()) };
  const server = net.createServer((socket) => {
    relay.connections += 1;
    const onward = net.connect(target.port, target.host);
    for (const [one, other] of [[socket, onward], [onward, socket]]) {
      open.add(one);
      one.on('error', () => other.destroy());
      one.on('close', () => {
        open.delete(one);
        other.destroy();
      });
      one.pipe(other);
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  scope.after(() => new Promise((resolve) => {
    relay.cut();
    server.close(resolve);
  }));
  return Object.assign(relay, { port: server.address().port });
}

module.exports = { startFake, startRelay };
