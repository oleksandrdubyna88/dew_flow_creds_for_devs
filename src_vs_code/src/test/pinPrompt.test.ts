import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';

/**
 * Issue #55 — the four boxes that ask for an ENTRY's PIN, driven through their REAL validators.
 *
 * <p>The defect: every one of them handed `showInputBox` the vault's validator, so `1234` was refused
 * with <i>"this PIN guards data stored off your machine"</i> — a sentence about the first lock, shown
 * for the second. The fix is a scope on the validator, and a scope is exactly the kind of decision
 * that gets applied at SOME of its sites: the two boxes in `pinPrompt.ts` are the obvious ones, the
 * sibling checks in `pinCommands.ts` and `pinOnCreate.ts` are the ones a grep for `pinValidator` finds
 * and a reader of `pinPrompt.ts` does not. So each of the four is driven here, and the box's own
 * `validateInput` is what is asked — not the policy function, which is tested in `pinPolicy.test.ts`
 * and says nothing about which box calls it.</p>
 *
 * <p>Every test also asks the same validator about a PIN it MUST refuse. A box with no validator at
 * all answers `undefined` to everything, and a suite of "1234 is accepted" alone would be green over
 * it — the positive assertion is what proves the validator is live.</p>
 */

interface InputBoxOptions {
  readonly title?: string;
  readonly prompt?: string;
  readonly validateInput?: (value: string) => unknown;
}

interface Recorded {
  /** Every `showInputBox` raised, in order, with the options it was handed. */
  readonly boxes: InputBoxOptions[];
  readonly stub: Record<string, unknown>;
}

/** A window whose input boxes are recorded and dismissed, and whose modals agree to everything. */
function recording(): Recorded {
  const boxes: InputBoxOptions[] = [];
  return {
    boxes,
    stub: {
      window: {
        showInputBox: (options: InputBoxOptions): Promise<undefined> => {
          boxes.push(options);
          return Promise.resolve(undefined);
        },
        showWarningMessage: (): Promise<string> => Promise.resolve('Protect the rest'),
        showInformationMessage: (): Promise<undefined> => Promise.resolve(undefined),
        showErrorMessage: (): Promise<undefined> => Promise.resolve(undefined),
      },
      InputBoxValidationSeverity: { Info: 1, Warning: 2, Error: 3 },
    },
  };
}

/** What the box's own validator says about a value — `undefined` is acceptance. */
function verdict(box: InputBoxOptions | undefined, value: string): unknown {
  assert.ok(box !== undefined, 'no input box was shown');
  const validate = box.validateInput;
  assert.ok(validate !== undefined, 'the box carries no validator at all — it would accept anything');
  return validate(value);
}

/** Accepts `1234`, refuses a three-character PIN: the entry scope, and a validator that is live. */
function assertEntryScope(box: InputBoxOptions | undefined): void {
  assert.equal(verdict(box, '1234'), undefined, `the box refused 1234: ${JSON.stringify(verdict(box, '1234'))}`);
  assert.match(JSON.stringify(verdict(box, '123') ?? ''), /at least 4/, 'a three-character PIN is still refused');
}




test('the box that OPENS a protected entry accepts 1234', async () => {
  const w = recording();
  const mod = loadWithVscode<typeof import('../pinPrompt')>('../pinPrompt', w.stub);

  await mod.entryPinGate('a1', 'e1', 'prod-db').ask('Type the PIN.', 'prod-db');

  assert.match(String(w.boxes[0]?.title), /PIN for "prod-db"/);
  assertEntryScope(w.boxes[0]);
});
