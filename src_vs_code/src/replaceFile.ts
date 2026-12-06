import * as fs from 'node:fs';

/**
 * Replace a small file as a whole, synchronously: a draft beside it, then a rename over it. A reader of `file` sees
 * the old bytes or the new ones, never half of either; the draft is named for this process, so two windows never
 * write one draft. The file is the owner's alone (`0600`).
 *
 * <p>One helper for the files several VS Code windows share (`bridgeOptIns.ts`, `lockSignal.ts`). A failure is
 * THROWN — what it means differs per caller — and the draft is removed first, so a write that failed leaves nothing.</p>
 */
export function replaceFileSync(file: string, text: string): void {
  const draft = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(draft, text, { mode: 0o600 });
    fs.renameSync(draft, file);
  } catch (error) {
    removeQuietly(draft);
    throw error;
  }
}

function removeQuietly(file: string): void {
  try {
    fs.rmSync(file, { force: true });
  } catch {
    // the folder itself is not there or not a folder: there is no draft to remove
  }
}
