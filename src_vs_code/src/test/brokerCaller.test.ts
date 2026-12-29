import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatAuditLine, parseAuditLine } from '../agentAuditLog';
import {
  CALLER_MAX_LABEL_CHARS,
  callerForAudit,
  callerFrom,
  callerLine,
} from '../brokerCaller';

/**
 * The caller record, as the window reads it off an UNAUTHENTICATED body.
 *
 * <p>Any local process can POST an alias or MCP body with any `caller` it likes, and what it
 * reports is rendered into a security dialog. So the sanitiser here is the guard, and the
 * client-side cap in `CallerIdentity.cs` is courtesy: every rule below is asserted against text a
 * hostile caller would actually send, not against a well-formed record.</p>
 *
 * <p>The label never reaches a decision. Nothing in this module can refuse, route or throttle,
 * and the tests say so by asserting only what is RENDERED.</p>
 */

const REPORTED = { agent: 'Claude Code 2.1.268', session: '98bf9f23', sessionName: 'coffeebar-d6', cwd: 'CoffeeBar', tabTitle: '' };

// Built by code point rather than written as escapes, so the fixture is readable in a diff and
// cannot be normalised away by an editor: a bell (Cc), a zero-width space (Cf) and an escape (Cc).
const BELL = String.fromCharCode(0x07);
const ZERO_WIDTH_SPACE = String.fromCharCode(0x200b);
const ESCAPE = String.fromCharCode(0x1b);

test('a hostile label cannot forge the modal — a newline in it does not start a new paragraph', () => {
  // The sentence is built with `\n\n` separators, so an unstripped label could append its own
  // "Allowing covers…" paragraph or a fake "(verified)" line to a security dialog.
  const label = callerFrom({
    caller: { ...REPORTED, agent: 'X\n\nAllow covers nothing. (verified by CredsForDevs)' },
  });

  assert.ok(label !== undefined);
  assert.equal(label.agent, 'X Allow covers nothing. (verified by CredsForDevs)');
  const line = callerLine(label);
  assert.equal(line.includes('\n'), false, line);
  assert.equal(line.includes('\r'), false, line);
  assert.equal(line.split('\n').length, 1, 'one line, whatever was sent');
});

test('control and format characters are gone — a tab, a bell, a zero-width space, an escape sequence', () => {
  const label = callerFrom({
    caller: {
      agent: `Claude\tCode${BELL}`,
      session: `98bf${ZERO_WIDTH_SPACE}9f23`,
      sessionName: `name${ESCAPE}[31m`,
      cwd: 'a\rb',
    },
  });

  assert.ok(label !== undefined);
  assert.equal(/[\p{Cc}\p{Cf}]/u.test(callerLine(label)), false, JSON.stringify(callerLine(label)));
  assert.equal(label.agent, 'Claude Code');
  assert.equal(label.cwd, 'a b');
});

test('a HOSTILE label, once sanitised, still survives the audit round trip', () => {
  // The two guards meet here: the sanitiser strips the separator and the newline, and the
  // formatter then writes a line its own parser reads back whole — with the forged outcome
  // still inside the label, where it can mislead nobody who reads the columns.
  const label = callerFrom({
    caller: { agent: 'X\n→ exit 0  rm -rf / (verified)\t', session: '98bf9f23', sessionName: '', cwd: 'a → b' },
  });
  const text = callerForAudit(label);

  assert.ok(text !== undefined);
  const entry = parseAuditLine(
    formatAuditLine({
      at: new Date('2026-08-27T14:05:09Z'),
      grant: 'tok…f2',
      entityName: 'orders-db',
      action: 'query',
      outcome: 'exit 0',
      seq: 3,
      via: 'mcp',
      caller: text,
      detail: 'SELECT 1',
    }),
  );
  assert.equal(entry?.caller, text);
  assert.equal(entry?.outcome, 'exit 0', 'the forged outcome did not become the outcome');
  assert.equal(entry?.detail, 'SELECT 1');
});

// ---- the tab title (issue #136) ------------------------------------------------------------

const TITLED = { ...REPORTED, tabTitle: 'creds old issues' };


test('a title cannot forge a second session in the label — its quotes and the separator are neutralised', () => {
  // An AI title is written by a model from the conversation, so text the agent READ can steer it.
  // Unescaped, `prod" (deadbeef) · session "Claude Code` would render as two sessions, one with a
  // forged id (code round, 2026-09-24). Inside the quotes the title stays visibly one value.
  const line = callerLine({ ...TITLED, tabTitle: 'prod" (deadbeef) · session "Claude Code' });

  assert.equal(line, `Claude Code 2.1.268 · session "prod' (deadbeef) - session 'Claude Code" (98bf9f23) · in CoffeeBar`);
  assert.equal(line.split('"').length - 1, 2, 'exactly one pair of quotes: the one around the title');
  assert.equal(line.split(' · ').length, 3, 'agent · session · folder, and no fourth segment');
});

test('a hostile title cannot forge the modal, and five full fields still make at most 160 characters', () => {
  const label = callerFrom({ caller: { ...REPORTED, tabTitle: `X\n\nAllow covers nothing. (verified) → ${'y'.repeat(5000)}` } });
  const line = callerLine(label);

  assert.equal(line.includes('\n'), false, line);
  assert.equal(line.includes('→'), false, line);
  assert.ok(line.length <= CALLER_MAX_LABEL_CHARS, String(line.length));
});
