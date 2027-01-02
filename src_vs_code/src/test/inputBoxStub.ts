import type { BoxLike, Complaint } from '../signedBox';

/** A button as a stubbed box holds it. */
export interface StubSign {
  readonly tooltip?: string;
  readonly iconPath?: unknown;
}

class Heard<T> {
  private readonly listeners = new Set<(event: T) => void>();
  readonly event = (listener: (event: T) => void): { dispose(): void } => {
    this.listeners.add(listener);
    return { dispose: () => void this.listeners.delete(listener) };
  };
  say(event: T): void {
    [...this.listeners].forEach((listener) => listener(event));
  }
}

/** An `InputBox` with the editor's habits: an assigned value is announced, and `dispose()` says "hidden" once more. */
export class StubInputBox implements BoxLike<StubSign> {
  title: string | undefined;
  prompt: string | undefined;
  password = false;
  ignoreFocusOut = false;
  valueSelection: readonly [number, number] | undefined;
  buttons: readonly StubSign[] = [];
  /** Every message shown, in order; a cleared one is `undefined`. */
  readonly said: Complaint[] = [];
  shown = 0;
  hidden = 0;
  disposed = 0;
  private text = '';
  private readonly changed = new Heard<string>();
  private readonly accepted = new Heard<void>();
  private readonly hid = new Heard<void>();
  private readonly pressed = new Heard<StubSign>();
  readonly onDidChangeValue = this.changed.event;
  readonly onDidAccept = this.accepted.event;
  readonly onDidHide = this.hid.event;
  readonly onDidTriggerButton = this.pressed.event;

  constructor(private readonly whenShown: (box: StubInputBox) => void = () => undefined) {}

  get value(): string {
    return this.text;
  }
  set value(next: string) {
    this.text = next;
    this.changed.say(next);
  }
  get validationMessage(): Complaint {
    return this.said.at(-1);
  }
  set validationMessage(message: Complaint) {
    this.said.push(message);
  }
  show(): void {
    this.shown += 1;
    this.whenShown(this);
  }
  hide(): void {
    this.hidden += 1;
    this.hid.say();
  }
  dispose(): void {
    this.disposed += 1;
    this.hid.say();
  }

  // --- what a person does ---
  enter(text: string): void {
    this.value = text;
    this.accepted.say();
  }
  escape(): void {
    this.hid.say();
  }
  press(): void {
    this.buttons.forEach((sign) => this.pressed.say(sign));
  }
}

type Window = Record<string, unknown>;

/**
 * Gives a stubbed `vscode` a `createInputBox` that is answered by its `showInputBox`: one queue for both kinds of box.
 *
 * <p>`showInputBox` is looked up when the box is shown, because some suites replace it later. An answer that the box REFUSES fails
 * the test: a stubbed `showInputBox` never asked the validator, and a PIN refused by mistake must not pass for a declined box.</p>
 */
export function withInputBoxes(stub: Record<string, unknown>): void {
  const window = stub.window as Window | undefined;
  if (window?.showInputBox !== undefined) {
    window.createInputBox ??= () => new StubInputBox((box) => void answeredBy(window, box));
  }
}

async function answeredBy(window: Window, box: StubInputBox): Promise<void> {
  const { title, prompt } = box;
  const answer = await (window.showInputBox as (options: object) => Promise<string | undefined>)({ title, prompt });
  if (box.disposed > 0) {
    return;
  }
  if (answer === undefined) {
    box.escape();
    return;
  }
  box.enter(answer);
  if (box.disposed === 0) {
    // The box stays open: the test still waits for it, so the error fails that test and no other.
    throw new Error(`the box "${title}" refused the answer of the test: ${JSON.stringify(box.validationMessage)}`);
  }
}
