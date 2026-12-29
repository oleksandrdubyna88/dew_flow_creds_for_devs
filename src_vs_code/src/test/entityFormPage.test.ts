import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderHtml } from '../entityFormPage';
import { EntityMetadata } from '../types';
import { MCP_ASK_CHOICES } from '../mcpSwitches';
import type { EntityFormOptions } from '../entityFormPanel';
import { MAX_WINDOW_MS } from '../allowWindows';
import { ALLOW_WINDOW_MS } from '../agentConsent';

/**
 * The entity form's markup (audit A3, covering what A1's split produced).
 *
 * <p>This module turns options into HTML and never learns what a message means, which makes
 * it the one place in the form where a secret would have to be INTERPOLATED to leak. That is
 * the discipline worth pinning: the stored password, private key, VPN config, notes and TOTP
 * seed are never written into the page — an empty field means "keep", a checkbox clears — and
 * the DB connection string is the single deliberate exception, so it stays genuinely
 * editable. A test that only checked "the field is present" would pass either way.</p>
 *
 * <p>There is a second guard underneath, found while proving these tests bite: `EntityMetadata`
 * has no `password`, `privateKey` or `vpnConfig` property at all, so interpolating one does not
 * compile. Writing the leak took an `as unknown as` cast in the fixtures below. The type is the
 * stronger of the two guarantees — but it protects only the fields it knows about, and it says
 * nothing about `initialDbConnection`, `initialNotes` or a future option, which is what these
 * tests are for.</p>
 *
 * <p>The kind selector is pinned for a recorded reason: it was once a hand-written copy of
 * the kind list, so when `script` was added the selector kept offering six. With no option
 * matching, a browser shows the FIRST — and creating an entity inside a script folder
 * announced itself as a Credential.</p>
 */

function options(overrides: Partial<EntityFormOptions> = {}): EntityFormOptions {
  return {
    mode: 'create',
    entityId: 'e1',
    hasStoredPassword: false,
    hasStoredPrivateKey: false,
    hasStoredAttachment: false,
    hasStoredImage: false,
    hasStoredVpnConfig: false,
    hasStoredDbConnection: false,
    hasStoredTotp: false,
    hasStoredHostKey: false,
    keyCandidates: [],
    jumpCandidates: [],
    dependencyFolders: [],
    dependencyColors: {},
    ...overrides,
  } as EntityFormOptions;
}

const SECRET = 'hunter2-SUPER-SECRET-VALUE';

test('a stored password is NEVER written into the page — only the fact that one exists', () => {
  // The whole discipline. An empty field means "keep"; the value stays in the vault.
  const html = renderHtml(
    options({
      mode: 'edit',
      hasStoredPassword: true,
      initial: { id: 'e1', name: 'prod', kind: 'credential', password: SECRET } as unknown as EntityMetadata,
    }),
  );

  assert.ok(!html.includes(SECRET), 'the secret reached the page');
  assert.match(html, /id="password"/, 'the field is still there to type a new one into');
});

test('the DB connection string IS prefilled — the one deliberate exception', () => {
  // Stated as a test rather than a comment, because it is the exception a later reader would
  // otherwise "fix" into consistency and make the field uneditable.
  const connection = 'postgresql://me:hunter2@db.corp.com:5432/app';
  const html = renderHtml(
    options({ mode: 'edit', hasStoredDbConnection: true, initialDbConnection: connection }),
  );

  assert.ok(html.includes(connection), 'otherwise it cannot be edited, only replaced blind');
});

test('an entity name containing markup is ESCAPED, not rendered', () => {
  // The name comes from a synced vault, so it is not necessarily this person's own text.
  const html = renderHtml(
    options({
      mode: 'edit',
      initial: { id: 'e1', name: '<script>alert(1)</script>', kind: 'credential' } as unknown as EntityMetadata,
    }),
  );

  assert.ok(!html.includes('<script>alert(1)</script>'), 'the tag survived into the page');
  assert.ok(html.includes('&lt;script&gt;'), 'it is shown as text');
});

test('the page carries a CSP that allows only its OWN nonced script', () => {
  const html = renderHtml(options());

  const csp = /content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-([A-Za-z0-9_-]+)';"/.exec(html);
  assert.ok(csp !== null, 'the policy is present');
  assert.ok(html.includes(`nonce="${csp[1]}"`), 'and the one script tag carries that nonce');
});

