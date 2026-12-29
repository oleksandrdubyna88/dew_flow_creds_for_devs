import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configFields, withFieldValues } from '../configFields';

test('editing one value changes exactly that value and nothing else', () => {
  const body = '{\n  "ConnectionStrings": {\n    "Default": "Server=localhost"\n  },\n  "Port": 5432\n}\n';
  const fields = configFields('json', body) ?? [];
  const target = fields.find((f) => f.path === 'ConnectionStrings:Default');
  assert.notEqual(target, undefined);

  const next = withFieldValues(body, [{ field: target!, value: 'Server=prod' }]);

  assert.equal(
    next,
    '{\n  "ConnectionStrings": {\n    "Default": "Server=prod"\n  },\n  "Port": 5432\n}\n',
  );
});

test('two edits in one pass do not disturb each other', () => {
  // Splicing shifts every offset after the cut, so edits are applied from the end backwards. Two
  // edits where the EARLIER one grows is the case that catches a left-to-right implementation.
  const body = '{"a": "x", "b": "y"}';
  const fields = configFields('json', body) ?? [];

  const next = withFieldValues(body, [
    { field: fields[0], value: 'a much longer value' },
    { field: fields[1], value: 'z' },
  ]);

  assert.equal(next, '{"a": "a much longer value", "b": "z"}');
});

test('a string value is written back escaped, so a quote cannot break the document', () => {
  const body = '{"pw": "old"}';
  const fields = configFields('json', body) ?? [];

  const next = withFieldValues(body, [{ field: fields[0], value: 'he said "hi"\\ok' }]);

  assert.equal(JSON.parse(next).pw, 'he said "hi"\\ok');
});

test('editing an env value keeps the comments, the blanks and the export', () => {
  const body = '# a note\nDB_PASSWORD=old\n\nexport PORT=5432\n';
  const fields = configFields('env', body) ?? [];
  const target = fields.find((f) => f.path === 'PORT');

  const next = withFieldValues(body, [{ field: target!, value: '6000' }]);

  assert.equal(next, '# a note\nDB_PASSWORD=old\n\nexport PORT=6000\n');
});
