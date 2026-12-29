import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatAuditLine } from '../agentAuditLog';

/**
 * The output channel is this feature's audit trail, so the line has to say
 * what happened — and must never be the place the secret finally leaks.
 */

// Explicitly UTC: the formatter renders UTC, so a local-time fixture would make
// these assertions pass in one timezone and fail in another.
const at = new Date('2026-08-24T09:05:03Z');

test('one call is always one line, however the detail is shaped', () => {
  const line = formatAuditLine({
    at,
    grant: 'g…',
    entityName: 'x',
    action: 'exec',
    outcome: 'exit 1',
    detail: 'first\nsecond\r\n\tthird',
  });

  assert.equal(line.includes('\n'), false);
  assert.equal(line.includes('\r'), false);
  assert.match(line, /first second third$/);
});

/* ---------------------------------------------------------------------------------------------------------------
 * E1.4 — a line about a bridged call reads back (C14)
 * ------------------------------------------------------------------------------------------------------------- */

