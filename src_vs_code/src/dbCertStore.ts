import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { type DbCertKey, PUBLIC_MARK } from './bridgedDbRoad';
import { replaceFileSync } from './replaceFile';

/**
 * The certificate each database server showed, one small file per entry, bridge server and address (issue #519, step 1). Pure: no `vscode`.
 *
 * <p>Every window of VS Code shares the folder. A record that is there and cannot be read is an error, never "nothing remembered": a damaged record
 * must not turn into a first contact, which accepts any certificate.</p>
 */

/** A SHA-256, or the mark of a public certificate, which has none: a renewed one is as good. */
const KEPT = new RegExp(`^(?:[0-9a-f]{64}|${PUBLIC_MARK})$`);
const DAMAGED = 'The remembered certificate of this database could not be read.';

/** Each field with its length before it, so no two keys give one text. */
function fileNameOf(key: DbCertKey): string {
  const fields = [key.accountId, key.entityId, key.serverAccountId, key.serverEntityId, key.address.host, String(key.address.port)];
  const hash = crypto.createHash('sha256');
  fields.forEach((field) => hash.update(`${Buffer.byteLength(field)}:${field}`));
  return `${hash.digest('hex')}.json`;
}

interface CertRecord {
  readonly v?: unknown;
  readonly sha256?: unknown;
  /** True when the person was asked about this certificate; one that was only seen has no such mark. */
  readonly asked?: unknown;
}

function parsed(text: string): CertRecord {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    throw new Error(DAMAGED);
  }
}

function hashIn(text: string): string {
  const { v, sha256 } = parsed(text);
  if (v !== 1 || typeof sha256 !== 'string' || !KEPT.test(sha256)) {
    throw new Error(DAMAGED);
  }
  return sha256;
}

function recordOf(sha256: string, asked?: true): string {
  if (!KEPT.test(sha256)) {
    throw new Error('Neither a SHA-256 in lower-case hex nor the mark of a public certificate.');
  }
  return JSON.stringify({ v: 1, sha256, asked, at: new Date().toISOString() });
}

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code;

export class DbCertStore {
  constructor(private readonly dir: string) {}

  /** `undefined` only when there is no record. Throws when there is one it cannot read. */
  remembered(key: DbCertKey): string | undefined {
    let text: string;
    try {
      text = fs.readFileSync(this.fileOf(key), 'utf8');
    } catch (error) {
      if (codeOf(error) === 'ENOENT') {
        return undefined;
      }
      throw error;
    }
    return hashIn(text);
  }

  /** The certificate that the person themselves accepted. `undefined` when the kept one was only seen, when there is none, or none that can be read. */
  trustedByPerson(key: DbCertKey): string | undefined {
    try {
      const text = fs.readFileSync(this.fileOf(key), 'utf8');
      return parsed(text).asked === true ? hashIn(text) : undefined;
    } catch {
      return undefined;
    }
  }

  /** The first one stays: `other` when another window, or an earlier call, kept another certificate. */
  remember(key: DbCertKey, sha256: string): 'kept' | 'other' {
    const file = this.fileOf(key);
    if (this.create(file, recordOf(sha256))) {
      return 'kept';
    }
    return this.remembered(key) === sha256 ? 'kept' : 'other';
  }

  /** The person's word, or a public certificate in place of another: this from now on, whatever was there, a damaged record too. */
  trust(key: DbCertKey, sha256: string): void {
    const text = recordOf(sha256, true);
    this.makeDir();
    replaceFileSync(this.fileOf(key), text, () => undefined);
  }

  /** False when the file is there. A link and not an exclusive open: the record appears whole, so neither a reader nor a crash meets half of one. */
  private create(file: string, text: string): boolean {
    this.makeDir();
    const draft = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(draft, text, { flag: 'wx', mode: 0o600 });
      fs.linkSync(draft, file);
      return true;
    } catch (error) {
      if (codeOf(error) === 'EEXIST') {
        return false;
      }
      throw error;
    } finally {
      fs.rmSync(draft, { force: true });
    }
  }

  private makeDir(): void {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }

  private fileOf(key: DbCertKey): string {
    return path.join(this.dir, fileNameOf(key));
  }
}
