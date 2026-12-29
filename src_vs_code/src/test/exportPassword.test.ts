import assert from 'node:assert/strict';
import { NO_SLOTS } from './pinWorld';
import Module from 'node:module';
import { test } from 'node:test';
import { decryptJson } from '../cryptoUtils';
import type { TreeNode } from '../types';

/**
 * The password on `Export / Share Externally…`, driven the way a person drives it.
 *
 * <p>This box is the older half of the same problem the share PIN had. It seals a file that
 * outlives the session, it says <i>"Tell it to the recipient out-of-band — it is the only key to
 * this file"</i>, and until this story it was a bare `showInputBox`: no generator, no reveal, and —
 * alone among the transit-secret boxes here — no confirmation of a typed value, so a typo was
 * discovered by the recipient who could not open the file, long after the plaintext was gone.</p>
 *
 * <p>Wiring tests, deliberately, in the style of `exportPaymentWarning.test.ts`: the guarantee is
 * that the COMMAND asks through the shared box and hands the drawn password on to the save. Pure
 * assertions about the box itself live in `transitPinPrompt.test.ts`. The end-to-end claim here is
 * the one that cannot be faked — the written file is decrypted with the CLIPBOARD's contents, which
 * is exactly what the person on the other end does.</p>
 */

interface FakeBox {
  value: string;
  password: boolean;
  buttons: { tooltip?: string }[];
  validationMessage: unknown;
  [key: string]: unknown;
}

const ui = {
  /** 'sealed' takes the encrypted form, 'plain' takes the JSON one. */
  form: 'sealed' as 'sealed' | 'plain',
  /** What the person does in the password box. */
  pin: 'accept-drawn' as 'accept-drawn' | 'type' | 'escape',
  /** The value they type, when they type one. */
  typed: '',
  /** Answers handed to the repeat box, in order. */
  repeats: [] as (string | undefined)[],
  repeatsAsked: 0,
  /** undefined means they cancelled the save dialog. */
  saveTo: '/tmp/export.enc' as string | undefined,
  /** Set to make the file write reject, the way a full or read-only disk does. */
  writeFails: false,
  /** Every filesystem operation the command performed, in order. */
  fsOps: [] as string[],
  /** What exists on disk afterwards, by path. */
  files: new Map<string, string>(),
  clipboard: '',
  clipboardWrites: 0,
  /** Every diagnostic line the export wrote, in order. */
  logged: [] as { source: string; message: string }[],
  infos: [] as string[],
  infoActions: [] as string[][],
  /** Which action a test presses on the completion notification. */
  infoAnswer: undefined as string | undefined,
  /** Modal reveals — the one surface the secret itself may appear on. */
  modals: [] as { text: string; detail: string }[],
  errors: [] as string[],
  boxes: [] as FakeBox[],
};

function reset(): void {
  ui.form = 'sealed';
  ui.pin = 'accept-drawn';
  ui.typed = '';
  ui.repeats = [];
  ui.repeatsAsked = 0;
  ui.saveTo = '/tmp/export.enc';
  ui.writeFails = false;
  ui.fsOps = [];
  ui.files = new Map<string, string>();
  ui.clipboard = '';
  ui.clipboardWrites = 0;
  ui.logged = [];
  ui.infos = [];
  ui.infoActions = [];
  ui.infoAnswer = undefined;
  ui.modals = [];
  ui.errors = [];
  ui.boxes = [];
}

/** The InputBox VS Code would have handed the prompt, driven from `ui.pin`. */
function makeInputBox(): FakeBox {
  const accepts: (() => void)[] = [];
  const hides: (() => void)[] = [];
  const changes: ((value: string) => void)[] = [];
  let current = '';
  const box = {
    password: false,
    title: undefined as string | undefined,
    prompt: undefined as string | undefined,
    ignoreFocusOut: false,
    buttons: [] as { tooltip?: string }[],
    validationMessage: undefined as unknown,
    get value(): string {
      return current;
    },
    set value(next: string) {
      current = next;
      changes.forEach((cb) => cb(next));
    },
    onDidAccept: (cb: () => void) => (accepts.push(cb), { dispose(): void {} }),
    onDidHide: (cb: () => void) => (hides.push(cb), { dispose(): void {} }),
    onDidChangeValue: (cb: (v: string) => void) => (changes.push(cb), { dispose(): void {} }),
    onDidTriggerButton: () => ({ dispose(): void {} }),
    hide: (): void => hides.forEach((cb) => cb()),
    dispose: (): void => {},
    show: (): void => {
      void drive();
    },
  } as unknown as FakeBox;

  async function drive(): Promise<void> {
    // The draw copies asynchronously; accepting before it settles would test a race nobody ships.
    await new Promise((r) => setImmediate(r));
    if (ui.pin === 'escape') {
      hides.forEach((cb) => cb());
      return;
    }
    if (ui.pin === 'type') {
      box.value = ui.typed;
    }
    accepts.forEach((cb) => cb());
  }

  ui.boxes.push(box);
  return box;
}

