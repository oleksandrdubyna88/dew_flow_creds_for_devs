import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { DbCertKey } from './bridgedDbRoad';
import { certKeyText } from './dbRoadNotices';
import { replaceFileSync } from './replaceFile';

/**
 * The databases that may get their password without TLS, one small file for each entry, bridge server and address (issue #519, step 2). Pure: no `vscode`.
 *
 * <p>Every window of VS Code shares the folder. A record that cannot be read allows nothing. It holds ids and a time only: the names of entries and servers, and their addresses, are
 * kept sealed everywhere else (`metadataCipher.ts`), and a plain file here would give them away. The address is in the name of the file, hashed with the ids.</p>
 */

type Ids = Omit<DbCertKey, 'address'>;

export interface AllowedPlain extends Ids {
  readonly id: string;
  /** When it was allowed. It also tells two addresses of one entry apart in the list. */
  readonly at: string;
}

const idOf = (key: DbCertKey): string => crypto.createHash('sha256').update(certKeyText(key)).digest('hex');
const ID = /^[0-9a-f]{64}$/;
const FILE = /^([0-9a-f]{64})\.json$/;
const IDS = ['accountId', 'entityId', 'serverAccountId', 'serverEntityId'] as const;
const FIELDS = [...IDS, 'at'] as const;

function recordIn(text: string, id: string): AllowedPlain | undefined {
  try {
    const record = JSON.parse(text) as { v: unknown } & AllowedPlain;
    return record.v === 1 && FIELDS.every((field) => typeof record[field] === 'string') ? { ...record, id } : undefined;
  } catch {
    return undefined;
  }
}

export class DbPlainStore {
  constructor(private readonly dir: string) {}

  allowed(key: DbCertKey): boolean {
    const record = this.read(idOf(key));
    return record !== undefined && IDS.every((field) => record[field] === key[field]); // the list must show what is allowed
  }

  allow(key: DbCertKey): void {
    const { accountId, entityId, serverAccountId, serverEntityId } = key;
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    replaceFileSync(this.fileOf(idOf(key)), JSON.stringify({ v: 1, accountId, entityId, serverAccountId, serverEntityId, at: new Date().toISOString() }), () => undefined);
  }

  list(): readonly AllowedPlain[] {
    return this.files().flatMap((name) => this.recordOf(FILE.exec(name)?.[1] ?? ''));
  }

  private recordOf(id: string): AllowedPlain[] {
    const record = this.read(id);
    return record === undefined ? [] : [record];
  }

  /** Throws when it could not be taken back. */
  forget(id: string): void {
    if (ID.test(id)) {
      fs.rmSync(this.fileOf(id), { force: true });
    }
  }

  private read(id: string): AllowedPlain | undefined {
    try {
      return recordIn(fs.readFileSync(this.fileOf(id), 'utf8'), id);
    } catch {
      return undefined;
    }
  }

  private files(): readonly string[] {
    try {
      return fs.readdirSync(this.dir).sort();
    } catch {
      return [];
    }
  }

  private fileOf(id: string): string {
    return path.join(this.dir, `${id}.json`);
  }
}

/** Under the extension's storage folder: the road asks it, and Settings shows it. */
export const plainStoreIn = (storageDir: string): DbPlainStore => new DbPlainStore(path.join(storageDir, 'db-plain-passwords'));
