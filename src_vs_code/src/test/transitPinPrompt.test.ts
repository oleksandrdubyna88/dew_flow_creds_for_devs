import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SharePin } from '../sharePin';
import { loadWithVscode } from './vscodeStub';

/**
 * The share-PIN box, driven the way a person drives it.
 *
 * <p>This is the first `createInputBox` in the extension, and it buys a button at the price of
 * every convenience `showInputBox` gave away for free: the widget's validation message is
 * decoration, the field stays editable after the extension writes into it, and nothing resolves
 * anything unless this module does it. Each of those is a defect waiting to be shipped, so each
 * one is a test here.</p>
 */

interface Button { readonly tooltip?: string }

/** The `InputBox` VS Code would have given us, with the handles a test needs to press. */
class FakeInputBox {
  password = false;
  title: string | undefined;
  prompt: string | undefined;
  ignoreFocusOut = false;
  buttons: readonly Button[] = [];
  validationMessage: unknown = undefined;
  shown = 0;
  disposed = 0;

  private readonly accepts: (() => void)[] = [];
  private readonly hides: (() => void)[] = [];
  private readonly changes: ((value: string) => void)[] = [];
  private readonly presses: ((button: Button) => void)[] = [];
  private current = '';

  /**
   * A setter, because VS Code raises `onDidChangeValue` for a PROGRAMMATIC assignment too, not
   * only for a keystroke. A fake that stayed silent there would hide the interaction between the
   * generator writing into the box and the box's own change handler.
   */
  get value(): string {
    return this.current;
  }

  set value(next: string) {
    this.current = next;
    this.changes.forEach((cb) => cb(next));
  }

  onDidAccept(cb: () => void): { dispose(): void } {
    this.accepts.push(cb);
    return { dispose(): void {} };
  }

  onDidHide(cb: () => void): { dispose(): void } {
    this.hides.push(cb);
    return { dispose(): void {} };
  }

  onDidChangeValue(cb: (value: string) => void): { dispose(): void } {
    this.changes.push(cb);
    return { dispose(): void {} };
  }

  onDidTriggerButton(cb: (button: Button) => void): { dispose(): void } {
    this.presses.push(cb);
    return { dispose(): void {} };
  }

  show(): void {
    this.shown += 1;
  }

  hide(): void {
    this.hides.forEach((cb) => cb());
  }

  dispose(): void {
    this.disposed += 1;
  }

  // --- what a person does ---

  /** Type, replacing what is there. */
  type(value: string): void {
    this.value = value;
  }

  press(tooltipFragment: string): void {
    const button = this.buttons.find((b) => (b.tooltip ?? '').includes(tooltipFragment));
    assert.ok(button !== undefined, `no button whose tooltip mentions "${tooltipFragment}"`);
    this.presses.forEach((cb) => cb(button));
  }

  accept(): void {
    this.accepts.forEach((cb) => cb());
  }

  escape(): void {
    this.hide();
  }
}

/**
 * The clipboard VS Code would have given us, with the two handles the race tests need: `gate` holds
 * a write open so a cancellation can happen WHILE the OS is taking the copy, and `failNextWrite`
 * fails exactly one write, which is how a redraw can fail without disabling the wipe that has to
 * clean up after it.
 */
interface FakeClipboard {
  text: string;
  failWith?: string;
  gate?: Promise<void>;
  failNextWrite?: boolean;
}

interface World {
  chooseSharePin(): Promise<SharePin | undefined>;
  box(): FakeInputBox;
  clipboard: FakeClipboard;
  /** Answers handed to the repeat box, in order. */
  repeats: (string | undefined)[];
  /** Every `showInputBox` raised — the repeat prompts. */
  repeatsAsked: number;
  errors: string[];
}

