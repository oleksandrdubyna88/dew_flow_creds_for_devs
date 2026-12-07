import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import type { TestContext } from 'node:test';
import { BRIDGED_ENV_BLANKED_WINDOWS, BRIDGED_ENV_POSIX, BRIDGED_ENV_WINDOWS } from '../bridgedSshEnv';
import { LinksOptions, LinksWorld, linksWorld } from './bridgeLinksWorld';
import { Door, WallOptions, WallWorld, send, wallWorld } from './bridgeWallWorld';

/** What the bridge-links tests share (`bridgeLinks.test.ts`, `bridgeLinksClient.test.ts`): the ask, the two worlds run together, and the allow-listed names. */

/** The names `bridgedSshEnv` ASKS FOR from this process, per platform: those it holds (on win32 under any letter case), and on win32 the three blanked ones, whatever it holds. */
export function allowListedNames(): string[] {
  const names: readonly string[] = process.platform === 'win32' ? BRIDGED_ENV_WINDOWS : BRIDGED_ENV_POSIX;
  const keys = Object.keys(process.env);
  const held = names.filter((name) => keys.some((key) => (process.platform === 'win32' ? key.toUpperCase() === name : key === name)));
  return process.platform === 'win32' ? [...held, ...BRIDGED_ENV_BLANKED_WINDOWS] : held;
}

export const notified = (line: string): string => `prod: ${line} (a Remote Bridge was told only that it could not be used)`;

export const ASK = { path: '/v1/mcp/use/exec', body: { entry: 'e1', command: 'id' } };

export interface Ran {
  readonly lw: LinksWorld;
  readonly ww: WallWorld;
}

/** A links world and the wall world that runs its action for real; both are torn down whatever `scenario` did. */
export async function both(links: LinksOptions, wall: WallOptions, scenario: (r: Ran) => Promise<void>): Promise<void> {
  const lw = await linksWorld(links);
  const ww = await wallWorld({ ...wall, exec: lw.exec });
  try {
    await scenario({ lw, ww });
  } finally {
    ww.dispose();
    lw.cleanup();
  }
}

export const body = (door: Door, ww: WallWorld): ReturnType<typeof send> => send(door, ASK).then((reply) => reply, () => assert.fail(`no answer through ${ww.main}`));

/**
 * `text` (a generated ssh_config) without the random names of this world's two owned folders.
 *
 * <p>The folders are `testsToDelete-<owner>-creds-<what>-<six characters of [A-Za-z0-9]>`: the six are drawn at random, so they read `j1`
 * about once in four hundred worlds (`hk1`, a length-three string, far less often). A search for an entry id in a text that holds
 * these paths has to look past them, or it fails once in a while for a reason that is not a leak (CI run 47531709350).
 * The NAME of the folder is taken out, not the whole path, so that the folder's place stays visible and the cut does not depend
 * on which separator the platform wrote.</p>
 */
export function withoutOwnedNames(text: string, lw: LinksWorld): string {
  return [lw.storageDir, lw.home].map((dir) => path.basename(dir)).reduce((rest, name) => rest.split(name).join('<owned>'), text);
}

/**
 * Make every random id of an owned folder read `wanted` from now to the end of the test: the six characters are drawn from
 * `crypto.randomBytes(12)` over the 62 letters and digits of the shared helper (a-z are 0-25, A-Z 26-51, 0-9 52-61), so the draw is
 * the bytes of the wanted characters. Only the draw of that length is replaced, and it is put back by the test's own mock context.
 */
export function forceFolderIds(t: TestContext, wanted: string): void {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  assert.match(wanted, /^[A-Za-z0-9]{6}$/, 'a draw is six characters of the helper\'s alphabet');
  const bytes = Buffer.from([...wanted].map((character) => alphabet.indexOf(character)));
  const nodeCrypto = require('node:crypto') as typeof import('node:crypto');
  const real = nodeCrypto.randomBytes as (size: number) => Buffer;
  t.mock.method(nodeCrypto, 'randomBytes', (size: number): Buffer => (size === bytes.length * 2 ? Buffer.concat([bytes, bytes]) : real(size)));
  const sync = (): void => (require('node:module') as typeof import('node:module')).syncBuiltinESMExports();
  sync();
  t.after(() => {
    t.mock.restoreAll();
    sync(); // the shared helper reads `crypto.randomBytes` through the ES namespace, which keeps the mock until it is synced back
  });
}

/** Which of `names` (entry ids and names) the text of `text` holds, once the random names of this world's folders are out of it. */
export const entryNamesIn = (text: string, lw: LinksWorld, names: readonly string[]): string[] => names.filter((name) => withoutOwnedNames(text, lw).includes(name));
