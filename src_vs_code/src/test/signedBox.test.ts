import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Complaint, askInBox } from '../signedBox';
import { StubInputBox, StubSign } from './inputBoxStub';
import { StubCancellationToken, StubCancellationTokenSource } from './vscodeStub';

/** The box that stands in for `showInputBox` has to answer as it does (#639): each test is one of its habits. */

const LOCK: StubSign = { tooltip: 'a sign' };
const atLeastFour = (value: string): Complaint => (value.length < 4 ? { message: 'Use at least 4 characters.', severity: 3 } : undefined);

function asked(validateInput: (value: string) => Complaint = atLeastFour, token?: StubCancellationToken): { box: StubInputBox; answer: Promise<string | undefined>; answers: (string | undefined)[] } {
  const box = new StubInputBox();
  const answers: (string | undefined)[] = [];
  const answer = askInBox<StubSign>(() => box, { title: 'PIN for "web-1"', prompt: 'Type it.', validateInput, signs: [LOCK] }, token);
  void answer.then((given) => answers.push(given));
  return { box, answer, answers };
}

const settled = (): Promise<void> => new Promise((done) => { setImmediate(done); });

test('a refused text keeps the box open and says why; the corrected one is the answer', async () => {
  const { box, answer, answers } = asked();
  assert.deepEqual([box.password, box.ignoreFocusOut, box.title, box.prompt, box.shown], [true, true, 'PIN for "web-1"', 'Type it.', 1]);
  assert.deepEqual(box.said, [], 'nothing is said before the first key');

  box.enter('');
  box.enter('12');
  await settled();
  assert.deepEqual(answers, [], 'Enter took a text that the box refuses');
  assert.equal(box.disposed, 0);
  assert.match(JSON.stringify(box.validationMessage), /at least 4/);

  box.enter('1234');
  assert.equal(await answer, '1234');
});

test('a message that is no error is shown and lets Enter through', async () => {
  const { box, answer } = asked(() => ({ message: 'Cracked in a year.', severity: 1 }));
  box.enter('1234');
  assert.equal(await answer, '1234');
  assert.match(JSON.stringify(box.said), /Cracked in a year/);
});

test('every way out answers once, closes the box once and leaves nothing of what was typed', async () => {
  const ways: [string, string | undefined, (box: StubInputBox, source: StubCancellationTokenSource) => void][] = [
    ['Enter', '1234', (box) => box.enter('1234')],
    ['Escape', undefined, (box) => box.escape()],
    ['the time ran out', undefined, (_box, source) => source.cancel()],
  ];
  for (const [name, expected, leave] of ways) {
    const source = new StubCancellationTokenSource();
    const { box, answers } = asked(atLeastFour, source.token);
    box.value = '5678';
    leave(box, source);
    const said = box.said.length;
    source.cancel();
    box.enter('9999');
    await settled();
    assert.deepEqual(answers, [expected], name);
    assert.deepEqual([box.hidden, box.disposed], [1, 1], `${name}: closed more or less than once`);
    assert.equal(box.said.length, said, `${name}: the closed box was written to`);
  }
});

test('what was typed is gone from the closed box', async () => {
  const { box, answer } = asked();
  box.enter('1234');
  await answer;
  assert.equal(box.value, '');
});

test('a question cancelled before it was asked shows no box', async () => {
  const source = new StubCancellationTokenSource();
  source.cancel();
  const { box, answer } = asked(atLeastFour, source.token);
  assert.equal(await answer, undefined);
  assert.equal(box.shown, 0);
});

test('a press on the sign only puts the caret behind what was typed', async () => {
  const { box, answers } = asked();
  box.value = '12';
  box.press();
  await settled();
  assert.deepEqual(box.valueSelection, [2, 2]);
  assert.deepEqual([box.value, box.disposed, answers.length], ['12', 0, 0]);
});
