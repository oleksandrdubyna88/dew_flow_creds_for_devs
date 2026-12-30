'use strict';
// A window of its own process, for the legs of the road rig that end one (`dbRoadLeftovers.cjs`): its env files and containers carry THIS process's number, and `SIGKILL` leaves them as a crash
// does. The first line of standard input is what to do, as JSON; a later line `cancel` ends the request and `close` ends the window. Each answer is one JSON line. The password comes by standard input.
//
//   { do: 'ask', at, call }        runs one query of `dbRoadProduct.cjs`'s window and answers `{ result }`
//   { do: 'hold', storageDir }     writes one env file with the product's own writer, answers `{ file }`, and stays
//   { do: 'sweep', storageDir, runtime }   the product's two sweeps, as a new window runs them
const readline = require('node:readline');
const { product, openWindow } = require('./dbRoadProduct.cjs');

const say = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

const WORK = {
  async ask({ at, call }, orders) {
    const window = await openWindow(at);
    const request = new AbortController();
    orders.cancel = () => request.abort();
    orders.close = () => window.close();
    say({ started: true });
    const result = await window.ask({ ...call, signal: request.signal });
    say({ result: { ...result, told: undefined, slotsBack: window.slotsBack() } });
  },
  async hold({ storageDir, word }) {
    say({ file: product().writeEnvFile(storageDir, { PGPASSWORD: word }).path });
    await new Promise(() => undefined);
  },
  async sweep({ storageDir, runtime }) {
    const notes = [];
    const files = product().sweepEnvFiles(storageDir);
    const containers = await product().sweepContainers(runtime, (line) => notes.push(line));
    say({ files, containers, notes });
  },
};

const orders = { cancel: () => undefined, close: () => undefined };
const lines = readline.createInterface({ input: process.stdin });
lines.once('line', (first) => {
  lines.on('line', (order) => orders[order]?.());
  const task = JSON.parse(first);
  WORK[task.do](task, orders).then(() => process.stdout.write('', () => process.exit(0)), (error) => {
    say({ failed: String(error?.stack ?? error) });
    process.stdout.write('', () => process.exit(1));
  });
});
