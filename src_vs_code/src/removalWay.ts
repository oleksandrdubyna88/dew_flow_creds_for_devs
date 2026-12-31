import * as vscode from 'vscode';
import { headerAmong, liveValues, oneHeader } from './entryHeader';
import type { Opener } from './entryKey';
import { Asked, waysInto } from './entryWays';
import { keptUnderAnother } from './historyPin';
import { cooldownMs } from './pinAttempts';
import { NOT_ITS_KEY, WRONG_KEY } from './pinGate';
import { askEntryPin } from './pinPrompt';

/**
 * How *Remove PIN Protection…* is let in (#290): with the PIN, or — for an entry with a fingerprint or a security key —
 * with either, from the same list that opens it.
 *
 * <p>A touch opens the entry as it is now. It cannot open a previous version from before the authenticator was added:
 * that one has only the PIN it was saved under. So a person who chose the touch is told BEFORE it, while the PIN is
 * still a choice, and nothing has been written.</p>
 */

const PROMPT = 'Enter this entry’s PIN to remove its protection.';

/** The PIN typed, or the key an authenticator released (the caller's to forget) — or nothing, and why has been said. */
export async function askedForRemoval(asked: Asked): Promise<Opener | undefined> {
  const { entryName } = asked;
  const words = {
    title: `Remove the PIN protection from "${entryName}" — how?`,
    what: `Touch the reader to remove the PIN protection from "${entryName}".`,
    beforeTouch: () => aboutKeptVersions(asked),
  };
  const { choose } = await waysInto(asked, words, askEntryPin);
  const given = await (choose ?? askEntryPin)(PROMPT, entryName);
  if (given === NOT_ITS_KEY) {
    void vscode.window.showWarningMessage(WRONG_KEY);
    return undefined;
  }
  return given === '' ? undefined : given;
}

const TYPE_THE_PIN = 'Type the PIN Too';
const LEAVE_SEALED = 'Leave Them Sealed';

async function aboutKeptVersions(asked: Asked): Promise<'touch' | 'pin' | undefined> {
  const count = await outOfReach(asked);
  if (count === 0) {
    return 'touch';
  }
  const answer = await vscode.window.showWarningMessage(keptQuestion(asked.entryName, count), { modal: true }, ...choicesNow(asked));
  return answer === undefined ? undefined : NEXT[answer];
}

const NEXT: Readonly<Record<string, 'touch' | 'pin'>> = { [TYPE_THE_PIN]: 'pin', [LEAVE_SEALED]: 'touch' };

/** The PIN is refused while the entry waits after wrong ones, so it is no choice then. */
function choicesNow({ accountId, entityId }: Asked): readonly string[] {
  return cooldownMs(accountId, entityId, Date.now()) > 0 ? [LEAVE_SEALED] : [TYPE_THE_PIN, LEAVE_SEALED];
}

/** Kept values the entry's key does not open. */
async function outOfReach({ storage, accountId, entityId }: Asked): Promise<number> {
  const header = oneHeader(headerAmong(await liveValues(storage, accountId, entityId)));
  return header === undefined ? 0 : keptUnderAnother(await storage.getHistory(accountId, entityId), header.wrap);
}

function keptQuestion(name: string, count: number): string {
  const [values, them] = count === 1 ? ['1 value', 'it'] : [`${count} values`, 'them'];
  return `The previous versions of "${name}" hold ${values} from before the fingerprint or security key was added. A touch cannot open ${them}, only the PIN can.`;
}
