import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';

/**
 * Files in the folder that every VS Code window of a profile shares, opened with care. A program that runs as the person can put anything
 * in their place: a link, a FIFO whose other end never comes, a file of any size. So nothing here opens a file that is a link (POSIX; a link
 * among the folders above it is followed), waits for a FIFO or reads without a bound. Used by the lock signal (`lockSignal.ts`) and by the board of the SSH agents (`agentBoard.ts`).
 */

/** No link in the place of the file itself, and no wait for the other end of a FIFO. Neither flag exists on Windows. */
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
    return whenThere(error);
  }
}

/** A failed open: `undefined` for a file that is not there, and the failure itself for any other. */
function whenThere(error: unknown): undefined {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
    throw error;
  }
  return undefined;
}

/** The file behind the descriptor; a throw for anything but a regular one (a FIFO, a device, a folder). `what` names it in the error. */
export function regularFile(descriptor: number, what: string): fs.BigIntStats {
  const stat = fs.fstatSync(descriptor, { bigint: true });
  if (!stat.isFile()) {
    throw new Error(`${what} is not a regular file`);
  }
  return stat;
}

/**
 * The whole text of a regular file of at most `max` bytes: `undefined` when it is not there, a throw when it is larger or anything else.
 * Asynchronous, unlike the reads of the lock signal: nobody decides by it, and a window reads two files of every other one every 4 s.
 */
export async function readBounded(file: string, max: number): Promise<string | undefined> {
  const handle = await fsp.open(file, fs.constants.O_RDONLY | CAREFUL).catch(whenThere);
  if (handle === undefined) {
    return undefined;
  }
  try {
    return await boundedText(handle, file, max);
  } finally {
    await handle.close();
  }
}

/** One byte of room beyond the size the file claims: a file that fills it is growing, and is refused. */
async function boundedText(handle: fsp.FileHandle, file: string, max: number): Promise<string> {
  const stat = await handle.stat();
  if (!stat.isFile() || stat.size > max) {
    throw new Error(`${file} is not a regular file of at most ${max} bytes`);
  }
  const bytes = Buffer.alloc(stat.size + 1);
  const length = await filled(handle, bytes);
  if (length === bytes.length) {
    throw new Error(`${file} grew while it was read`);
  }
  return bytes.toString('utf8', 0, length);
}

/** How much of `bytes` the file filled: one read may answer less than there is. */
async function filled(handle: fsp.FileHandle, bytes: Buffer): Promise<number> {
  let length = 0;
  for (let read = -1; read !== 0 && length < bytes.length; length += read) {
    read = (await handle.read(bytes, length, bytes.length - length, length)).bytesRead;
  }
  return length;
}
