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

  /** Exactly `count` bytes; rejects when the connection ends before them. */
  async take(count: number): Promise<Buffer> {
    while (this.held < count) {
      await this.more();
    }
    const all = Buffer.concat(this.chunks);
    this.chunks = [all.subarray(count)];
    this.held = all.length - count;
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
