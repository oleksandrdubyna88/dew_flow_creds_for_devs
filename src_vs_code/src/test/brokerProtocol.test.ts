import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_EXEC_TIMEOUT_MS,
  MAX_EXEC_TIMEOUT_MS,
  MIN_EXEC_TIMEOUT_MS,
  clampExecTimeout,
} from '../brokerProtocol';

test('a requested timeout is clamped into the broker band, never trusted', () => {
  assert.equal(clampExecTimeout(undefined), DEFAULT_EXEC_TIMEOUT_MS);
  assert.equal(clampExecTimeout('60000'), DEFAULT_EXEC_TIMEOUT_MS);
  assert.equal(clampExecTimeout(Number.NaN), DEFAULT_EXEC_TIMEOUT_MS);
  assert.equal(clampExecTimeout(Number.POSITIVE_INFINITY), DEFAULT_EXEC_TIMEOUT_MS);
  assert.equal(clampExecTimeout(0), MIN_EXEC_TIMEOUT_MS);
  assert.equal(clampExecTimeout(-5), MIN_EXEC_TIMEOUT_MS);
  assert.equal(clampExecTimeout(7 * 24 * 3600_000), MAX_EXEC_TIMEOUT_MS);
  assert.equal(clampExecTimeout(45_000), 45_000);
  assert.equal(clampExecTimeout(45_000.6), 45_001);
});
