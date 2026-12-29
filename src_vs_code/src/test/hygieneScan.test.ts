import * as assert from 'node:assert/strict';
import * as os from 'node:os';
import { after, test } from 'node:test';
import { configStub, loadWithVscode } from './vscodeStub';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

/**
 * Gathering what the health report weighs (audit A3).
 *
 * <p>`hygiene.ts` does the judging and is pure, so it is tested there. This half READS — and
 * one of the things it can read is the network. The README promises no network by default, so
 * the breach check is gated twice: a setting the operator turns on, and a modal that states
 * exactly what leaves the machine. Both gates are pinned below, including the case that
 * matters most — the setting on, the modal declined — because a check that ran anyway would
 * break the product's central promise while looking like it had asked.</p>
 *
 * <p>The rest is about not failing the whole scan for one unreadable thing: a missing
 * `~/.ssh`, a file too large to be a key, a `.env` that cannot be opened. Each of those is an
 * ordinary state on somebody's machine, and a report that refuses to render is worth less
 * than one missing a line.</p>
 */

type Scan = typeof import('../hygieneScan');

interface World {
  mod: Scan;
  home: string;
  dialogs: string[];
  answers: (string | undefined)[];
  envFiles: { path: string; content: string }[];
}

function world(options: {
  settings?: Record<string, unknown>;
  answers?: (string | undefined)[];
  envFiles?: { path: string; content: string }[];
}): World {
  const home = ownedDir(scope, 'hyg');
  const w: World = {
    mod: undefined as never,
    home,
    dialogs: [],
    answers: [...(options.answers ?? [])],
    envFiles: options.envFiles ?? [],
  };
  const config = configStub(options.settings ?? {});
  w.mod = loadWithVscode<Scan>(
    '../hygieneScan',
    {
      workspace: {
        getConfiguration: config.workspace.getConfiguration,
        findFiles: (): Promise<{ fsPath: string }[]> =>
          Promise.resolve(w.envFiles.map((f) => ({ fsPath: f.path }))),
        asRelativePath: (uri: { fsPath: string }): string => uri.fsPath,
        fs: {
          readFile: (uri: { fsPath: string }): Promise<Uint8Array> => {
            const found = w.envFiles.find((f) => f.path === uri.fsPath);
            return found === undefined
              ? Promise.reject(new Error('unreadable'))
              : Promise.resolve(Buffer.from(found.content, 'utf8'));
          },
        },
      },
      window: {
        showWarningMessage: (m: string): Promise<string | undefined> => {
          w.dialogs.push(m);
          return Promise.resolve(w.answers.shift());
        },
      },
    },
    { 'node:os': { ...os, homedir: (): string => home } },
  );
  return w;
}




test('the breach check is OFF unless the setting says otherwise — and asks nothing', async () => {
  // The README's "no network by default" is a promise about the product. A dialog appearing
  // here would already be a change of behaviour for someone who never opted in.
  const w = world({ settings: {}, answers: ['Check them'] });
  assert.equal(await w.mod.confirmBreachCheck(3), false);
  assert.deepEqual(w.dialogs, [], 'not even a question');
});

test('with the setting ON it still asks, and DECLINING means no network', async () => {
  // The case that matters most: enabled once, months ago, and this run said no.
  const w = world({ settings: { breachCheck: true }, answers: [undefined] });
  assert.equal(await w.mod.confirmBreachCheck(3), false);
  assert.equal(w.dialogs.length, 1);
});
