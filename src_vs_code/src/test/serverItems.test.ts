import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import { BackupStatus } from '../orgBackupClient';
import { StoredAccount } from '../types';

/**
 * The Server section's four rows — what an administrator learns about the deployment without
 * opening a tab.
 *
 * <p>Pure, and tested through `loadWithVscode` the way `depTreeItems.test.ts` is: the module
 * imports `vscode` for `TreeItem`/`ThemeIcon`/`ThemeColor` and for nothing else, so every decision
 * below is a plain function of its arguments.</p>
 *
 * <p>The distinctions that are invisible until somebody uses the tree, and are therefore the point
 * of this file:</p>
 * <ul>
 *   <li>A section that could not be READ must not look like a healthy one. The scope row degrades
 *       with a warning icon and a reason, exactly as `teamScopeItem` does.</li>
 *   <li>A failed read KEEPS the last value, so version and footprint stay readable while the scope
 *       row says the answer is old. A cache of bare values could not express both.</li>
 *   <li>`Version: "unknown"` is a locally built server. Compared numerically it parses as `[0]` and
 *       every dev server would be announced as out of date.</li>
 *   <li>Backup has FIVE states, not two: a deployment with destinations saved and no key is not the
 *       same as one with neither, and neither is a server too old to have the feature.</li>
 * </ul>
 */

type Items = typeof import('../serverItems');

interface Item {
  label: string;
  collapsibleState: number;
  id?: string;
  contextValue?: string;
  iconPath?: { id: string; color?: { id: string } };
  description?: string;
  tooltip?: string;
  command?: { command: string; title: string; arguments?: unknown[] };
}

function world(): Items {
  return loadWithVscode<Items>('../serverItems', {
    TreeItem: class {
      id?: string;
      contextValue?: string;
      iconPath?: unknown;
      description?: string;
      tooltip?: unknown;
      command?: unknown;
      constructor(
        readonly label: string,
        readonly collapsibleState: number,
      ) {}
    },
    TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
    ThemeColor: class {
      constructor(readonly id: string) {}
    },
    ThemeIcon: class {
      constructor(
        readonly id: string,
        readonly color?: { id: string },
      ) {}
    },
  });
}

const ACCOUNT: StoredAccount = { accountId: 'a1', email: 'one@example.com', provider: 'microsoft' };


/** A fixed formatter, so the assertion is about the row and not about the runner's locale. */
const AT = (at: number): string => `stamped(${at})`;

function status(over: Partial<BackupStatus> = {}): BackupStatus {
  return {
    configured: true,
    keyState: 'Ready',
    scheduleHourUtc: 3,
    retentionDays: 30,
    lastRunAt: 1_757_000_000_000,
    lastResult: 'ok',
    lastError: '',
    running: false,
    localArchiveBytes: 10,
    localArchiveName: 'vault-2026-09-11.tar.gz.enc',
    configuredTargetKinds: ['s3', 'azure-blob'],
    targets: [],
    ...over,
  };
}


test('destinations saved with no key are a THIRD state, and the row must not hide it', () => {
  // `configured` is about the KEK — can this server seal an archive at all — not about
  // destinations. A deployment can have S3 saved and no key, and nothing would ever run.
  const { serverBackupItem } = world();

  const item = serverBackupItem({
    account: ACCOUNT,
    read: { value: status({ configured: false, configuredTargetKinds: ['s3'] }), at: 0 },
    at: AT,
  }) as Item;

  assert.equal(item.description, 'not configured · s3');
  assert.equal(item.iconPath?.id, 'warning');
});

/**
 * The code round's findings on the rows themselves.
 */

test('a read that did not land says so, and keeps the value it had', () => {
  // Three reviewers, independently: recording only successes left this row drawing a green check
  // and yesterday's timestamp against an endpoint that was unreachable. The value is still kept —
  // forgetting it on one timeout would be the other defect — but the row must not present it as
  // the current state of the world.
  const { serverBackupItem } = world();
  const healthy = status({ keyState: 'Ready', lastRunAt: 1_000, lastResult: 'ok' });
  const fresh = serverBackupItem({ account: ACCOUNT, read: { value: healthy, at: 1 }, at: AT }) as Item;
  const stale = serverBackupItem({
    account: ACCOUNT,
    read: { value: healthy, failed: true, at: 2 },
    at: AT,
  }) as Item;

  assert.ok(!/last read failed/.test(String(fresh.description)), 'a read that landed says nothing extra');
  assert.match(String(stale.description), /last read failed/, 'and one that did not, says so');
  assert.ok(
    String(stale.description).startsWith(String(fresh.description)),
    'while still showing exactly what it last knew, with the failure appended',
  );
  assert.notEqual(
    (stale.iconPath as { id?: string })?.id,
    (fresh.iconPath as { id?: string })?.id,
    'and it stops wearing the healthy icon',
  );
});
