import { ALWAYS_RUN_KEY as KEY } from './sharedStateKeys';
import { changeIn } from './stateStore';
import { resolveCommand } from './commandLine';
import { TrustedLine, commandFingerprint, commandTrustText } from './commandTrust';
import type { EntityMetadata } from './types';

/**
 * The entries whose line runs by itself after a restart of VS Code although it does more than attach to tmux (#470): the person pressed
 * *Always Run These* in the notice, or ticked the box in the entry's form.
 *
 * <p>Kept in `globalState` of THIS computer, as the approvals of `commandTrust.ts` are and for the same reason: a mark on the entry would
 * travel with a sync or a share, and somebody else's entry would start by itself. It is the fingerprint of the exact line, one per entry,
 * so a changed line is asked about again. It is no approval: the line must be approved on this computer as well.</p>
 *
 * <p>At most one record of about 100 bytes for each entry it was ever chosen for. Pure; the memory is passed in.</p>
 */
export interface AlwaysMemory {
  get(key: string): unknown;
  update(key: string, value: unknown): Thenable<void>;
}

/** What the person is told when the memory was not written: the entry itself, or the run, is not affected. */
export const CHOICE_NOT_SAVED = 'CredsForDevs could not save which entries run again by themselves. Set it again with the box in the entry\'s form.';

type Prints = Readonly<Record<string, string>>;

/** One for the window. A write that fails is told to `failed` and never stops what the person was doing. */
export class AlwaysRun {
  constructor(
    private readonly memory: AlwaysMemory,
    private readonly failed: (error: unknown) => void,
  ) {}

  has({ id, line }: TrustedLine): boolean {
    return this.printOf(id) === commandFingerprint(id, line);
  }

  async remember(lines: readonly TrustedLine[]): Promise<void> {
    if (lines.length > 0) {
      await this.save((prints) => ({ ...prints, ...Object.fromEntries(lines.map(({ id, line }) => [id, commandFingerprint(id, line)])) }));
    }
  }

  /** The box as the entry's form opens with it. */
  isTicked(entry: EntityMetadata): boolean {
    return linesOf(entry).some((line) => this.has(line));
  }

  /** The box as the form was saved, for the line that was saved with it. `undefined`: the form had no box. */
  async tick(entry: EntityMetadata, ticked: boolean | undefined): Promise<void> {
    if (ticked === true) {
      await this.remember(linesOf(entry));
    } else if (ticked === false && this.printOf(entry.id) !== undefined) {
      await this.save((prints) => Object.fromEntries(Object.entries(prints).filter(([id]) => id !== entry.id)));
    }
  }

  private prints(): Prints {
    return (this.memory.get(KEY) ?? {}) as Prints;
  }

  private printOf(id: string): string | undefined {
    const prints = this.prints();
    return Object.hasOwn(prints, id) ? prints[id] : undefined;
  }

  private async save(of: (prints: Prints) => Prints): Promise<void> {
    try {
      await changeIn<Prints>(this.memory, KEY, (prints = {}) => of(prints));
    } catch (error) {
      this.failed(error);
    }
  }
}

/** The entry's own line, as its approval names it; none while it has no command or its name cannot stand in it. */
function linesOf(entry: EntityMetadata): readonly TrustedLine[] {
  const resolved = resolveCommand(entry);
  return resolved.kind === 'ready' ? [{ id: entry.id, line: commandTrustText(resolved.line, entry.terminalOs) }] : [];
}
