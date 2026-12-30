'use strict';
// The container tool of the road rig (`bridged-db-road-itest.cjs`): Docker on a Linux CI runner. Every call is asynchronous, so the servers start side by side. A container, an image and a
// network carry an owned name (`lib/leftovers.cjs`) and the owner label, and the scope removes each by that exact name on every way out.
const { spawn } = require('node:child_process');
const owned = require('./leftovers.cjs');

const wait = (ms) => new Promise((resolve) => {
  setTimeout(resolve, ms);
});

/** Asks `ready` until it answers something true or `ms` pass: that answer, or `undefined`. */
async function until(ready, ms, step = 250) {
  const end = Date.now() + ms;
  for (;;) {
    const answer = await ready();
    if (answer) {
      return answer;
    }
    if (Date.now() >= end) {
      return undefined;
    }
    await wait(step);
  }
}

/** A tool's text: some builds put a NUL or a carriage return into what `exec` prints. */
const cleaned = (chunks) => Buffer.concat(chunks).toString('utf8').replaceAll(/[\0\r]/g, '');

/** One child run to its end, bounded: `{ code, out, err }`. Never rejects. */
function finished(exe, args, { input, ms = 120_000, env = process.env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(exe, args, { env, windowsHide: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] }); // NOSONAR: the rig's own tool, no shell
    const out = [];
    const err = [];
    const timer = setTimeout(() => {
      err.push(Buffer.from(`[no answer in ${ms} ms]`));
      child.kill('SIGKILL');
    }, ms);
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.on('error', (error) => err.push(Buffer.from(String(error))));
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out: cleaned(out), err: cleaned(err) });
    });
    if (input !== undefined) {
      child.stdin.on('error', () => undefined);
      child.stdin.end(input);
    }
  });
}

/** `exe` is the tool's program; `nameOf` gives the names (an owned name, unless a person runs the rig by hand under names of their own). */
function toolOf({ exe = 'docker', nameOf = owned.ownedName } = {}) {
  const label = ['--label', `testsToDelete.owner=${owned.formatOwner(owned.thisOwner())}`];
  const call = (args, options) => finished(exe, args, options);
  const must = async (args, options) => {
    const answer = await call(args, options);
    if (answer.code !== 0) {
      throw new Error(`rig: ${args.slice(0, 2).join(' ')} ended with ${answer.code}: ${`${answer.err} ${answer.out}`.trim().slice(-600)}`);
    }
    return answer.out.trim();
  };
  return {
    exe, call, must, label, nameOf,
    /** Starts a container in the background; the scope removes it. Answers its name. `env` goes by name, so no value is in an argument; the time is for a pull too. */
    async start(scope, what, { args, env = {} }, image, command = []) {
      const name = nameOf(`dbroad-${what}`);
      scope.after(() => call(['rm', '-f', name], { ms: 60_000 }));
      await must(['run', '-d', '--name', name, ...label, ...Object.keys(env).flatMap((one) => ['-e', one]), ...args, image, ...command], { ms: 300_000, env: { ...process.env, ...env } });
      return name;
    },
    exec: (name, command, options = {}) => call(['exec', ...(options.input === undefined ? [] : ['-i']), ...(options.user === undefined ? [] : ['--user', options.user]), name, ...command], options),
    /** Everything the container's own process wrote. */
    async logs(name) {
      const answer = await call(['logs', name], { ms: 30_000 });
      return `${answer.out}\n${answer.err}`;
    },
  };
}

module.exports = { toolOf, finished, until, wait };
