import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import { describeError } from './describeError';

/**
 * Replace a small file as a whole, synchronously: a draft beside it, then a rename over it. A reader of `file` sees
 * the old bytes or the new ones, never half of either. The file is the owner's alone (`0600`).
 *
 * <p><b>The draft</b> is made NEW (`wx`): its name carries this process's id and 64 random bits, so two windows never
 * write one draft and nobody can put a file or a link there first — and if something is there all the same, the write
 * fails instead of going through it. It is `0600` from its first byte.</p>
 *
 * <p>One helper for the files several VS Code windows share (`bridgeOptIns.ts`, `lockSignal.ts`). A failure is
 * THROWN, as it is — what it means differs per caller. The draft is taken away first; when that fails too, the draft
 * is still there, and `onDraftLeft` is told so with its path and the reason BEFORE the first error is thrown: two
 * failures, both said, and the caller's error stays the one that made the write fail. Only "there is no draft"
 * (`ENOENT`) is not a failure of the cleanup. The reporter must not throw: what it threw would take the error's place.</p>
 */
export function replaceFileSync(file: string, text: string, onDraftLeft: (problem: string) => void): void {
  const draft = `${file}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(draft, text, { flag: 'wx', mode: 0o600 });
    fs.renameSync(draft, file);
  } catch (error) {
    if (!notOurs(error)) {
      removeDraft(draft, onDraftLeft);
    }
    throw error;
  }
}

/** The draft's name was taken: what is there was not made here, and is not removed here. */
function notOurs(error: unknown): boolean {
  const failed = error as NodeJS.ErrnoException;
  return failed.code === 'EEXIST' && failed.syscall === 'open';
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