test('an editable entity offers "Keep as is" for its lifetime; a new one does not', () => {
  // Re-saving an entity must not silently reset an expiry the person set earlier.
  const expiring = renderHtml(
    options({
      mode: 'edit',
      initial: { id: 'e1', name: 'x', kind: 'credential', expiresAt: Date.now() + 86_400_000 } as unknown as EntityMetadata,
    }),
  );
  const fresh = renderHtml(options());

  assert.match(expiring, /Keep as is/);
  assert.ok(!fresh.includes('Keep as is'), 'nothing to keep on a new entity');
});

test('a stored card NEVER reaches the page — not the number, not the CVV, not the PIN', () => {
  // The rule this page has, extended to the ninth kind. The card fields are delivered by message
  // after the webview asks for them, exactly as an attachment's content is; putting them in the HTML
  // would put them in a string that is built, logged and diffed by things that are not the webview.
  const card = renderHtml(
    options({
      mode: 'edit',
      initial: {
        id: 'e1',
        name: 'visa',
        kind: 'payment',
        paymentForm: 'card',
        number: SECRET,
        cvv: SECRET,
        pin: SECRET,
      } as unknown as EntityMetadata,
    }),
  );

  assert.ok(!card.includes(SECRET), 'a card value reached the page');
  assert.match(card, /id="cardNumber"/, 'the fields are there to type into');
  assert.match(card, /id="cardCvv" type="password"/, 'and the two that matter are hidden as you type');
  assert.match(card, /id="cardPin" type="password"/);
});






















function askedIds(html: string): string[] {
  return MCP_ASK_CHOICES.map((one) => one.id).filter((id) => checkedTag(html, id));
}

/** The whole `<input>` tag for one id, and whether it carries `checked`. */
function checkedTag(html: string, id: string): boolean {
  const at = html.indexOf(`<input id="${id}"`);
  return at >= 0 && html.slice(at, html.indexOf('>', at)).includes(' checked');
}

function askLabel(html: string, id: string): string {
  return new RegExp(`<label for="${id}">([^<]*)</label>`).exec(html)?.[1] ?? '(no label)';
}

test('an inheriting entry under a never-ask folder shows Inherit — never Ask every time', () => {
  const html = renderHtml(options({ inheritedAsk: { ask: 'never', from: 'Projects' } }));

  assert.deepEqual(askedIds(html), ['mcpAskInherit'], 'the default was shown where a folder had answered');
  assert.match(askLabel(html, 'mcpAskInherit'), /Projects/);
  assert.match(askLabel(html, 'mcpAskInherit'), /never ask/);
});

/** The hint paragraph under the forward-agent checkbox of an SSH entry's form, as HTML (the phrases read have no tags). */
function forwardAgentHint(): string {
  const html = renderHtml(options({ lockedKind: 'ssh' } as Partial<EntityFormOptions>));
  const after = html.slice(html.indexOf('for="agentForward"'));
  const hint = /<p class="hint">([\s\S]*?)<\/p>/.exec(after);
  assert.ok(hint, 'a hint paragraph follows the forward-agent checkbox');
  return hint[1];
}

test('the_forward_agent_hint_says_the_remote_host_can_sign_without_asking_inside_an_allow_window', () => {
  // #259: the hint used to say every request "still asks you", which is false inside an allow window.
  // The lengths are read from the constants the agent enforces, never retyped.
  const hint = forwardAgentHint();
  const minutes = ALLOW_WINDOW_MS / 60_000;
  const hours = MAX_WINDOW_MS.login / 3_600_000;
  assert.match(hint, /can ask your agent to sign/, 'names what the remote host can do');
  assert.match(hint, /allow window/i, 'names the window as the exception');
  assert.match(hint, /without asking/, 'says the window signs without a prompt');
  assert.ok(hint.includes(`${minutes} minutes for any signature`), `the ${minutes}-minute window covers any signature`);
  assert.ok(hint.includes(`${hours} hours for SSH logins`), `the ${hours}-hour window covers SSH logins`);
});

test('the_forward_agent_hint_promises_no_more_than_the_mark_gives_it_names_what_carries_no_mark', () => {
  // The plan round's finding 0: the exclusion is only for forwarding a cooperating client MARKED. What sends no mark
  // is named, and the hint says a longer window still covers it.
  const hint = forwardAgentHint();
  for (const unmarked of ['older <code>ssh</code>', 'another client', '<code>ssh -R</code>', 'container mount', '<code>socat</code>']) {
    assert.ok(hint.includes(unmarked), `names "${unmarked}":\n${hint}`);
  }
  assert.match(hint, /sends? no mark/, 'says why');
  assert.match(hint, /longer window still covers/, 'and what follows from it');
});
