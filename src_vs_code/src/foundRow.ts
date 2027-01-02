/**
 * The row last clicked while a filter is on (#640), so that the tree can go to it when the filter ends.
 *
 * <p>The view's own selection does not do for this: a filter that hides the row takes the row out of it.</p>
 */
export interface FoundRow {
  readonly accountId: string;
  readonly id: string;
}

export class FoundRows {
  private last: FoundRow | undefined;

  /** A click. Without a filter the person is at the row they want, and the one found earlier is of no use any more. */
  clicked(row: FoundRow, filter: string): void {
    this.last = isOff(filter) ? undefined : row;
  }

  /** The view has a row selected: by a click or the keyboard, or again by the repaint after an emptied box, which changes nothing. */
  selected(row: FoundRow, filter: string): void {
    if (row.id !== this.last?.id || row.accountId !== this.last.accountId) {
      this.clicked(row, filter);
    }
  }

  /** The row to go to, once, when no filter is on any more. */
  takeAfter(filter: string): FoundRow | undefined {
    if (!isOff(filter)) {
      return undefined;
    }
    const { last } = this;
    this.last = undefined;
    return last;
  }
}

/** Blanks filter nothing, as in `treeSearch.ts`. */
function isOff(filter: string): boolean {
  return filter.trim() === '';
}
