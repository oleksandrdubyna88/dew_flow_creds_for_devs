/**
 * A masked input box with a sign in its title row, which otherwise answers exactly as `showInputBox` does.
 *
 * <p>`showInputBox` can show no icon, so the box is a `createInputBox`, and what `showInputBox` did by itself is done here: a
 * refused text keeps the box open at Enter, every way out answers once, and the box goes away with what was typed in it.</p>
 *
 * <p>Hidden means `undefined`, as with `showInputBox`: Escape, and also another quick input that took the place.</p>
 */

/** The severity that keeps the box open: `vscode.InputBoxValidationSeverity.Error`. */
const ERROR = 3;

interface Listening {
  dispose(): unknown;
}

type Hears<T> = (listener: (event: T) => void) => Listening;

export type Complaint = string | { readonly message: string; readonly severity: number } | undefined;

/** The slice of `vscode.InputBox` this module touches, so a test can supply one. */
export interface BoxLike<Sign> {
  title: string | undefined;
  prompt: string | undefined;
  password: boolean;
  ignoreFocusOut: boolean;
  value: string;
  valueSelection: readonly [number, number] | undefined;
  buttons: readonly Sign[];
  validationMessage: Complaint;
  readonly onDidChangeValue: Hears<string>;
  readonly onDidAccept: Hears<void>;
  readonly onDidHide: Hears<void>;
  readonly onDidTriggerButton: Hears<Sign>;
  show(): void;
  hide(): void;
  dispose(): void;
}

export interface Question<Sign> {
  readonly title: string;
  readonly prompt: string;
  readonly validateInput: (value: string) => Complaint;
  /** What stands in the title row. It says something and does nothing. */
  readonly signs: readonly Sign[];
}

export interface Cancels {
  readonly isCancellationRequested: boolean;
  readonly onCancellationRequested: (listener: () => void) => Listening;
}

/** What was typed, or `undefined` when the person declined or the question was cancelled. */
export function askInBox<Sign>(create: () => BoxLike<Sign>, question: Question<Sign>, token?: Cancels): Promise<string | undefined> {
  if (token?.isCancellationRequested === true) {
    return Promise.resolve(undefined);
  }
  return new Promise((resolve) => {
    const box = create();
    box.title = question.title;
    box.prompt = question.prompt;
    box.password = true;
    box.ignoreFocusOut = true;
    box.buttons = question.signs;
    answered(box, question, resolve, token);
    box.show();
  });
}

/** Listens until the one answer. Every listener is released first, so nothing the box says after that is heard, its own closing included. */
function answered<Sign>(box: BoxLike<Sign>, { validateInput }: Question<Sign>, resolve: (answer: string | undefined) => void, token?: Cancels): void {
  const heard: Listening[] = [];
  const end = (answer: string | undefined): void => {
    heard.forEach((listening) => listening.dispose());
    box.hide();
    box.value = ''; // the typed PIN does not stay with the closed box
    box.dispose();
    resolve(answer);
  };
  heard.push(
    box.onDidChangeValue((value) => { box.validationMessage = validateInput(value); }),
    box.onDidAccept(() => {
      const complaint = validateInput(box.value);
      if (keepsOpen(complaint)) {
        box.validationMessage = complaint;
      } else {
        end(box.value);
      }
    }),
    box.onDidHide(() => end(undefined)),
    // Reached with the keyboard, the sign has the focus. A caret set at the end of the text brings it back to the field.
    box.onDidTriggerButton(() => { box.valueSelection = [box.value.length, box.value.length]; }),
  );
  if (token !== undefined) {
    heard.push(token.onCancellationRequested(() => end(undefined)));
  }
}

function keepsOpen(complaint: Complaint): boolean {
  return typeof complaint === 'object' ? complaint.severity === ERROR : (complaint ?? '') !== '';
}
