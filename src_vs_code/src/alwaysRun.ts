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

const KEY = 'credSshManager.alwaysRunAfterRestart';

type Prints = Readonly<Record<string, string>>;

export class AlwaysRun {
  constructor(private readonly memory: AlwaysMemory) {}

  has({ id, line }: TrustedLine): boolean {
    return this.prints().get(id) === commandFingerprint(id, line);
  }

  remember(lines: readonly TrustedLine[]): Thenable<void> {
    return this.save(new Map([...this.prints(), ...lines.map(({ id, line }) => [id, commandFingerprint(id, line)] as const)]));
  }

  /** The box as the entry's form opens with it. */
  isTicked(entry: EntityMetadata): boolean {
    return linesOf(entry).some((line) => this.has(line));
  }

  /** The box as the form was saved, for the line that was saved with it. `undefined`: the form had no box. */
  async tick(entry: EntityMetadata, ticked: boolean | undefined): Promise<void> {
    if (ticked === true) {
      await this.remember(linesOf(entry));
    } else if (ticked === false && this.prints().has(entry.id)) {
      await this.save(new Map([...this.prints()].filter(([id]) => id !== entry.id)));
    }
  }

  private prints(): ReadonlyMap<string, string> {
    return new Map(Object.entries((this.memory.get(KEY) ?? {}) as Prints));
  }

  private save(prints: ReadonlyMap<string, string>): Thenable<void> {
    return this.memory.update(KEY, Object.fromEntries(prints));
  }
}

/** The entry's own line, as its approval names it; none while it has no command or its name cannot stand in it. */
function linesOf(entry: EntityMetadata): readonly TrustedLine[] {
  const resolved = resolveCommand(entry);
  return resolved.kind === 'ready' ? [{ id: entry.id, line: commandTrustText(resolved.line, entry.terminalOs) }] : [];
}
