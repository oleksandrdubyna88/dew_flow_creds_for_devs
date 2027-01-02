import * as vscode from 'vscode';
import { headerAmong, headersOf, liveValues, oneHeader } from './entryHeader';
import { EntryHeader, Opener, sameWrap } from './entryKey';
import { Through, plainHistoryValues, protectHistory } from './historyPin';
import { retryGranted } from './pinAttempts';
import { grantedOpener } from './pinSession';
import type { StorageManager } from './storageManager';

/**
 * The door heals this machine's KEPT versions (entry-PIN plan §5.7, D10).
 *
 * <p>History is per machine and never synced (`revisionStore.ts`), so *Protect with a PIN…* can only
 * seal the history of the machine it ran on. Every other machine still holds its own kept versions of
 * the entry in the clear — and would until three edits pushed them out. So after a door lets somebody
 * into a protected entry, with the PIN in this window's session, the kept versions still in the
 * clear are sealed under it.</p>
 *
 * <p><b>In the background, with the status bar saying so.</b> Sealing costs about a second per value
 * and a history can hold thirty; a *Copy Password* must not suddenly take twenty seconds because it
 * happened to be the first click on this machine. Nothing waits for it, and a failure is not a
 * failure of the click — the next door tries again, which is also what makes a half-done run safe.</p>
 *
 * <p>Only for an entry that holds a LOCKED value now. A grant can outlive the protection — the entry
 * was unprotected on another machine and synced here this afternoon, and this morning's PIN is still
 * in memory — and sealing the history under it would re-protect what the person unprotected. Asked
 * twice: before the sealing, and again after it and before the write, because the sealing takes
 * seconds and a sync or a Remove PIN can land inside them (review of 2026-09-30).</p>
 */
export function healKeptVersions(storage: StorageManager, accountId: string, entityId: string, entryName: string): void {
  const by = grantedOpener(accountId, entityId);
  if (by !== undefined) {
    void sealInBackground(storage, accountId, entityId, entryName, by);
  }
}

async function sealInBackground(storage: StorageManager, accountId: string, entityId: string, entryName: string, by: Opener): Promise<void> {
  try {
    if (plainHistoryValues(await storage.getHistory(accountId, entityId)) === 0) {
      return;
    }
    const still = await stillUnder(storage, accountId, entityId, by);
    // Asked again after the sealing, in one step with the write: the entry may have been unprotected or re-keyed meanwhile.
    const through: Through = (write) =>
      storage.writes.run(async () => {
        const wanted = await still();
        await (wanted ? write() : Promise.resolve());
        return wanted;
      });
    if (await still()) {
      const work = protectHistory(storage, accountId, entityId, by, through);
      vscode.window.setStatusBarMessage(`Sealing the kept versions of "${entryName}" under its PIN…`, work);
      await work;
    }
  } catch {
    /* said above: best-effort, and the next door tries again */
  }
}

/**
 * Whether the entry is still sealed under what this window opened it with — not only whether it is locked (#290): a
 * version sealed under a PIN or a key the entry has given up would open with neither of today's. For a key that is the
 * header rule; for a PIN, a live value the PIN opened that still carries the same wrap.
 */
async function stillUnder(storage: StorageManager, accountId: string, entityId: string, by: Opener): Promise<() => Promise<boolean>> {
  const headers = async (): Promise<readonly EntryHeader[]> => headersOf(await liveValues(storage, accountId, entityId));
  if (typeof by === 'object') {
    return async () => {
      const header = oneHeader(headerAmong(await liveValues(storage, accountId, entityId)));
      return header !== undefined && by.opens(header.wrap);
    };
  }
  const proven = await headerThePinOpens(storage, accountId, entityId, by);
  return async () => proven !== undefined && (await headers()).some(({ wrap }) => sameWrap(wrap, proven.wrap));
}

/** The header of the entry's first sealed value, if this PIN opens it — tried as a grant, never as a guess. */
async function headerThePinOpens(storage: StorageManager, accountId: string, entityId: string, pin: string): Promise<EntryHeader | undefined> {
  const live = await liveValues(storage, accountId, entityId);
  const [first] = live.flatMap(({ read }) => (read.kind === 'locked' ? [read.envelope] : []));
  const opened = first === undefined ? undefined : await retryGranted(first, accountId, entityId, pin);
  return opened === undefined ? undefined : headersOf(live)[0];
}
