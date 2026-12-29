import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeChanges, diffConfigs } from '../configDiff';

/**
 * What a colleague changed, by key.
 *
 * <p>"The config changed" is what a sync says today, and it is what makes a shared config
 * something you accept rather than something you review. Somebody added a connection string, or
 * moved a port, or removed a flag you were relying on — three different days, and a line diff of
 * a reformatted document tells you none of them.</p>
 */

const BEFORE = JSON.stringify(
  {
    ConnectionStrings: { Default: 'Server=localhost' },
    Serilog: { MinimumLevel: { Default: 'Information' } },
    Port: 5432,
  },
  null,
  2,
);

test('the description NEVER carries a value — only which keys moved', () => {
  // This text goes to a toast, an output channel, a line somebody screenshots. A config holds
  // connection strings and passwords; which keys moved is the reviewable half and carries none.
  const after = BEFORE.replace('Server=localhost', 'Server=prod;Password=hunter2');

  const text = describeChanges(diffConfigs('json', BEFORE, after));

  assert.match(text, /ConnectionStrings:Default/);
  assert.equal(text.includes('hunter2'), false, 'a password reached a notification');
  assert.equal(text.includes('Server='), false, 'a value reached a notification');
});
