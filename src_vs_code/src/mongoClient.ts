import type { Duplex } from 'node:stream';
import type { Document } from 'bson';
import type { BuiltDbConnection } from './bridgedDbProfile';
import type { DbOwnClient, DbOwnSession, OwnEnd } from './dbOwnRoad';
import { DbLink } from './dbLink';
import { mongoText, openCursor } from './mongoAnswer';
import { mongoCommandOf } from './mongoCommand';
import { type MongoLogin, logIn } from './mongoLogin';
import { type Ask, MongoLink } from './mongoWire';
import { withTimeout } from './withTimeout';

/** The extension's own MongoDB client for a bridged query (issue #519, step 2): a login and one command over the connection it is given. Pure. */

/** What `mongosh` uses when a connection names no database. */
const DEFAULT_DATABASE = 'test';

function loginOf({ user, password, database, settings }: BuiltDbConnection): MongoLogin {
  return { user, password, source: settings.authsource ?? database ?? 'admin', ...(settings.authmechanism === undefined ? {} : { mechanism: settings.authmechanism }) };
}

/** How long the answer that is here already waits for its cursor to be closed. */
const CLOSE_CURSOR_MS = 2_000;

/** The server would keep the rest of a long answer for ten minutes. */
async function closeCursor(ask: Ask, reply: Document, database: string): Promise<void> {
  const open = openCursor(reply);
  if (open !== undefined) {
    await ask({ killCursors: open.collection, cursors: [open.id], $db: database });
  }
}

async function run(ask: Ask, connection: BuiltDbConnection, command: Document): Promise<OwnEnd> {
  const login = await logIn(ask, loginOf(connection));
  if (!login.ok) {
    return login.why === 'denied' ? { text: { exitCode: 1, stdout: '', stderr: login.said } } : { refused: login.why };
  }
  const database = connection.database ?? DEFAULT_DATABASE;
  const reply = await ask({ ...command, $db: database });
  await withTimeout(closeCursor(ask, reply, database).catch(() => undefined), CLOSE_CURSOR_MS);
  return { text: mongoText(reply) };
}

function session(stream: Duplex): DbOwnSession {
  const link = new MongoLink(new DbLink(stream));
  return {
    greet: () => link.greet(),
    run: async (connection, query) => {
      const asked = mongoCommandOf(query);
      return 'refusal' in asked ? { text: { exitCode: 1, stdout: '', stderr: asked.refusal } } : run(link.ask, connection, asked.command);
    },
  };
}

export const MONGO_CLIENT: DbOwnClient = {
  refuseQuery: (query) => {
    const asked = mongoCommandOf(query);
    return 'refusal' in asked ? asked.refusal : undefined;
  },
  session,
};
