import * as fs from 'node:fs';

/**
 * Files in the folder that every VS Code window of a profile shares, opened with care. A program that runs as the person can put anything
 * in their place: a link, a FIFO whose other end never comes, a file of any size. So nothing here follows a link (POSIX), waits for a FIFO or
 * reads without a bound. Used by the lock signal (`lockSignal.ts`) and by the board of the SSH agents (`agentBoard.ts`).
 */

/** Never through a link, and never waiting for the other end of a FIFO. Neither flag exists on Windows. */
const CAREFUL = (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);

/** Opens `file` with `flags`, careful. The caller closes the descriptor. */
export function openCareful(file: string, flags: number): number {
  return fs.openSync(file, flags | CAREFUL);
}

/** The same to read; `undefined` ONLY when the file (or its folder) is not there. */
export function openToRead(file: string): number | undefined {
  try {
    return openCareful(file, fs.constants.O_RDONLY);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

/** The file behind the descriptor; a throw for anything but a regular one (a FIFO, a device, a folder). `what` names it in the error. */
export function regularFile(descriptor: number, what: string): fs.BigIntStats {
  const stat = fs.fstatSync(descriptor, { bigint: true });
  if (!stat.isFile()) {
    throw new Error(`${what} is not a regular file`);
  }
  return stat;
}

/** The whole text of a regular file of at most `max` bytes: `undefined` when it is not there, a throw when it is larger or anything else. */
export function readBounded(file: string, max: number): string | undefined {
  const descriptor = openToRead(file);
  if (descriptor === undefined) {
    return undefined;
  }
  try {
    regularFile(descriptor, file);
    return boundedText(descriptor, file, max);
  } finally {
    fs.closeSync(descriptor);
  }
}

/** Measured by what is read, not by the size the file claims: it can grow meanwhile. */
function boundedText(descriptor: number, file: string, max: number): string {
  const bytes = Buffer.alloc(max + 1);
  let length = 0;
  for (let read = -1; read !== 0 && length <= max; length += read) {
    read = fs.readSync(descriptor, bytes, length, bytes.length - length, length);
  }
  if (length > max) {
    throw new Error(`${file} is larger than ${max} bytes`);
  }
  return bytes.toString('utf8', 0, length);
}
