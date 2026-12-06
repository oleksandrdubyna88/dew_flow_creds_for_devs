import * as fs from 'node:fs';
import { describeError } from './describeError';

/**
 * Replace a small file as a whole, synchronously: a draft beside it, then a rename over it. A reader of `file` sees
 * the old bytes or the new ones, never half of either; the draft is named for this process, so two windows never
 * write one draft. The file is the owner's alone (`0600`).
 *
 * <p>One helper for the files several VS Code windows share (`bridgeOptIns.ts`, `lockSignal.ts`). A failure is
 * THROWN, as it is — what it means differs per caller. The draft is taken away first; when that fails too, the draft
 * is still there, and `onDraftLeft` is told so with its path and the reason BEFORE the first error is thrown: two
 * failures, both said, and the caller's error stays the one that made the write fail. Only "there is no draft"
 * (`ENOENT`) is not a failure of the cleanup. The reporter must not throw: what it threw would take the error's place.</p>
 */
export function replaceFileSync(file: string, text: string, onDraftLeft: (problem: string) => void): void {
  const draft = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(draft, text, { mode: 0o600 });
    fs.renameSync(draft, file);
  } catch (error) {
    removeDraft(draft, onDraftLeft);
    throw error;
  }
}

function removeDraft(draft: string, onDraftLeft: (problem: string) => void): void {
  try {
    fs.unlinkSync(draft);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      onDraftLeft(`the draft ${draft} could not be removed: ${describeError(error)}`);
    }
  }
}