/**
 * A `Uri` that remembers its SCHEME, because that is the thing under test here: a save dialog on a
 * remote or virtual workspace answers with something that is not `file:`, and a temp sibling built
 * with `Uri.file()` would silently land on local disk instead of beside the target.
 */
function fakeUri(p: string, scheme = 'file'): Record<string, unknown> {
  return {
    fsPath: p,
    path: p,
    scheme,
    with: (change: { path?: string }): Record<string, unknown> =>
      fakeUri(change.path ?? p, scheme),
  };
}

/** Just enough `vscode` for the export command to run end to end. */
function stubbedVscode(): Record<string, unknown> {
  return {
    window: {
      createInputBox: makeInputBox,
      showInputBox: (): Promise<string | undefined> => {
        ui.repeatsAsked += 1;
        return Promise.resolve(ui.repeats.shift());
      },
      showQuickPick: (items: { plain: boolean }[]): Promise<unknown> =>
        Promise.resolve(items.find((i) => i.plain === (ui.form === 'plain'))),
      showWarningMessage: (
        text: string,
        options?: { modal?: boolean; detail?: string },
        ...actions: string[]
      ): Promise<string | undefined> => {
        // The reveal is the one call with a `detail` and no actions; the plain-JSON confirmation is
        // the one with an action to press.
        if (options?.detail !== undefined && actions.length === 0) {
          ui.modals.push({ text, detail: options.detail });
          return Promise.resolve(undefined);
        }
        return Promise.resolve('Write plain JSON');
      },
      showErrorMessage: (text: string): Promise<undefined> => {
        ui.errors.push(text);
        return Promise.resolve(undefined);
      },
      showInformationMessage: (
        text: string,
        ...actions: unknown[]
      ): Promise<string | undefined> => {
        ui.infos.push(text);
        ui.infoActions.push(actions.filter((a): a is string => typeof a === 'string'));
        return Promise.resolve(ui.infoAnswer);
      },
      showSaveDialog: (): Promise<unknown> =>
        Promise.resolve(ui.saveTo === undefined ? undefined : fakeUri(ui.saveTo, 'vault-remote')),
      createOutputChannel: () => ({
        appendLine: (): void => undefined,
        show: (): void => undefined,
        dispose: (): void => undefined,
      }),
    },
    env: {
      clipboard: {
        readText: (): Promise<string> => Promise.resolve(ui.clipboard),
        writeText: (value: string): Promise<void> => {
          ui.clipboardWrites += 1;
          ui.clipboard = value;
          return Promise.resolve();
        },
      },
    },
    Uri: { file: (p: string): object => fakeUri(p), joinPath: (): object => ({}) },
    ViewColumn: { Active: 1 },
    InputBoxValidationSeverity: { Info: 1, Warning: 2, Error: 3 },
    workspace: {
      getConfiguration: () => ({ get: (_k: string, d: unknown) => d }),
      onDidChangeConfiguration: () => ({ dispose: (): void => undefined }),
      fs: {
        writeFile: (uri: { fsPath: string; scheme: string }, bytes: Buffer): Promise<undefined> => {
          ui.fsOps.push(`write ${uri.scheme}:${uri.fsPath}`);
          if (ui.writeFails) {
            return Promise.reject(new Error('disk is full'));
          }
          ui.files.set(uri.fsPath, Buffer.from(bytes).toString('utf8'));
          return Promise.resolve(undefined);
        },
        rename: (from: { fsPath: string; scheme: string }, to: { fsPath: string }): Promise<undefined> => {
          ui.fsOps.push(`rename ${from.scheme}:${from.fsPath} -> ${to.fsPath}`);
          const held = ui.files.get(from.fsPath);
          ui.files.delete(from.fsPath);
          if (held !== undefined) {
            ui.files.set(to.fsPath, held);
          }
          return Promise.resolve(undefined);
        },
        delete: (uri: { fsPath: string; scheme: string }): Promise<undefined> => {
          ui.fsOps.push(`delete ${uri.scheme}:${uri.fsPath}`);
          ui.files.delete(uri.fsPath);
          return Promise.resolve(undefined);
        },
      },
    },
    EventEmitter: class {
      event = (): void => undefined;
      fire(): void {}
    },
    ThemeIcon: class {
      constructor(readonly id: string) {}
    },
    ThemeColor: class {
      constructor(readonly id: string) {}
    },
    TreeItem: class {},
    commands: { registerCommand: () => ({ dispose: (): void => undefined }) },
  };
}

