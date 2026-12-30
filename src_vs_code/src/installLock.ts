import * as path from 'node:path';
import { LeasedQueue, WaitNotice } from './leasedQueue';
import { WindowLock, nodeLockFs } from './windowLock';

/**
 * One install, update, removal or move at a time across the windows of a profile (#159): they share the extension's storage
 * folder, the stable folder and one record. The lock between windows is `windowLock.ts`'s. No `vscode` import.
 */
const queues = new Map<string, LeasedQueue>();

export function installLock(storageDir: string, notice?: WaitNotice): LeasedQueue {
  const queue = queues.get(storageDir) ?? new LeasedQueue(new WindowLock(path.join(storageDir, 'install.lock'), nodeLockFs()), { notice });
  queues.set(storageDir, queue);
  return queue;
}
