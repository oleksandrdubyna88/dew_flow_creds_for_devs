import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { REFERENCE_ON_SERVER, SCRIPT_HAS_NO_RUNS_ON, VARIABLES_ON_SERVER, decideRunSite } from '../runSite';

/**
 * §4.6's table, row by row (change 11.1, S4): where a stored command or script an agent asks for through a Remote Bridge runs. Each row is
 * written out here, not derived from the code, so a row that moves is a red line a reviewer reads.
 */

const NAME = 'vpn-up';
const row = (terminalOs: string | undefined, hasReferences: boolean, injectsVariables: boolean, shape: 'command' | 'script' = 'command') =>
  decideRunSite({ entityName: NAME, shape, terminalOs, hasReferences, injectsVariables });

test('RS1: no reference, "Runs on" not set or Linux: the server', () => {
  assert.deepEqual(row(undefined, false, false), { kind: 'server' });
  assert.deepEqual(row('', false, false), { kind: 'server' }, 'an empty "Runs on" is "not set"');
  assert.deepEqual(row('linux', false, false), { kind: 'server' });
});

test('RS2: "Runs on" Windows: this computer, with or without references, with or without variables', () => {
  for (const hasReferences of [false, true]) {
    for (const injectsVariables of [false, true]) {
      assert.deepEqual(row('windows', hasReferences, injectsVariables), { kind: 'laptop' }, `references ${hasReferences}, variables ${injectsVariables}`);
    }
  }
});

test('RS3: a creds:// reference with "Runs on" not set or Linux is refused: the value would have to reach the server', () => {
  for (const terminalOs of [undefined, 'linux']) {
    assert.deepEqual(row(terminalOs, true, false), { kind: 'refused', code: 'denied', message: REFERENCE_ON_SERVER(NAME) });
    assert.deepEqual(row(terminalOs, true, true), { kind: 'refused', code: 'denied', message: REFERENCE_ON_SERVER(NAME) }, 'the reference is said first');
  }
  assert.match(REFERENCE_ON_SERVER(NAME), /Nothing ran\. To run it on this computer with the value kept here, set its "Runs on" to Windows\.$/);
});

test('RS4: a script that injects a variable with "Runs on" not set or Linux is refused, and the sentence names both ways out', () => {
  for (const terminalOs of [undefined, 'linux']) {
    assert.deepEqual(row(terminalOs, false, true), { kind: 'refused', code: 'denied', message: VARIABLES_ON_SERVER(NAME) });
  }
  assert.ok(VARIABLES_ON_SERVER(NAME).endsWith(`Nothing ran. ${SCRIPT_HAS_NO_RUNS_ON} remove the variables to run it on the server, or run it from the tree on this computer.`));
  assert.doesNotMatch(VARIABLES_ON_SERVER(NAME), /set "Runs on"/, 'only a variable-injecting SCRIPT is refused this way, and its form has no "Runs on"');
});
