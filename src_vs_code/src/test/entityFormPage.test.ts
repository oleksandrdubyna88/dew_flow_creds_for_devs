import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderHtml } from '../entityFormPage';
import { formPageScript } from '../entityFormScript';
import { renderFolderHtml } from '../folderFormPage';
import {
  COLUMN_MAX_PX,
  GROUP_GAP_PX,
  PAGE_MAX_WIDTH_PX,
  THREE_COLUMN_AT,
  THREE_COLUMN_PAGE_MAX_PX,
  TWO_COLUMN_AT,
} from '../webviewHtml';
import { ENTITY_KINDS, EntityMetadata } from '../types';
import { MCP_ASK_CHOICES, MCP_SWITCHES } from '../mcpSwitches';
import type { EntityFormOptions } from '../entityFormPanel';
import { MAX_WINDOW_MS } from '../allowWindows';
import { ALLOW_WINDOW_MS } from '../agentConsent';
import { SESSION_BIND_SINCE } from '../sshAgentProtocol';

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

test('a stored private key is never written into the page either', () => {
  const html = renderHtml(
    options({
      mode: 'edit',
      hasStoredPrivateKey: true,
      initial: { id: 'e1', name: 'k', kind: 'sshkey', privateKey: SECRET } as unknown as EntityMetadata,
    }),
  );

  assert.ok(!html.includes(SECRET));
  assert.match(html, /<textarea id="privateKey"/);
});

