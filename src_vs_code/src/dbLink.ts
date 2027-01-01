import type { Duplex } from 'node:stream';

/**
 * The reading end of a database connection the extension talks over itself (issue #519, step 2). Pure: no `vscode`.
 *
 * <p>Every length comes from the server, so the caller checks it before it asks for the bytes, and the stream is read only as far as it was asked: a server that
 * sends without end fills its own side, not this process.</p>
 */

export type DbLinkFailure = 'closed' | 'not-the-protocol' | 'too-large';

const FAILURES: Readonly<Record<DbLinkFailure, string>> = {
  closed: 'The connection to the database ended before its answer was complete.',
  'not-the-protocol': 'The database did not answer in the protocol of its type.',
  'too-large': 'The answer of the database is larger than an agent can be given.',
};

export class DbLinkError extends Error {
  constructor(readonly reason: DbLinkFailure) {
    super(FAILURES[reason]);
    this.name = 'DbLinkError';
  }
}

/** Ends the reading of an answer that breaks the protocol. */
export function insist(holds: boolean, reason: DbLinkFailure = 'not-the-protocol'): void {
  if (!holds) {
    throw new DbLinkError(reason);
  }
}

function unlessClosed(error: unknown): void {
  if (!(error instanceof DbLinkError) || error.reason !== 'closed') {
    throw error;
  }
}

const LINE_END = Buffer.from('\r\n');
const nothing = (): void => undefined;

/** Bytes by count, in order. One reader at a time. */
export class DbLink {
  private chunks: Buffer[] = [];
  private held = 0;
  private over: boolean;
  private wake: () => void = nothing;

  constructor(private readonly stream: Duplex) {
    this.over = stream.destroyed;
    stream.on('readable', () => this.wake());
    for (const end of ['end', 'close', 'error']) {
      stream.on(end, () => {
        this.over = true;
        this.wake();
      });
    }
  }

  send(bytes: Buffer): void {
    this.stream.write(bytes);
  }

  /** Nothing came that was not asked for yet. */
  isEmpty(): boolean {
    return this.held + this.stream.readableLength === 0;
  }

  /** Exactly `count` bytes; rejects when the connection ends before them. */
  async take(count: number): Promise<Buffer> {
    while (this.held < count) {
      await this.more();
    }
    return this.cut(count, 0);
  }

  /** The bytes before the next CR LF, which is taken too; rejects when there are more than `limit`. */
  async takeLine(limit: number): Promise<Buffer> {
    for (;;) {
      const at = this.joined().subarray(0, limit + LINE_END.length).indexOf(LINE_END);
      if (at >= 0) {
        return this.cut(at, LINE_END.length);
      }
      insist(this.held < limit + LINE_END.length);
      await this.more();
    }
  }

  /** Everything up to the end of the connection; rejects when that is more than `limit` bytes. */
  async takeRest(limit: number): Promise<Buffer> {
    while (!this.over || this.stream.readableLength > 0) {
      insist(this.held <= limit, 'too-large');
      await this.more().catch(unlessClosed);
    }
    insist(this.held <= limit, 'too-large');
    return this.cut(this.held, 0);
  }

  private joined(): Buffer {
    if (this.chunks.length !== 1) {
      this.chunks = [Buffer.concat(this.chunks)];
    }
    return this.chunks[0];
  }

  private cut(count: number, drop: number): Buffer {
    const all = this.joined();
    this.chunks = [all.subarray(count + drop)];
    this.held = all.length - count - drop;
    return all.subarray(0, count);
  }

  private async more(): Promise<void> {
    const chunk = this.stream.read() as Buffer | null;
    if (chunk !== null) {
      this.chunks.push(chunk);
      this.held += chunk.length;
      return;
    }
    insist(!this.over, 'closed');
    await new Promise<void>((resume) => {
      this.wake = resume;
    });
  }
}