type Handler = (...args: unknown[]) => unknown;

const NODE: TreeNode = {
  id: 'e1',
  name: 'prod api',
  type: 'entity',
  parentId: null,
  details: { id: 'e1', name: 'prod api', isSshEnabled: false },
};

const target = { kind: 'node', accountId: 'acc-1', node: NODE };

/** Register the real command against the stub and hand back the export handler. */
function exportHandler(): Handler {
  const loader = Module as unknown as { _load(request: string, ...rest: unknown[]): unknown };
  const original = loader._load;
  loader._load = function patched(request: string, ...rest: unknown[]): unknown {
    return request === 'vscode' ? stubbedVscode() : original.call(this, request, ...rest);
  };
  try {
    const { registerExportCommand } = require('../commands/exportCommand') as {
      registerExportCommand(host: Record<string, unknown>): void;
    };
    const handlers = new Map<string, Handler>();
    registerExportCommand({
      register: (command: string, handler: Handler) => handlers.set(command, handler),
      storage: {
        ...NO_SLOTS,
        getNodes: () => [NODE],
        exportSecretsFor: () => Promise.resolve({ e1: { password: 'pw' } }),
      },
      vaultKeys: { noteUserActivity: () => undefined },
      // The diagnostic channel an export records the password's SHAPE on — never its value, which
      // is what `shareDiagnostics.test.ts` asserts. Captured so this file can assert it too.
      log: {
        info: (source: string, message: string) => void ui.logged.push({ source, message }),
        warn: (source: string, message: string) => void ui.logged.push({ source, message }),
        error: (source: string, message: string) => void ui.logged.push({ source, message }),
      },
    } as never);
    const handler = handlers.get('credSshManager.exportExternal');
    assert.ok(handler, 'the export command must be registered, or this test asserts nothing');
    return handler;
  } finally {
    loader._load = original;
  }
}

/** What ended up under a path, '' when nothing did. */
function written(path = '/tmp/export.enc'): string {
  return ui.files.get(path) ?? '';
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((r) => setImmediate(r));
  }
};

/**
 * The claim the whole story rests on, and the only assertion that catches a substitution anywhere
 * in the chain: open the written file with what is on the clipboard.
 */
test('the file is sealed with exactly the password that reached the clipboard', async () => {
  reset();
  await exportHandler()(target, undefined);
  await flush();

  assert.notEqual(written(), '', 'nothing was written');
  assert.notEqual(ui.clipboard, '', 'nothing reached the clipboard for the person to paste');
  const opened = decryptJson(written(), ui.clipboard) as { nodes?: unknown[] };
  assert.ok(opened !== undefined, 'the clipboard did not open the file it is supposed to open');
});

test('a written export records the password SHAPE, so its recipient can be helped later', async () => {
  reset();
  ui.pin = 'type';
  ui.typed = 'zqxjvkbnm-export-password';
  ui.repeats = ['zqxjvkbnm-export-password'];

  await exportHandler()(target, undefined);
  await flush();

  // The sender's half of the pair `external import FAILED` completes. Without it, a recipient who
  // cannot open the file has no way to find out whether the password or the bytes are at fault.
  const line = ui.logged.map((entry) => entry.message).find((message) => message.includes('export WRITTEN'));
  assert.ok(line !== undefined, `nothing was recorded; got ${JSON.stringify(ui.logged)}`);
  assert.match(line, /blob=[0-9a-f]{8}/);
  assert.match(line, /key=[0-9a-f]{8}/);
  assert.match(line, new RegExp(`password len=${ui.typed.length} cp=${ui.typed.length} ws=none unusual=none`));
  assert.ok(!line.includes('zqxjvkbnm-export-password'), `the password leaked: ${line}`);
});

test('a delivered export offers the password again, and never prints it', async () => {
  reset();
  await exportHandler()(target, undefined);
  await flush();

  const said = ui.infos.at(-1) ?? '';
  const actions = ui.infoActions.at(-1) ?? [];
  assert.ok(actions.includes('Copy again'), `the save dialog can outlast the 45s window: ${actions}`);
  assert.ok(actions.includes('Show PIN'), `and a masked value must be readable aloud: ${actions}`);
  assert.ok(!said.includes(ui.clipboard), 'a notification is retained — it may never carry the value');
});

