import type { CloudStore } from './cloudStore';
import type { CloudRefusal } from './cloudWords';
import type { HttpAnswer, HttpRequest } from './dbHttp';

/** What every client of a cloud storage is (issue #519, step 4). Pure: the sending is handed in. */

/** Sends one signed request to the host it was signed for, over HTTPS, and answers what came. The one of production is in `cloudRoad.ts`, and `cloudUse.ts` lets it reach the host of the entry alone. */
export type CloudAsk = (host: string, request: HttpRequest) => Promise<HttpAnswer>;

export interface CloudCall<S extends CloudStore = CloudStore> {
  readonly store: S;
  readonly ask: CloudAsk;
  readonly now: () => Date;
}

/** What an agent is given. `stderr` holds words of our own: never the body of an error, which can repeat the signed request. */
export interface CloudEnd {
  readonly exitCode: 0 | 1;
  readonly stdout: string;
  readonly stderr: string;
}

/** A command that is on the list, read once. */
export interface CloudCommand<S extends CloudStore = CloudStore> {
  /** What the agent is given, for the question to the person. */
  readonly gives: 'names' | 'details' | 'content';
  /** The bucket, container or table it is about; `undefined` for the list of all of them. */
  readonly scope: string | undefined;
  run(call: CloudCall<S>): Promise<CloudEnd>;
}

export interface CloudClient<S extends CloudStore = CloudStore> {
  /** The command, or why it is refused: a sentence for the agent that tells the right form. */
  parse(query: string): CloudCommand<S> | CloudRefusal;
}