function world(): World {
  const boxes: FakeInputBox[] = [];
  const clipboard: FakeClipboard = { text: '' };
  const state = {
    repeats: [] as (string | undefined)[],
    repeatsAsked: 0,
    errors: [] as string[],
  };
  const stub = {
    window: {
      createInputBox: (): FakeInputBox => {
        const box = new FakeInputBox();
        boxes.push(box);
        return box;
      },
      showInputBox: (): Promise<string | undefined> => {
        state.repeatsAsked += 1;
        return Promise.resolve(state.repeats.shift());
      },
      showErrorMessage: (message: string): Promise<undefined> => {
        state.errors.push(message);
        return Promise.resolve(undefined);
      },
    },
    env: {
      clipboard: {
        readText: (): Promise<string> => Promise.resolve(clipboard.text),
        writeText: async (value: string): Promise<void> => {
          if (clipboard.gate !== undefined) {
            await clipboard.gate;
          }
          if (clipboard.failNextWrite === true) {
            clipboard.failNextWrite = false;
            throw new Error('this one write fails');
          }
          if (clipboard.failWith !== undefined) {
            throw new Error(clipboard.failWith);
          }
          clipboard.text = value;
        },
      },
    },
    ThemeIcon: class {
      constructor(public readonly id: string) {}
    },
    InputBoxValidationSeverity: { Info: 1, Warning: 2, Error: 3 },
  };
  const mod = loadWithVscode<typeof import('../transitPinPrompt')>('../transitPinPrompt', stub);
  return {
    chooseSharePin: mod.chooseSharePin,
    box: (): FakeInputBox => {
      assert.ok(boxes.length > 0, 'no input box was created');
      return boxes[boxes.length - 1];
    },
    clipboard,
    get repeats(): (string | undefined)[] {
      return state.repeats;
    },
    set repeats(values: (string | undefined)[]) {
      state.repeats = values;
    },
    get repeatsAsked(): number {
      return state.repeatsAsked;
    },
    get errors(): string[] {
      return state.errors;
    },
  } as World;
}

/** Let the module's own awaits run. */
const settle = (): Promise<void> => new Promise((r) => setImmediate(r));


const GOOD = 'a-good-share-pin';

test('pressing generate copies the PIN, and the value it resolves IS the value it copied', async () => {
  const w = world();
  const done = w.chooseSharePin();
  const box = w.box();

  box.press('Generate');
  await settle();

  assert.notEqual(w.clipboard.text, '', 'nothing reached the clipboard');
  assert.equal(box.value, w.clipboard.text, 'the box and the clipboard must not diverge');

  box.accept();
  const pin = await done;
  assert.equal(pin?.generated, true);
  assert.equal(
    pin?.value,
    w.clipboard.text,
    'the recipient pastes the clipboard — sealing anything else cannot be opened',
  );
});

test('a typed PIN is still asked for twice, and a mismatch cancels the share', async () => {
  const w = world();
  w.repeats = ['a-different-pin'];
  const done = w.chooseSharePin();
  const box = w.box();

  box.type(GOOD);
  box.accept();

  assert.equal(await done, undefined, 'a mismatch must seal nothing');
  assert.equal(w.repeatsAsked, 1);
  assert.equal(w.errors.length, 1, 'the person is told why nothing was shared');
});

/**
 * RED FIRST. `showInputBox`'s `validateInput` blocks Enter for free; `InputBox.validationMessage`
 * promises nothing of the kind, so a straight port silently removes the PIN strength floor from
 * the one box where `pinPolicy` says the PIN is the entire secret.
 */
test('Enter on a PIN the policy refuses seals nothing and leaves the box open', async () => {
  const w = world();
  let settled: SharePin | undefined | 'pending' = 'pending';
  const done = w.chooseSharePin().then((r) => {
    settled = r;
    return r;
  });
  const box = w.box();

  box.type('1234');
  box.accept();
  await settle();

  assert.equal(settled, 'pending', 'a refused PIN must not seal a share');
  assert.equal(box.disposed, 0, 'the person keeps the box to fix the PIN in');
  assert.ok(box.validationMessage !== undefined, 'and is told why');

  box.escape();
  assert.equal(await done, undefined);
});

/**
 * RED FIRST, and the silent one. Raised by the gate's codex reviewer against the plan: with a
 * pre-fill the extension copies on its OWN behalf, so a person who types over the drawn PIN and
 * accepts leaves the DRAWN value on the clipboard while the item is sealed with the TYPED one.
 * They paste A into the chat, the recipient is sent A, the item opens only with B, and nothing
 * anywhere reports an error. Every other failure in this box announces itself; this one does not.
 */
test('typing over the drawn PIN takes the typed path and takes the drawn value off the clipboard', async () => {
  const w = world();
  const done = w.chooseSharePin();
  const box = w.box();
  await settle();

  const drawn = box.value;
  assert.equal(w.clipboard.text, drawn, 'precondition: the draw reached the clipboard');

  w.repeats = [GOOD];
  box.type(GOOD);
  box.accept();
  const pin = await done;
  await settle();

  assert.equal(pin?.generated, false, 'an edited value is a typed value, whatever drew it first');
  assert.equal(pin?.value, GOOD);
  assert.equal(w.repeatsAsked, 1, 'and a typed value is confirmed');
  assert.notEqual(
    w.clipboard.text,
    drawn,
    'the clipboard must not keep a PIN that seals nothing — the recipient would be sent it',
  );
});
