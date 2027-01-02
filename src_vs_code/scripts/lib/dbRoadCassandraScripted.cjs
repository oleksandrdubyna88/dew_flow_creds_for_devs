'use strict';
// A Cassandra of a few lines for `bridged-mongo-windows-itest.cjs`, where a real one would take a JVM and a gigabyte inside WSL: it says what it is, asks for a user and a password, and answers every
// statement with the bytes that a real server sent for a table of every type (`src/test/cassandraFrames.ts`). Real servers are asked by `bridged-db-road-itest.cjs cassandra`.
//
//   node dbRoadCassandraScripted.cjs <port>        (the password of `road` is the first line of standard input)
//
// Standard output has a line for each login, with the user's name.
const net = require('node:net');
const path = require('node:path');
const readline = require('node:readline');
const { EVERY_TYPE } = require(path.join(__dirname, '..', '..', 'out', 'test', 'cassandraFrames.js'));

const HEADER = 9;
const [ERROR, STARTUP, AUTHENTICATE, OPTIONS, SUPPORTED, QUERY, RESULT, LOGIN, LOGGED_IN] = [0x00, 0x01, 0x03, 0x05, 0x06, 0x07, 0x08, 0x0f, 0x10];

const int = (count) => {
  const bytes = Buffer.alloc(4);
  bytes.writeInt32BE(count);
  return bytes;
};
const text = (value) => Buffer.concat([int(Buffer.byteLength(value)).subarray(2), Buffer.from(value)]);
const count = (n) => int(n).subarray(2);
const fault = (code, said) => [ERROR, int(code), text(said)];
const SET_KEYSPACE = 3;

/** What one connection is answered: `[the kind of the answer, its body...]`. */
function conversation(word) {
  let isIn = false;
  return new Map([
    [OPTIONS, () => [SUPPORTED, count(1), text('CQL_VERSION'), count(1), text('3.4.7')]],
    [STARTUP, () => [AUTHENTICATE, text('org.apache.cassandra.auth.PasswordAuthenticator')]],
    [LOGIN, (body) => {
      const [, user, password] = body.toString('utf8', 4).split('\0');
      isIn = user === 'road' && password === word;
      console.log(`login of ${user}: ${isIn ? 'good' : 'refused'}`);
      return isIn ? [LOGGED_IN, int(-1)] : fault(0x0100, `Provided username ${user} and/or password are incorrect`);
    }],
    [QUERY, (body) => {
      if (!isIn) {
        return fault(0x000a, 'a statement before the login');
      }
      return body.toString('utf8', 4).startsWith('USE ') ? [RESULT, int(SET_KEYSPACE), text('rig')] : [RESULT, EVERY_TYPE.subarray(HEADER)];
    }],
  ]);
}

/** A greeting of TLS ends the connection at once, as at a real server without TLS. */
function serve(socket, word) {
  const answers = conversation(word);
  let held = Buffer.alloc(0);
  socket.on('error', () => undefined);
  socket.on('data', (chunk) => {
    held = Buffer.concat([held, chunk]);
    if (held[0] !== 0x04) {
      socket.destroy();
      return;
    }
    while (held.length >= HEADER && held.length >= HEADER + held.readInt32BE(5)) {
      const end = HEADER + held.readInt32BE(5);
      const answer = answers.get(held[4]);
      const [op, ...parts] = typeof answer === 'function' ? answer(held.subarray(HEADER, end)) : fault(0x000a, 'not in the script');
      const body = Buffer.concat(parts);
      socket.write(Buffer.concat([Buffer.from([0x84, 0]), held.subarray(2, 4), Buffer.from([op]), int(body.length), body]));
      held = held.subarray(end);
    }
  });
}

readline.createInterface({ input: process.stdin }).once('line', (word) => {
  net.createServer((socket) => serve(socket, word)).listen(Number(process.argv[2]), '127.0.0.1');
});
