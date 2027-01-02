import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { StubInputBox } from './inputBoxStub';
import { loadWithVscode } from './vscodeStub';

/**
 * The boxes that ask for an ENTRY's PIN, through their real validators (issue #55) and with the lock that says what they ask (#639).
 *
 * <p>Both the vault's floor in one of them and a box without the lock are the kind of slip that gets made at ONE of the places. The
 * other places are held by a lint rule: a `showInputBox` may not take the validator of an entry's PIN.</p>
 */

const ROOT = join(__dirname, '..', '..');
const { publisher, name } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { publisher: string; name: string };

/** A window whose boxes are answered `1234`, after a PIN that is too short; the third box, which repeats the second, after another PIN. */
function world(): { boxes: StubInputBox[]; prompts: typeof import('../pinPrompt') } {
  const boxes: StubInputBox[] = [];
  const typed = (box: StubInputBox): void => {
    box.enter(boxes.length === 3 ? '5678' : '123');
    box.enter('1234');
  };
  const prompts = loadWithVscode<typeof import('../pinPrompt')>('../pinPrompt', {
    window: { createInputBox: () => (boxes.push(new StubInputBox(typed)), boxes.at(-1)) },
    extensions: { getExtension: (id: string) => (id === `${publisher}.${name}` ? { extensionUri: ROOT } : undefined) },
    Uri: { joinPath: (root: string, ...parts: string[]) => join(root, ...parts) },
    InputBoxValidationSeverity: { Info: 1, Warning: 2, Error: 3 },
  });
  return { boxes, prompts };
}

test('a box for an entry’s PIN takes 1234, refuses 123, and has the green lock of either theme', async () => {
  const { boxes, prompts } = world();

  assert.equal(await prompts.askEntryPin('Type the PIN.', 'prod-db'), '1234');
  assert.equal(await prompts.newEntryPin('new-db'), '1234');

  assert.deepEqual(boxes.map(({ title }) => title), ['PIN for "prod-db"', 'A PIN for "new-db"', 'A PIN for "new-db"']);
  const refusals = [/at least 4/, /at least 4/, /do not match/];
  for (const [at, { said, buttons }] of boxes.entries()) {
    assert.match(JSON.stringify(said), refusals[at], `box ${at + 1} took the wrong PIN`);
    assert.deepEqual(buttons.map(({ tooltip }) => tooltip), ['The PIN of an entry']);
    const { light, dark } = buttons[0].iconPath as { light: string; dark: string };
    assert.notEqual(light, dark);
    assert.ok(existsSync(light) && existsSync(dark), `no picture at ${light} or ${dark}`);
  }
});
