import { TRUSTED_COMMANDS_KEY as KEY } from './sharedStateKeys';
import { changeIn } from './stateStore';
import * as crypto from 'node:crypto';
import { trustSafe } from './trustMarker';
import { hasOs, osLabel } from './hostShell';
import { claudeQuestion } from './claudeTmux';

/**
 * Whether a stored terminal command has been vouched for on THIS machine.
 *
 * <p><b>The premise that stopped being true.</b> `Run in Terminal` executes
 * without a preview, and the module doc justified that: "these are commands you
 * wrote and saved yourself, not something arriving from elsewhere." Sync and
 * Accept Share are both first-class features of this same product, so a command
 * entry can absolutely arrive from elsewhere — and then one click runs an
 * attacker's line under a name its victim chose to trust.</p>
 *
 * <p><b>Why the flag is local and not on the entity.</b> The obvious design is an
 * `isImported` field on the node. That field would be part of `EntityMetadata`,
 * which is the plaintext half that SYNCS — so the attacker sending the entity
 * also sends `isImported: false` and the check never fires once. A trust flag the
 * threat controls is not a check. Trust therefore lives in this machine's own
 * `globalState`, and absence is the default: anything that arrived is untrusted
 * because nothing local says otherwise.</p>
 *
 * <p><b>Why the COMMAND is hashed and not just the id.</b> An entity already
 * approved can be edited by the same route it arrived through. Keying the record
 * to the exact line means a changed command asks again, while re-running the one
 * that was approved does not.</p>
 *
 * <p>Pure and `vscode`-free — the storage is passed in.</p>
 */

/** The subset of `Memento` this needs, so the rules test without an editor. */
export interface TrustStore {
  get(key: string): string[] | undefined;
  update(key: string, value: string[]): Thenable<void>;
}


/**
 * What a person approves when they allow an entry's OWN line to run on this machine: the line, verbatim and first, and — when the
 * entry records the system it is written for — that system, because it decides which shell reads the line (the native one pinned, or
 * the window's default; `hostShell.entryShell`). A synced change of "Runs on" then asks again instead of running an approved
 * line under another parser (security review 2026-12-06, finding 2). An entry with no system keeps the text it always had.
 */
export function commandTrustText(line: string, terminalOs: string | undefined): string {
  const text = trustSafe(line);
  return hasOs(terminalOs) ? `${text}\n\n--- creds: runs on: ${osLabel(terminalOs)}` : text;
}

/**
 * What an approval is keyed on for a step or a row that is SHOWN by `line`: a row that runs over SSH carries its trust line (the SSH
 * entry, the jump chain, the line and the recorded system: `remoteLaunch.trustLineFor`); a local one is `commandTrustText`. One
 * function for the chain, the folder run and the launcher, so the arrow and the folder run key the same line the same way.
 */
export function trustTextOf(item: { readonly line: string; readonly terminalOs?: string; readonly remote?: unknown }): string {
  return item.remote === undefined ? commandTrustText(item.line, item.terminalOs) : item.line;
}

/** `trustTextOf` as the record `trustCommands` takes. */
export function trustedLineOf(item: { readonly id: string; readonly line: string; readonly terminalOs?: string; readonly remote?: unknown }): TrustedLine {
  return { id: item.id, line: trustTextOf(item) };
}

/** Identifies one exact command line on one entity — not the entity alone. */
export function commandFingerprint(entityId: string, line: string): string {
  return crypto.createHash('sha256').update(entityId).update('\0').update(line).digest('base64');
}

export function isCommandTrusted(store: TrustStore, entityId: string, line: string): boolean {
  const trusted = store.get(KEY) ?? [];
  return trusted.includes(commandFingerprint(entityId, line));
}

/** One line to vouch for: the entry and the exact line that was shown. */
export interface TrustedLine {
  readonly id: string;
  readonly line: string;
}

/** Record that a person looked at this exact line and chose to run it. */
export function trustCommand(store: TrustStore, entityId: string, line: string): Thenable<void> {
  return trustCommands(store, [{ id: entityId, line }]);
}

/**
 * Vouch for every line at once, the one road `trustCommand` takes too: the list is read once, the lines not already on it are
 * added, and it is written once, and not at all when nothing is new. Approving a folder of a hundred sessions is one write, not
 * a hundred rewrites of the whole list.
 */
export function trustCommands(store: TrustStore, lines: readonly TrustedLine[]): Thenable<void> {
  const prints = [...new Set(lines.map((entry) => commandFingerprint(entry.id, entry.line)))];
  const added = (trusted: readonly string[]): string[] => {
    const known = new Set(trusted);
    return prints.filter((print) => !known.has(print));
  };
  return added(store.get(KEY) ?? []).length === 0 ? Promise.resolve() : changeIn<string[]>(store, KEY, (trusted = []) => [...trusted, ...added(trusted)]);
}

/**
 * What the confirmation says. The whole line, verbatim: a summary is exactly what
 * an attacker would want shown instead. An entry that keeps Claude Code in tmux has its facts instead: the extension
 * makes its line from the checked name and folder.
 */
export function confirmCommandMessage(entityName: string, line: string): string {
  return claudeQuestion(entityName, line) ?? (
    `Run this command from "${entityName}"?\n\n${line}\n\n` +
    'This entry has not been run on this machine before. Commands can arrive through ' +
    'sync or a shared item, so read the line above before allowing it. You will not be ' +
    'asked again for this exact command.'
  );
}
