import { AuthenticatorItem, PLATFORM } from './entryKey';
import { helloCredentialsHere } from './helloCredentials';
import { CURRENT_RP_ID } from './webauthnRp';

/**
 * Which of an entry's authenticators can work on THIS computer, and what they are called (#290). Pure of `vscode`.
 */

export const THIS_COMPUTER = 'This computer (Windows Hello)';

/** One authenticator row: the credentials that may answer for it. */
export interface Touch {
  readonly kind: typeof PLATFORM | 'cross-platform';
  readonly label: string;
  readonly ids: readonly string[];
}

/** This computer's own Windows Hello as one row, and each security key. */
export function touchesHere(accountId: string, items: readonly AuthenticatorItem[]): readonly Touch[] {
  const own = new Set(helloCredentialsHere(accountId));
  const ids = helloItems(items).filter(({ id }) => own.has(id)).map(({ id }) => id);
  const hello: Touch = { kind: PLATFORM, label: THIS_COMPUTER, ids };
  const keys = keyItems(items).map((item): Touch => ({ kind: 'cross-platform', label: securityKeyName(item.label), ids: [item.id] }));
  return ids.length === 0 ? keys : [hello, ...keys];
}

/** A credential answers only under the site it was made for, and a ceremony always asks for the current one. */
export function helloItems(items: readonly AuthenticatorItem[]): readonly AuthenticatorItem[] {
  return items.filter((item) => item.attachment === PLATFORM && item.rpId === CURRENT_RP_ID);
}

export function keyItems(items: readonly AuthenticatorItem[]): readonly AuthenticatorItem[] {
  return items.filter((item) => item.attachment !== PLATFORM && item.rpId === CURRENT_RP_ID);
}

export function securityKeyName(label: string | undefined): string {
  return `Security key "${plainName(label)}"`;
}

const LONGEST_NAME = 60;

/** A name out of a stored header, as text: one line, short, and no `$(icon)` for the list to draw. */
export function plainName(label: string | undefined): string {
  const text = (label ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\$+\(/g, '(').trim();
  return text === '' ? 'without a name' : text.slice(0, LONGEST_NAME);
}

/** What is wrong with a name for a new key, or nothing. Two that look the same in the list could not be told apart there. */
export function nameProblem(value: string, known: readonly (string | undefined)[]): string | undefined {
  const name = value.trim();
  if (name === '') {
    return 'Type a name.';
  }
  if (name.length > LONGEST_NAME) {
    return `Use up to ${LONGEST_NAME} characters.`;
  }
  return known.some((other) => inList(other) === inList(name)) ? 'You use a key with this name already. Type another name.' : undefined;
}

function inList(name: string | undefined): string {
  return plainName(name).toLowerCase();
}
