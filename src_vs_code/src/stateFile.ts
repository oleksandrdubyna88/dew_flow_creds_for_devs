import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as nodePath from 'node:path';
import { renameWhenFree } from './windowLock';

/**
 * One file of the state every window of the profile shares (#582). `vscode`-free.
 *
 * <p>A file holds the keys that change together, each with its value. It is replaced as a whole, a draft flushed to the disk and then
 * renamed over it, so a reader sees all of the old content or all of the new one, and a killed window leaves one of the two.</p>
 */
export interface StateFile {
  readonly v: 1;
  /** What the file is named by: the name of the file itself is a hash, because a key holds characters Windows refuses. */
  readonly name: string;
  readonly values: Readonly<Record<string, unknown>>;
}

/** The filesystem as a port, like `LockFs` (`windowLock.ts`). */
export interface StateFs {
  /** What tells one written content from the next. `undefined` ONLY when the file is not there; any other failure is thrown. */
  stampOf(file: string): string | undefined;
  /** MUST throw when the file cannot be read, also when it is not there. */
  read(file: string): string;
  /** Replaces `file` as a whole, and makes its folder when it is missing. */
  write(file: string, text: string): Promise<void>;
  /** A file that is not there is no error. */
  remove(file: string): void;
  /** The names in the folder; none when it is not there. */
  list(dir: string): readonly string[];
}

const SUFFIX = '.json';

export function stateFilePath(dir: string, name: string): string {
  return nodePath.join(dir, `${crypto.createHash('sha256').update(name).digest('hex')}${SUFFIX}`);
}

/** The file as it was written, or nothing when it is damaged: not JSON, another version, or the content of another name. */
export function parseStateFile(text: string, name?: string): StateFile | undefined {
  const file = parsed(text);
  return isStateFile(file) && (name === undefined || file.name === name) ? file : undefined;
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function isStateFile(value: unknown): value is StateFile {
  return isRecord(value) && value.v === 1 && typeof value.name === 'string' && isRecord(value.values);
}

/** Without `flush` a write is quicker, and may be lost when the computer loses its power. */
/** `flush`: a written file is on the disk before it takes the place of the old one, so it outlives a power cut. */
export function nodeStateFs(flush = true): StateFs {
  return { stampOf, read: (file) => fs.readFileSync(file, 'utf8'), write: (file, text) => replace(file, text, flush), remove: (file) => fs.rmSync(file, { force: true }), list: stateFilesIn };
}

/** 64-bit numbers: the inode of a Windows file does not fit a double, and a time in whole milliseconds misses a second write. */
function stampOf(file: string): string | undefined {
  const stat = fs.statSync(file, { bigint: true, throwIfNoEntry: false });
  return stat === undefined ? undefined : `${stat.ino}.${stat.size}.${stat.mtimeNs}.${stat.ctimeNs}`;
}

async function replace(file: string, text: string, flush: boolean): Promise<void> {
  await fs.promises.mkdir(nodePath.dirname(file), { recursive: true });
  const draft = `${file}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  try {
    await fs.promises.writeFile(draft, text, { flag: 'wx', mode: 0o600, flush });
    await renameWhenFree(draft, file);
  } catch (error) {
    await fs.promises.rm(draft, { force: true }).catch(() => undefined);
    throw error;
  }
}

function stateFilesIn(dir: string): readonly string[] {
  try {
    return fs.readdirSync(dir).filter((name) => name.endsWith(SUFFIX)).map((name) => nodePath.join(dir, name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
    return [];
  }
}
