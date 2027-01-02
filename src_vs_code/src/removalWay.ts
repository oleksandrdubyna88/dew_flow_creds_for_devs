import * as vscode from 'vscode';
import { headerAmong, liveValues, oneHeader } from './entryHeader';
import type { Opener } from './entryKey';
import { NONE_USABLE, PART_WITHOUT, WhyOnlyPin } from './entryOpeners';
import { Asked, waysInto } from './entryWays';
import { keptUnderAnother } from './historyPin';
import { cooldownMs } from './pinAttempts';
import { NOT_ITS_KEY, WRONG_KEY, Ways } from './pinGate';
import { lockedSince } from './pinProgress';
import { askEntryPin } from './pinPrompt';
import { pinEpoch } from './pinSession';

/**
 * How *Remove PIN Protection…* is let in (#290): with the PIN, or — for an entry with a fingerprint or a security key —
 * with either, from the same list that opens it.
 *
 * <p>A touch opens the entry as it is now. It cannot open a previous version from before the authenticator was added:
 * that one has only the PIN it was saved under. So a person who chose the touch is told BEFORE it, while the PIN is
 * still a choice, and nothing has been written.</p>
 */

const PROMPT = 'Enter this entry’s PIN to remove its protection.';
/** For an entry whose fingerprint or key is not offered: why, before the question. */
const PROMPTS: Readonly<Record<WhyOnlyPin, string>> = {
  [PART_WITHOUT]: `Part of this entry was saved without the fingerprint or security key, so only the PIN opens all of it. ${PROMPT}`,
  [NONE_USABLE]: `This version cannot use the fingerprint or key saved with this entry. ${PROMPT}`,
};

/** The PIN typed, or the key an authenticator released (the caller's to forget) — or nothing, and why has been said. */
export async function askedForRemoval(asked: Asked): Promise<Opener | undefined> {
  const { entryName } = asked;
  const words = {
    title: `Remove the PIN protection from "${entryName}" — how?`,
    what: `Touch the reader to remove the PIN protection from "${entryName}".`,
    beforeTouch: () => aboutKeptVersions(asked),
  };
  const since = pinEpoch();
  const ways = await waysInto(asked, words, askEntryPin);
  if (lockedSince(since, entryName)) {
    return undefined; // locked while the entry was looked at: nothing is asked
  }
  const given = await askedBy(ways, entryName);
  if (lockedSince(since, entryName)) { // the list and the browser step end in silence then, and a PIN typed after it is not tried
    forgotten(given);
    return undefined;
  }
  return usable(given);
}

type Given = Awaited<ReturnType<NonNullable<Ways['choose']>>>;

function forgotten(given: Given): void {
  if (typeof given === 'object') {
    given.forget();
  }
}

function usable(given: Given): Opener | undefined {
  if (given === NOT_ITS_KEY) {
    void vscode.window.showWarningMessage(WRONG_KEY);
    return undefined;
  }
  return given === '' ? undefined : given;
}

function askedBy({ choose, why }: Ways, entryName: string): Thenable<Given> {
  return (choose ?? askEntryPin)(why === undefined ? PROMPT : PROMPTS[why], entryName);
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
  const [values, them] = count === 1 ? ['1 value', 'it was'] : [`${count} values`, 'they were'];
  return `The previous versions of "${name}" hold ${values} that the fingerprint or security key does not open. Only the PIN ${them} saved under does.`;
}
