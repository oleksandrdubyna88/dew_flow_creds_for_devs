import assert from 'node:assert/strict';
import Module from 'node:module';
import { test } from 'node:test';
import { DEP_COLOR_KEYS } from '../depColors';
import { ENTITY_KINDS } from '../types';
import { escapeHtml, jsonForScript } from '../webviewHtml';

/**
 * The entity form's page script must PARSE, for every entity kind.
 *
 * <p>This test exists because of a shipped defect, and the defect is worth stating: a
 * single broken string literal in the webview's inline script — one escaped newline that
 * collapsed while the file was being edited — made the whole script die on load. Nothing
 * errored visibly. What the user saw was every fieldset at once (Connection, SSH key,
 * VPN, Database, Secret… all of it) and the Type selector ignoring the folder's type,
 * because `updateVisibility()` and the type assignment both live after the point where
 * the parse failed. It went out in a release and survived several more.</p>
 *
 * <p>A webview script fails SILENTLY: there is no compiler between the template string
 * and the browser, and TypeScript happily emits a string containing a syntax error. This
 * is the only thing standing between that class of mistake and a user, so it renders the
 * real form and parses the real script rather than asserting anything about the source.</p>
 */

interface FakePanel {
  webview: {
    html: string;
    onDidReceiveMessage(): void;
    postMessage(): void;
  };
  /** The options the panel was created WITH — the fourth argument, captured by the stub. */
  options: Record<string, unknown>;
  onDidDispose(): void;
  dispose(): void;
}

function newPanel(): FakePanel {
  return {
    webview: { html: '', onDidReceiveMessage: () => {}, postMessage: () => {} },
    options: {},
    onDidDispose: () => {},
    dispose: () => {},
  };
}

/**
 * The panel the next render will write into.
 *
 * <p>One stub, not one per call: the form module is cached after its first load and keeps
 * whatever `vscode` object it was given then, so a second stub is simply never consulted —
 * a per-call panel stays empty while the render lands in the first call's panel.</p>
 */
let currentPanel = newPanel();

/** Load a panel module against the stub. Both webviews share one `vscode` fake. */
function withVscodeStub<T>(load: () => T): T {
  const loader = Module as unknown as { _load(request: string, ...rest: unknown[]): unknown };
  const original = loader._load;
  loader._load = function patched(request: string, ...rest: unknown[]): unknown {
    if (request === 'vscode') {
      return {
        window: {
          // The fourth argument is captured rather than ignored: `retainContextWhenHidden`
          // is a property of how the panel was CREATED, and there is no DOM here to observe
          // it through.
          createWebviewPanel: (
            _id: string,
            _title: string,
            _column: unknown,
            options: Record<string, unknown>,
          ): FakePanel => {
            currentPanel.options = options;
            return currentPanel;
          },
        },
        Uri: { joinPath: (): object => ({}) },
        ViewColumn: { Active: 1 },
        workspace: {
          getConfiguration: () => ({ get: (_k: string, d: unknown) => d }),
          onDidChangeConfiguration: () => ({ dispose: () => undefined }),
        },
      };
    }
    return original.call(this, request, ...rest);
  };
  try {
    return load();
  } finally {
    loader._load = original;
  }
}

const form = withVscodeStub(
  () => require('../entityFormPanel') as { showEntityForm(options: Record<string, unknown>): unknown },
);

const viewer = withVscodeStub(
  () => require('../entityViewPanel') as { showEntityView(options: Record<string, unknown>): void },
);

const folderForm = withVscodeStub(
  () => require('../folderFormPanel') as { showFolderForm(options: Record<string, unknown>): unknown },
);

const recoveryView = withVscodeStub(
  () => require('../recoveryCodeView') as { showRecoveryCodeView(options: Record<string, unknown>): void },
);

