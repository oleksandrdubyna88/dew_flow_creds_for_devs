import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';

test('SW1: the manifest starts the extension in every window, also one that shows only the Explorer, or a bridge would not come back after a restart', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')) as { activationEvents?: string[] };
  assert.deepEqual(manifest.activationEvents, ['onStartupFinished']);
});
