/**
 * PW1 (the E1.6 spec §S6.14 Y0; the parent's §7 probe table): what the bridged environment does on a real Windows image. The `runner-windows`
 * job of `ci-extension.yml` runs this file in a step of its own; off `win32` every case is skipped by name.
 *
 * A probe is a RECORD. Each case prints the line the lead pastes into §S6.13 (every line starts `PW1 <case>`) BEFORE it asserts, so a red case
 * still says what it saw. A client that is not on the image is a case skipped by the name "not measured", never a pass.
 *
 * <p>Every child here starts the way a bridged one does: `shell: false`, `windowsHide: true`, and the `env` object `bridgedSshEnv(process.env,
 * 'win32')` answers. WN3 starts its child through `runBounded`, the production spawner.</p>
 */
import * as assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { BRIDGED_ENV_BLANKED_WINDOWS, BRIDGED_ENV_RUNTIME_ADDED_WINDOWS, BRIDGED_ENV_WINDOWS, bridgedSshEnv } from '../bridgedSshEnv';
import { runBounded } from '../sshExecRunner';

const SKIPPED_OFF_WINDOWS = process.platform === 'win32' ? false : 'skipped: PW1 observes Windows (ssh.exe, the runtime\'s environment, the database clients) and runs on windows-latest only';
const BOUND_MS = 30_000;
const CLIPPED = 400;

/** The environment of a bridged child, as the module builds it today. */
const requested = (): NodeJS.ProcessEnv => bridgedSshEnv(process.env, 'win32');

const clip = (text: string): string => JSON.stringify(text.length > CLIPPED ? `${text.slice(0, CLIPPED)}...` : text);

/** The child of WN3: it prints each name of its own environment with whether the value is empty, as JSON, and nothing of any value. */
const NAMES_CHILD = 'process.stdout.write(JSON.stringify(Object.entries(process.env).map(([name, value]) => [name, value === ""])))';
/** What WN3 puts into the TEST process: neither may reach the child, in any letter case. */
const PARENT_ONLY = ['BRIDGE_TEST_SECRET', 'SSH_AUTH_SOCK'] as const;

/** The names of the child's environment and whether each holds an empty value, read from what the child printed. */
function namesOf(printed: string): Array<[string, boolean]> {
  return JSON.parse(printed) as Array<[string, boolean]>;
}

/** Whether `wanted` (upper case) is printed with an empty value: `true`, `false`, or `absent` when the child has no such name. */
function emptinessOf(names: Array<[string, boolean]>, wanted: string): string {
  const found = names.find(([name]) => name.toUpperCase() === wanted);
  return found === undefined ? 'absent' : String(found[1]);
}

/** Runs `body` with `PARENT_ONLY` set in this process, and puts the process's own environment back. */
async function withParentOnlyNames<T>(body: () => Promise<T>): Promise<T> {
  const before = PARENT_ONLY.map((name): [string, string | undefined] => [name, process.env[name]]);
  for (const name of PARENT_ONLY) {
    process.env[name] = `${name}-of-the-test-process`;
  }
  try {
    return await body();
  } finally {
    for (const [name, value] of before) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
}

/** Every name of `names` that is in none of `known` (compared in upper case). */
const outsideOf = (names: Array<[string, boolean]>, known: readonly string[]): string[] => names.map(([name]) => name).filter((name) => !known.includes(name.toUpperCase()));

test('WN3: a child of node started by runBounded under the requested environment prints no parent-only name, only names of the lists, and the three blanked names empty', { skip: SKIPPED_OFF_WINDOWS }, async (t: TestContext) => {
  // Through the production spawner (`runBounded`, Y2), so the runner's own pass-through is observed and not only the request.
  const answer = await withParentOnlyNames(() => runBounded(process.execPath, ['-e', NAMES_CHILD], false, { env: requested(), timeoutMs: BOUND_MS }));
  assert.equal(answer.exitCode, 0, `the child of node did not run: exit ${answer.exitCode}; stderr ${clip(answer.stderr)}`);
  const names = namesOf(answer.stdout);
  const upper = names.map(([name]) => name.toUpperCase());
  const known: readonly string[] = [...BRIDGED_ENV_WINDOWS, ...BRIDGED_ENV_BLANKED_WINDOWS, ...BRIDGED_ENV_RUNTIME_ADDED_WINDOWS];

  t.diagnostic(`PW1 WN3 the child printed ${names.length} names: ${names.map(([name, empty]) => (empty ? `${name}=""` : name)).join(', ')}`);
  t.diagnostic(`PW1 WN3 names the runtime added beside the seven: ${outsideOf(names, BRIDGED_ENV_WINDOWS).join(', ')}`);
  for (const name of PARENT_ONLY) {
    assert.equal(upper.includes(name), false, `${name} reached the child, in some letter case`);
  }
  assert.deepEqual(outsideOf(names, known), [], 'every printed name is one of the seven, the three blanked or the runtime\'s eleven');
  for (const name of BRIDGED_ENV_BLANKED_WINDOWS) {
    assert.equal(emptinessOf(names, name), 'true', `${name} is printed, with an empty value (Q14)`);
  }
});