/** Render the form for one kind and return the HTML it produced. */
function renderForm(
  lockedKind: string | undefined,
  extra: Record<string, unknown> = {},
): string {
  currentPanel = newPanel();
  // The promise settles when the panel closes, which a stub never does; the html is
  // assigned synchronously before that promise is even constructed.
  void form.showEntityForm({
    mode: 'create',
    entityId: 'e1',
    lockedKind,
    hasStoredPassword: false,
    hasStoredPrivateKey: false,
    hasStoredAttachment: false,
    hasStoredImage: false,
    hasStoredVpnConfig: false,
    hasStoredDbConnection: false,
    hasStoredTotp: false,
    hasStoredHostKey: false,
    keyCandidates: [],
    jumpCandidates: [{ id: 'bastion', name: 'bastion' }],
    // One folder with one entry, so the Depends-on picker renders with something to offer —
    // the escaping and the script-parses checks below cover it like every other field.
    dependencyFolders: [{ id: 'f1', name: 'vpn', entities: [{ id: 'v1', name: 'ops relay' }] }],
    dependencyColors: {},
    ...extra,
  });
  assert.notEqual(currentPanel.webview.html.length, 0, 'the form rendered no html');
  return currentPanel.webview.html;
}

function pageScript(html: string): string {
  const match = /<script nonce="[^"]*">([\s\S]*?)<\/script>/.exec(html);
  assert.notEqual(match, null, 'the form rendered no inline script at all');
  return (match as RegExpExecArray)[1];
}

// Driven from the catalog, not typed out here. The hand-written list was missing `config` the
// day that kind was added — and this is the test whose whole job is to catch a page script that
// does not parse, which is a failure that silently leaves every fieldset visible at once.
const KINDS = [undefined, ...ENTITY_KINDS];

test('the form page script parses for every kind', () => {
  for (const kind of KINDS) {
    const script = pageScript(renderForm(kind));
    assert.doesNotThrow(
      // Parsing is the whole assertion: a script that does not parse never runs, and a
      // script that never runs leaves every fieldset visible and the type unset.
      () => new Function('acquireVsCodeApi', script),
      `page script does not parse for kind ${String(kind)}`,
    );
  }
});

test('the viewer page script parses too', () => {
  // The other webview in the extension, checked by the same measure. It renders whatever
  // an entity happens to hold, so it is given a metadata blob that lights up every branch
  // it has — script variables, command arguments, env bindings, history.
  currentPanel = newPanel();
  viewer.showEntityView({
    details: {
      name: 'probe',
      isScript: true,
      scriptLanguage: 'bash',
      script: 'echo ${GREETING}',
      scriptVars: [{ name: 'GREETING', value: 'hi' }],
      command: 'aws',
      commandArgs: [{ value: '--profile', note: 'which account' }],
      envBindings: { password: 'ENV_PROBE_PASSWORD' },
      notes: 'a note',
    },
    hasPassword: true,
    hasPrivateKey: false,
    hasVpnConfig: false,
    hasDbConnection: false,
    dbPortIsDefault: false,
    dbHasPassword: false,
    hasAttachment: false,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_900_000,
    history: [
      { at: 1_699_999_000_000, name: 'probe (before)', details: { name: 'probe (before)' }, secrets: {} },
    ],
    resolveSecret: () => Promise.resolve(undefined),
    // A one-time code row too: the page asks the host for the code after load.
    totp: () =>
      Promise.resolve({
        code: '123456',
        validUntil: 1_700_000_930_000,
        period: 30,
        description: '6 digits · SHA1 · every 30 s',
      }),
    copyAllText: () => Promise.resolve(''),
    saveVpnConfig: () => Promise.resolve(),
    saveAttachment: () => Promise.resolve(),
    setEnv: () => Promise.resolve(true),
    checkEnv: () => {},
  });
  assert.notEqual(currentPanel.webview.html.length, 0, 'the viewer rendered no html');
  assert.doesNotThrow(
    () => new Function('acquireVsCodeApi', pageScript(currentPanel.webview.html)),
    'viewer page script does not parse',
  );
  assert.ok(currentPanel.webview.html.includes('id="totpCode"'), 'the one-time code row is rendered');
  // The code is delivered by message after load, never baked into the page — so a leaked
  // HTML string holds neither the seed nor a code.
  assert.equal(currentPanel.webview.html.includes('123456'), false);
});

