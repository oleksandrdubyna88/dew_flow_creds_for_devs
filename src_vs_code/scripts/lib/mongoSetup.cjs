'use strict';
// Makes the users and the documents of one MongoDB that asks for no login yet (`mongoInWsl.sh`), with the product's own connection from `out/`: MongoDB's archive has no shell in it.
// `node mongoSetup.cjs <port>`; the password is the first line of standard input.
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const OUT = path.join(__dirname, '..', '..', 'out');
const { DbLink } = require(path.join(OUT, 'dbLink.js'));
const { MongoLink } = require(path.join(OUT, 'mongoWire.js'));
const { Long } = require('bson');

async function main() {
  const [word] = fs.readFileSync(0, 'utf8').split('\n');
  const socket = net.connect(Number(process.argv[2]), '127.0.0.1');
  try {
    await fill(socket, word);
  } finally {
    socket.destroy(); // an open one would keep this program from ending, a failure included
  }
}

async function fill(socket, word) {
  const mongo = new MongoLink(new DbLink(socket));
  const commands = [
    { createUser: 'road', pwd: word, roles: ['readWrite'] }, { createUser: 'by_sha1', pwd: word, roles: ['read'], mechanisms: ['SCRAM-SHA-1'] },
    { insert: 'c', documents: [1, 2, 3].map((n) => ({ _id: n, big: Long.fromString('9007199254740993') })) },
  ];
  for (const command of commands) {
    const answer = await mongo.ask({ ...command, $db: 'rig' });
    if (answer.ok !== 1) {
      throw new Error(`${Object.keys(command)[0]}: ${answer.errmsg}`);
    }
  }
}

main().catch((error) => {
  console.error(String(error));
  process.exitCode = 1;
});