test('a stored VPN config is never written into the page', () => {
  const html = renderHtml(
    options({
      mode: 'edit',
      hasStoredVpnConfig: true,
      initial: { id: 'e1', name: 'v', kind: 'vpn', vpnConfig: SECRET } as unknown as EntityMetadata,
    }),
  );

  assert.ok(!html.includes(SECRET));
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

test('a stored TOTP seed is never sent — only how it is configured', () => {
  // The description exists so the person can compare it against their authenticator app
  // WITHOUT the seed leaving the vault.
  const html = renderHtml(
    options({
      mode: 'edit',
      hasStoredTotp: true,
      storedTotpDescription: 'GitHub · 6 digits · SHA1 · every 30 s',
      initial: { id: 'e1', name: 't', kind: 'credential', totpSecret: SECRET } as unknown as EntityMetadata,
    }),
  );

  assert.ok(!html.includes(SECRET));
  assert.match(html, /6 digits/);
});

test('EVERY entity kind is offered — the selector is built from the list, not retyped', () => {
  // The `script` defect: a hand-written copy kept offering six kinds, and a browser with no
  // matching option shows the first, so a script entity announced itself as a Credential.
  const html = renderHtml(options());

  for (const kind of ENTITY_KINDS) {
    assert.ok(html.includes(`<option value="${kind}"`), `${kind} is offered`);
  }
});

test('the kind the folder dictates is the one selected', () => {
  const html = renderHtml(options({ lockedKind: 'ssh' } as Partial<EntityFormOptions>));

  assert.match(html, /<option value="ssh" selected>/);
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

test('a quote in a field value cannot break out of its attribute', () => {
  // `value="…"` is where an unescaped quote turns a name into an event handler.
  const html = renderHtml(
    options({
      mode: 'edit',
      initial: { id: 'e1', name: 'x" onload="alert(1)', kind: 'credential' } as unknown as EntityMetadata,
    }),
  );

  assert.ok(!html.includes('onload="alert(1)"'), html.slice(0, 200));
});

test('the page carries a CSP that allows only its OWN nonced script', () => {
  const html = renderHtml(options());

  const csp = /content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-([A-Za-z0-9_-]+)';"/.exec(html);
  assert.ok(csp !== null, 'the policy is present');
  assert.ok(html.includes(`nonce="${csp[1]}"`), 'and the one script tag carries that nonce');
});

test('every render gets a FRESH nonce', () => {
  // A reused nonce is not a nonce; it would let a cached or injected script from an earlier
  // render execute in a later one.
  const first = /nonce-([A-Za-z0-9_-]+)/.exec(renderHtml(options()));
  const second = /nonce-([A-Za-z0-9_-]+)/.exec(renderHtml(options()));

  assert.notEqual(first?.[1], second?.[1]);
});

test('there is no unnonced inline script anywhere in the page', () => {
  // One `<script>` without the nonce is a CSP that silently does nothing.
  const html = renderHtml(options());

  const scripts = html.match(/<script[^>]*>/g) ?? [];
  assert.ok(scripts.length > 0, 'the page does have a script');
  for (const tag of scripts) {
    assert.match(tag, /nonce="/, tag);
  }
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

test('a create form and an edit form are distinguishable', () => {
  const created = renderHtml(options({ mode: 'create' }));
  const edited = renderHtml(options({ mode: 'edit', entityId: 'e1' }));

  assert.notEqual(created.length, edited.length);
});

test('a vpn config file name is shown so the person knows what is being replaced', () => {
  const html = renderHtml(
    options({
      mode: 'edit',
      hasStoredVpnConfig: true,
      initial: { id: 'e1', name: 'v', kind: 'vpn', vpnConfigFileName: 'office.ovpn' } as unknown as EntityMetadata,
    }),
  );

  assert.match(html, /office\.ovpn/);
});

test('an entity with no details at all still renders a usable form', () => {
  // The create path passes no initial; a throw here would mean the New Entity command is dead.
  assert.doesNotThrow(() => renderHtml(options()));
  assert.ok(renderHtml(options()).length > 1000);
});

test('the form says WHICH entity it is editing, not just that it is editing one', () => {
  // "Edit entity" over a form with forty fields answers a question nobody asked. Two windows
  // open on two entries of the same kind were told apart only by the tab title.
  const html = renderHtml(
    options({
      mode: 'edit',
      entityId: 'e9',
      initial: {
        id: 'e9',
        name: 'proxy-toolbox',
        isSshEnabled: true,
        host: '203.0.113.10',
        user: 'ubuntu',
      },
    }),
  );

  assert.match(html, /<h2>Edit: proxy-toolbox/);
  // The kind, because two entries can share a name and differ in what they are.
  assert.match(html, /class="kindChip">ssh</);
  // A new entity has nothing to NAME yet, but it always has a kind — and when the folder fixes the
  // kind there is no choice to make, so the heading is the only place it registers. It said only
  // "New entity", and a person adding six terminal commands in a row had nothing telling them what
  // they were creating.
  const created = renderHtml(options({ mode: 'create' }));
  assert.match(created, /<h2>New /);
  assert.match(created, /class="kindChip">credential</, 'the kind, in the same chip the edit heading uses');
});

test('an entity name is escaped in the heading, like everywhere else it is shown', () => {
  // A name is text somebody typed, and it reaches this page as markup. The rest of the form
  // escapes; a heading that did not would be the one hole in it.
  const html = renderHtml(
    options({
      mode: 'edit',
      entityId: 'e10',
      initial: { id: 'e10', name: '<img src=x onerror=alert(1)>', isSshEnabled: false },
    }),
  );

  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x/);
});

test('the agent group is its own third column slot, last in one-column order (T24a)', () => {
  const html = renderHtml(options());
  const agent = html.indexOf('id="agentGroup"');
  const additional = html.indexOf('id="additionalGroup"');
  assert.ok(agent !== -1 && additional !== -1);
  assert.ok(agent > additional, 'markup order: main, additional, agent — the one-column order');
  const agentBlock = html.slice(agent, html.indexOf('</div>', html.indexOf('mcpSection')));
  assert.ok(agentBlock.includes('mcpSection'), 'the MCP section lives in the agent group');
  assert.ok(html.includes('#agentGroup { grid-column: 3;'), 'the third column exists at width');
  assert.ok(html.includes(`min-width: ${THREE_COLUMN_AT}px`), 'the three-column breakpoint is the shared constant');
  assert.ok(
    html.includes(`body { max-width: ${THREE_COLUMN_PAGE_MAX_PX}px; }`),
    'the page widens with its third column — three FULL columns, not three squeezed into two (owner, 2026-08-28)',
  );
});

test('a column keeps its two-column width when the third one comes — the page grows by a column and a gap', () => {
  assert.equal(COLUMN_MAX_PX, (PAGE_MAX_WIDTH_PX - GROUP_GAP_PX) / 2);
  assert.equal(THREE_COLUMN_PAGE_MAX_PX, COLUMN_MAX_PX * 3 + GROUP_GAP_PX * 2);
  assert.ok(THREE_COLUMN_AT >= THREE_COLUMN_PAGE_MAX_PX, 'no third column before the window can hold three full ones');
  assert.ok(THREE_COLUMN_AT > TWO_COLUMN_AT && PAGE_MAX_WIDTH_PX >= TWO_COLUMN_AT);
});

test('the card fieldset is in the markup, and the generated script is what gates it', () => {
  // Written first as "renders for a payment and for no other kind", which failed — and the failure
  // was right: EVERY fieldset is always in the markup, and `formVisibilityScript` shows or hides it.
  // That is the design (one page, one script, no per-kind rendering), so the assertion that means
  // something is that the markup exists AND the ladder knows about it.
  const html = renderHtml(options({ initial: { id: 'e1', name: 'visa', kind: 'payment' } as EntityMetadata }));

  assert.match(html, /id="cardSection"/, 'a payment can hold a card');
  assert.match(html, /id="paymentForm"/, 'and can choose which form it is');
  assert.ok(
    html.includes("kind === 'payment'"),
    'the visibility ladder narrows by kind — generated from FORM_SECTIONS, not written by hand',
  );
  assert.ok(
    html.includes("val('paymentForm') === 'card'"),
    'and the card fieldset is narrowed a second time by the FORM, which is the whole point',
  );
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

test('the form selector offers every form the model has, and nothing else', () => {
  const html = renderHtml(options({ initial: { id: 'e1', name: 'x', kind: 'payment' } as EntityMetadata }));
  for (const form of ['card', 'bank', 'phrase']) {
    assert.ok(html.includes(`value="${form}"`), `${form} cannot be chosen`);
  }
});

test('a kind picked BEFORE the form opens is selected, with the selector still editable and no folder hint (issue #57)', () => {
  // From a Team row there is no folder, so the kind used to be a silent default of `credential`
  // and the heading read as a restriction. `initialKind` opens the form on the picked kind and
  // leaves the selector alive; `lockedKind` — a folder's type — still wins when both are given,
  // because a folder's type is a fact about where the entity lives, not a suggestion.
  const picked = renderHtml(options({ initialKind: 'db' } as Partial<EntityFormOptions>));

  assert.ok(picked.includes('<option value="db" selected>'), 'the picked kind is the selected one');
  assert.ok(!picked.includes('<select id="entityType" disabled>'), 'the selector stays editable');
  assert.ok(!picked.includes('fixed by the folder'), 'no folder dictated this kind, so no hint says one did');
  assert.ok(picked.includes('New entity<span class="kindChip">db</span>'), 'and the heading names it');

  const both = renderHtml(options({ lockedKind: 'ssh', initialKind: 'db' } as Partial<EntityFormOptions>));
  assert.ok(both.includes('<option value="ssh" selected>'), 'a folder type outranks a pick');
  assert.ok(both.includes('<select id="entityType" disabled>'));
});

test('every env row says WHERE the value goes — new integrated terminals, this window, never a file (issue #48)', () => {
  // The label said "in terminals" with no qualifier, and the report that followed expected the
  // value in `.bashrc`. The mechanism is VS Code's environment collection and nothing else.
  const html = renderHtml(options());

  const rows = (html.match(/class="check envRow"/g) ?? []).length;
  const hints = (html.match(/opened after saving, in this window only/g) ?? []).length;
  assert.ok(rows > 0, 'the default form renders at least one env row, or this test checks nothing');
  assert.equal(hints, rows, 'one hint under every env row');
  assert.ok(html.includes('Expose this secret in new integrated terminals as env variable'), 'the label carries the qualifier');
  assert.ok(html.includes('Never to a file, never to a shell outside VS Code.'), 'and the hint says what it never does');
});

/**
 * The structural lint behind #54: a button that sits under a field TOUCHES it.
 *
 * <p>The form has no margin on `button`, no row primitive of its own, and its fields are
 * `width: 100%` — so `<select>…</select><button>` renders the button flush against the box
 * above it, and a `<select>` in a plain block pushes it onto the next line entirely. That is
 * one class of defect with eleven sites, and eleven patches would be eleven places for the
 * twelfth to appear. The rule is therefore structural: a field and the button after it belong
 * to a spacing wrapper — `.line`, `.genRow`, `.actions` or `.buttons` — and anything else is
 * reported here rather than found in a screenshot.</p>
 *
 * <p>What separates the pair is deliberately NOT literal adjacency (plan round): closing tags,
 * a `</label>`, an inline run of helper text and a self-closing `<input …/>` all leave the pair
 * a pair. `</select></div><button>` is the SSH key form's Generate key pair — the row closes and
 * the button drops out of it, which reads as structured markup and renders flush. What DOES end
 * the pair is a block element or ordinary prose between them, because that is a gap on screen.</p>
 */
const SPACING_WRAPPERS = ['line', 'genRow', 'actions', 'buttons'];

/** Void elements never open a wrapper — an `<input>` has no children to space. */
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'hr', 'img', 'input', 'link', 'meta', 'source']);

/** Inline elements do not separate a field from its button; they sit on the same line as both. */
const INLINE_TAGS = new Set(['a', 'b', 'code', 'em', 'i', 'kbd', 'label', 'small', 'span', 'strong', 'sub', 'sup']);

/**
 * The tags that END a field, matching the stylesheet's own themed set: a checkbox, a radio and
 * a file picker are excluded there and are not what a button collides with here either.
 */
const FIELD_END = /^(?:<\/select>|<\/textarea>|<input\b(?![^>]*type="(?:checkbox|radio|file)"))/;

interface OpenTag {
  name: string;
  classes: string[];
}

interface CrampState {
  /** The elements currently open, outermost first. */
  stack: OpenTag[];
  /** Whether the last field is still unseparated from whatever comes next. */
  afterField: boolean;
  offenders: string[];
}

function tagName(tag: string): string {
  return (/^<\/?([a-zA-Z][a-zA-Z0-9]*)/.exec(tag)?.[1] ?? '').toLowerCase();
}

function classesOf(tag: string): string[] {
  const match = /\bclass="([^"]*)"/.exec(tag);
  return match === null ? [] : match[1].split(/\s+/);
}

function isSpacingWrapper(open: OpenTag): boolean {
  return open.classes.some((name) => SPACING_WRAPPERS.includes(name));
}

/**
 * Whether this button's OWN container is a spacing wrapper — its parent, not any ancestor.
 *
 * <p>A `.line` gives a gap to its own children and to nobody else's, so
 * `<div class="line"><div><select></select><button>…</button></div></div>` satisfies an ancestor
 * test while rendering the button flush against the box above it. That is this lint's whole
 * subject, wrapped in one more div.</p>
 */
function spacedByItsOwnParent(state: CrampState): boolean {
  const parent = state.stack[state.stack.length - 1];
  return parent !== undefined && isSpacingWrapper(parent);
}

function insideInlineRun(state: CrampState): boolean {
  return state.stack.some((open) => INLINE_TAGS.has(open.name));
}

/**
 * Comments and the page script are not markup — and the script is full of `<` inside strings.
 *
 * <p>Scanned by INDEX rather than by regular expression, deliberately. A pattern like
 * `/<script[\s\S]*?<\/script>/` is a bad HTML filter, which code scanning is right to say even
 * though what this reads is markup this build generated for a test. The objection is not that it
 * fails here; it is that the SHAPE is one somebody copies to a place where the input is not ours.
 * Cutting between two indexes has no such shape to copy.</p>
 */
function markupOnly(html: string): string {
  return cutBetween(cutBetween(html, '<!--', '-->'), '<script', '</script>');
}

/** Everything outside every `open … close` span; an unterminated final span is dropped with its tail. */
function cutBetween(text: string, open: string, close: string): string {
  const kept: string[] = [];
  let at = 0;
  for (let start = text.indexOf(open, at); start >= 0; start = text.indexOf(open, at)) {
    kept.push(text.slice(at, start));
    const end = text.indexOf(close, start + open.length);
    if (end < 0) {
      return kept.join('');
    }
    at = end + close.length;
  }
  return `${kept.join('')}${text.slice(at)}`;
}

function stepText(state: CrampState, token: string): void {
  if (token.trim() !== '' && !insideInlineRun(state)) {
    state.afterField = false;
  }
}

function stepClosing(state: CrampState, token: string): void {
  state.stack.pop();
  state.afterField = state.afterField || FIELD_END.test(token);
}

function recordIfCramped(state: CrampState, token: string): void {
  if (tagName(token) !== 'button' || !state.afterField) {
    return;
  }
  // The IMMEDIATE container, not any ancestor. A `.line` gives a gap to its OWN children and to
  // nobody else's, so `<div class="line"><div><select></select><button>…</button></div></div>`
  // satisfies an ancestor test while rendering the button flush against the box above it — the
  // exact defect this lint exists to catch, wrapped in one more div (found by the automated
  // reviewer on the pull request).
  if (spacedByItsOwnParent(state)) {
    return;
  }
  state.offenders.push(token);
}

/** Void and self-closing tags have no children, so they never become a wrapper. */
function pushFrame(state: CrampState, token: string): void {
  const name = tagName(token);
  if (name === '' || VOID_TAGS.has(name) || token.endsWith('/>')) {
    return;
  }
  state.stack.push({ name, classes: classesOf(token) });
}

function stepOpening(state: CrampState, token: string): void {
  recordIfCramped(state, token);
  state.afterField = FIELD_END.test(token) || (state.afterField && INLINE_TAGS.has(tagName(token)));
  pushFrame(state, token);
}

function stepToken(state: CrampState, token: string): void {
  if (!token.startsWith('<')) {
    stepText(state, token);
    return;
  }
  if (token.startsWith('</')) {
    stepClosing(state, token);
    return;
  }
  stepOpening(state, token);
}

/** Every button that follows a field without a block element or a line of prose between them. */
function crampedButtons(html: string): string[] {
  const state: CrampState = { stack: [], afterField: false, offenders: [] };
  for (const token of markupOnly(html).match(/<[^>]*>|[^<]+/g) ?? []) {
    stepToken(state, token);
  }
  return state.offenders;
}

test('no button anywhere in a form sits flush against the field above it (#54)', () => {
  const offenders = new Set<string>();
  const collect = (html: string): void => {
    for (const button of crampedButtons(html)) {
      offenders.add(button);
    }
  };

  for (const kind of ENTITY_KINDS) {
    collect(renderHtml(options({ lockedKind: kind })));
    // The edit render too: some sections only exist once there is something stored to edit.
    collect(renderHtml(options({ mode: 'edit', initial: { id: 'e1', name: 'sample', kind } as EntityMetadata })));
  }
  // The folder form is linted by the same rule: it has no field/button pair today, and this is
  // what keeps that true now that it renders through the shared chrome.
  collect(renderFolderHtml({ name: 'Databases', entryCount: 3, inTrash: false }));

  assert.deepEqual(
    [...offenders],
    [],
    `these buttons touch the field above them — wrap each pair in .line / .genRow / .actions: ${[...offenders].join('  ')}`,
  );
});

test('the cramped-button scanner still finds a button nobody wrapped', () => {
  // The prohibition above is a control only while its scan still MATCHES things. Replace
  // `crampedButtons` with `return []` and it passes forever, enforcing nothing and never going
  // red to say so — the failure mode `testing.md` names in *a structural test that matches
  // nothing passes forever*. So the scan gets a second test, over markup whose answer is known
  // by construction: three shapes it must report, and the same three inside each spacing
  // wrapper, which it must not.
  const pairs = [
    '<select></select>\n<button id="x">Generate key pair</button>',
    '<textarea></textarea><button>Split pasted address</button>',
    '<input id="a"> <button>Add a line</button>',
  ];

  for (const pair of pairs) {
    const reported = crampedButtons(`<form>${pair}</form>`);
    assert.equal(
      reported.length,
      1,
      `the scan no longer sees a button flush against the field above it — it reports ${reported.length} for ${JSON.stringify(pair)}`,
    );
    // Derived from the wrapper list the scan itself reads, so a fourth wrapper cannot be added
    // without this half covering it.
    for (const wrapper of SPACING_WRAPPERS) {
      assert.deepEqual(
        crampedButtons(`<form><div class="${wrapper}">${pair}</div></form>`),
        [],
        `a pair wrapped in .${wrapper} was reported as cramped: ${JSON.stringify(pair)}`,
      );
      // And the nested case, which an ANCESTOR test cannot tell from the one above it. A `.line`
      // gives a gap to its own children and to nobody else's, so a plain div between the wrapper
      // and the pair renders the button flush against the field — this lint's whole subject,
      // wrapped in one more div (found by the automated reviewer on the pull request).
      assert.equal(
        crampedButtons(`<form><div class="${wrapper}"><div>${pair}</div></div></form>`).length,
        1,
        `a pair nested one div INSIDE .${wrapper} went unreported: ${JSON.stringify(pair)}`,
      );
    }
  }
});

test('the shared header carries the three ids both forms bind', () => {
  // Save, Cancel and the error line are a contract, not decoration: a header that renders
  // beautifully and posts nothing on Save is the regression a builder invites.
  const html = renderHtml(options());
  for (const id of ['save', 'cancel', 'error']) {
    assert.ok(html.includes(`id="${id}"`), `the entity form's header lost id="${id}"`);
  }
});

/**
 * The consent cadence on the entity form (#95, S3.2).
 *
 * <p>One guard carries this story: an entry under a folder set to never-ask must NOT show *Ask
 * every time* selected. The default belongs to the END of the walk, so an entry with no answer of
 * its own is subject to the folder's — and a form saying otherwise would be telling somebody the
 * opposite of what the door is about to do, on the screen they check before trusting it.</p>
 */
/** A typed entity, with no cast: a new required field must break this file rather than pass through. */
function entity(extra: Partial<EntityMetadata>): EntityMetadata {
  return { id: 'e1', name: 'prod', kind: 'credential', isSshEnabled: false, ...extra };
}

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

test('an entry with its own answer shows it checked, and Inherit still names what it would inherit', () => {
  const html = renderHtml(
    options({
      initial: entity({ mcp: { ask: 'every12h' } }),
      inheritedAsk: { ask: 'never', from: 'Projects' },
    }),
  );

  assert.deepEqual(askedIds(html), ['mcpAskEvery12h']);
  assert.match(askLabel(html, 'mcpAskInherit'), /Projects&quot; says: never ask|Projects" says: never ask/);
});

test('with nothing above, the Inherit option names no folder and says what happens instead', () => {
  const html = renderHtml(options());

  assert.deepEqual(askedIds(html), ['mcpAskInherit']);
  assert.doesNotMatch(askLabel(html, 'mcpAskInherit'), /Inherit from/);
  assert.match(askLabel(html, 'mcpAskInherit'), /ask every time/);
});

test('the group sits after the tenth switch and before the doors footer', () => {
  // With a door actually live, so the footer is RENDERED — with none, `agentDoorsHtml` answers an
  // empty string and the only `agentDoors` in the page is a CSS class in the stylesheet above it,
  // which would make this assertion pass or fail for a reason that has nothing to do with order.
  const html = renderHtml(
    options({ agentDoors: { cliAliases: ['prod'], codeAccess: false, bridgeOpen: false, wslRelay: false, standingConsent: false } }),
  );

  const lastSwitch = html.indexOf(`id="${MCP_SWITCHES[MCP_SWITCHES.length - 1].id}"`);
  const group = html.indexOf('id="mcpAskInherit"');
  const doors = html.indexOf('class="agentDoors"');
  assert.ok(lastSwitch > 0 && group > lastSwitch, 'the cadence is not below the switches it qualifies');
  assert.ok(doors > 0, 'the doors footer did not render, so this proves nothing about order');
  assert.ok(group < doors, 'the cadence is below the doors footer that summarises them');
});

test('the sentence is per HALF: an entry can set one axis and inherit the other', () => {
  // One line, four states. A record of `{ ask: 'never' }` used to make the whole section claim it
  // was set on this entry, switches included — the same defect the folder form's code round found.
  const neither = renderHtml(options());
  const ladderOnly = renderHtml(options({ initial: entity({ mcp: { use: true } }) }));
  const policyOnly = renderHtml(options({ initial: entity({ mcp: { ask: 'never' } }) }));
  const both = renderHtml(options({ initial: entity({ mcp: { use: true, ask: 'never' } }) }));

  assert.match(neither, /follows its folder/);
  assert.match(ladderOnly, /Switches set on this entry/);
  assert.match(ladderOnly, /consent setting follows the folder/);
  assert.match(policyOnly, /Consent set on this entry/);
  assert.match(policyOnly, /switches follow the folder/);
  assert.match(both, /Set on this entry\./);
});

test('the default is never merely UNCHECKED under a never-ask folder — it is not the answer shown', () => {
  // The negative half of the guard, said on its own: "Inherit is checked" and "Ask every time is
  // not" are two claims, and a rendering that checked both would satisfy only the first.
  const html = renderHtml(options({ inheritedAsk: { ask: 'never', from: 'Projects' } }));

  assert.equal(checkedTag(html, 'mcpAskAlways'), false, 'the default was offered as the chosen answer');
  assert.equal(checkedTag(html, 'mcpAskNever'), false, 'the inherited value was shown as a LOCAL choice');
  assert.equal(checkedTag(html, 'mcpAskInherit'), true);
});

test('the_form_hints_at_the_token_and_calls_the_wiring', () => {
  const html = renderHtml(options());
  assert.ok(html.includes('<code>{name}</code>'), 'the hint names the token');
  assert.ok(html.includes('id="commandPreviewRefusal"'), 'the note a refused name shows');

  const script = formPageScript('test-nonce-value', undefined);
  assert.ok(script.includes('wirePreviewName();'), 'the name field is listened to');
  assert.equal(script.split('function updatePreview').length - 1, 1, 'one preview function, not a copy beside the moved one');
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

test('the_forward_agent_hint_says_a_longer_window_does_not_cover_a_request_marked_as_forwarded', () => {
  // #271: the agent reads the mark `ssh` sends for agent forwarding, and a longer login window never covers such a request.
  const hint = forwardAgentHint();
  assert.ok(
    hint.includes(`does not cover a request that OpenSSH ${SESSION_BIND_SINCE} or newer on this computer marked as forwarded`),
    `the exclusion, and whose mark it rests on:\n${hint}`,
  );
  assert.equal(/up to \d+ hours for SSH logins\)\.<\/p>|signs without asking \(/.test(hint), false, 'the #259 sentence that put both windows in one bracket is gone');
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