test('the recovery-code page parses, shows the code, and offers no way to copy it', () => {
  currentPanel = newPanel();
  recoveryView.showRecoveryCodeView({
    email: 'me@corp.com',
    code: 'RC1-ABCDE-FGHJK-MNPQR-STVWX-YZ012-34567-89AB',
    createdAt: 1_700_000_000_000,
    regenerated: true,
  });
  const html = currentPanel.webview.html;
  assert.notEqual(html.length, 0, 'the recovery view rendered no html');
  assert.doesNotThrow(
    () => new Function('acquireVsCodeApi', pageScript(html)),
    'recovery-code page script does not parse',
  );
  // Every group of the code reaches the page — this is the one place it is ever readable.
  for (const group of ['ABCDE', 'FGHJK', 'MNPQR', 'STVWX', 'YZ012', '34567', '89AB']) {
    assert.ok(html.includes(group), `the code group ${group} is missing from the page`);
  }
  assert.ok(html.includes('window.print()'), 'print is the affordance this page exists for');
  // The deliberate exception to the extension's copy-button-everywhere habit: a clipboard is
  // read by more programs than the person expects, and this factor outlives the laptop.
  //
  // The assertion is about a MECHANISM, not a word — the page's own prose explains why there
  // is no copy button, and an earlier version of this check failed on that explanation. What
  // must be absent is a way to copy, not the topic.
  for (const mechanism of ['navigator.clipboard', 'execCommand', "type: 'copy'", 'data-action="copy"']) {
    assert.equal(html.includes(mechanism), false, `the page offers a copy mechanism: ${mechanism}`);
  }
  assert.ok(html.includes('destroy it'), 'a regenerated code must retire its printed predecessor out loud');
});

/**
 * The one HTML escaper (audit A1's tail).
 *
 * <p>It existed three times — byte-identical private copies in `entityFormPanel`,
 * `entityViewPanel` and `scriptRender` — which is the worst shape for a security helper: each
 * file looks self-consistent, so the day one is hardened the other two keep the old behaviour
 * and nothing says so. This file was already NAMED after the shared module before it existed.</p>
 */

test('every character that can break out of markup or an attribute is escaped', () => {
  assert.equal(
    escapeHtml(`<script>alert("x" & 'y')</script>`),
    '&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;',
  );
});

/**
 * `jsonForScript` — the second escaper this module owns, for a different destination.
 *
 * <p>`escapeHtml` is for text and attributes; this one is for a value interpolated INSIDE a
 * `<script>` element, where the danger is not a quote but the literal sequence `</script>`,
 * which ends the element wherever it appears — inside a JavaScript string included. It lives
 * here for the same reason `escapeHtml` does: there are three interpolation sites, and the
 * escape used to exist at exactly one of them.</p>
 */

test('a value containing </script> is escaped so it cannot close the element', () => {
  const json = jsonForScript(['</script><img src=x onerror=alert(1)>']);

  assert.ok(!json.includes('</script>'), json);
  assert.deepEqual(JSON.parse(json), ['</script><img src=x onerror=alert(1)>'], 'and it is still JSON');
});

test('the_folder_form_page_script_parses_with_and_without_a_colour', () => {
  const forms: Record<string, unknown>[] = [
    { name: 'scripts', entryCount: 3, inTrash: false, suggestedColor: DEP_COLOR_KEYS[2] },
    { name: 'scripts', entryCount: 3, inTrash: false, folderColor: DEP_COLOR_KEYS[1] },
    { name: 'Trash', entryCount: 0, inTrash: true, folderColor: DEP_COLOR_KEYS[1] },
  ];
  for (const form of forms) {
    currentPanel = newPanel();
    void folderForm.showFolderForm(form);
    const script = pageScript(currentPanel.webview.html);
    assert.doesNotThrow(() => new Function('acquireVsCodeApi', script), `the folder script does not parse for ${JSON.stringify(form)}`);
    assert.ok(script.includes('folderColor: collectFolderColor()'), 'save() does not post the folder colour');
  }
});
