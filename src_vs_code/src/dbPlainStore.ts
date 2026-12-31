import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { DbCertKey } from './bridgedDbRoad';
import { certKeyText } from './dbRoadNotices';
import { replaceFileSync } from './replaceFile';

/**
 * The databases that may get their password without TLS, one small file for each entry, bridge server and address (issue #519, step 2). Pure: no `vscode`.
 *
 * <p>Every window of VS Code shares the folder. A record that cannot be read allows nothing. The names are those of the moment the person allowed it, for the list in Settings.</p>
 */

export interface PlainPlace {
  readonly key: DbCertKey;
  readonly entryName: string;
  readonly serverName: string;
}

export interface AllowedPlain extends PlainPlace {
  readonly id: string;
}

const idOf = (key: DbCertKey): string => crypto.createHash('sha256').update(certKeyText(key)).digest('hex');
const ID = /^[0-9a-f]{64}$/;
const FILE = /^([0-9a-f]{64})\.json$/;

/** A record counts only under the name its own key gives. */
function placeIn(text: string, id: string): PlainPlace | undefined {
  try {
    const { v, key, entryName, serverName } = JSON.parse(text) as { v: unknown } & PlainPlace;
    return v === 1 && idOf(key) === id ? { key, entryName: String(entryName), serverName: String(serverName) } : undefined;
  } catch {
    return undefined;
  }
}

export class DbPlainStore {
  constructor(private readonly dir: string) {}

  allowed(key: DbCertKey): boolean {
    return this.read(idOf(key)) !== undefined;
  }

  allow({ key, entryName, serverName }: PlainPlace): void {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    replaceFileSync(this.fileOf(idOf(key)), JSON.stringify({ v: 1, key, entryName, serverName }), () => undefined);
  }

  list(): readonly AllowedPlain[] {
    return this.files().flatMap((name) => this.recordOf(FILE.exec(name)?.[1] ?? ''));
  }

  private recordOf(id: string): AllowedPlain[] {
    const place = this.read(id);
    return place === undefined ? [] : [{ id, ...place }];
  }

  /** Throws when it could not be taken back. */
  forget(id: string): void {
    if (ID.test(id)) {
      fs.rmSync(this.fileOf(id), { force: true });
    }
  }

  private read(id: string): PlainPlace | undefined {
    try {
      return placeIn(fs.readFileSync(this.fileOf(id), 'utf8'), id);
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
