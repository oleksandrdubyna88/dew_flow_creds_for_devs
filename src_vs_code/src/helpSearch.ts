/**
 * The search of the help page. Both functions are written into the page with `toString()`, so each one stands alone: no imports, and
 * nothing of this file used inside them.
 *
 * <p>A person types two words, or pastes a whole error message with their own names in it. So a word that the help does not have at all
 * (a host, an entry's name) is left out of the count when enough other words are known, and a rare word says more than a common one.</p>
 */
export interface HelpDoc {
  readonly id: string;
  readonly title: string;
  readonly text: string;
}

export interface IndexedDoc {
  readonly id: string;
  readonly title: string;
  readonly text: string;
}

export interface HelpHit {
  readonly id: string;
  /** The rarest word of the query that this one has: where to look in the text. */
  readonly word: string;
}

/** The text as it is compared: small letters, no quotes, dashes or marks, one space between words. */
export function plainText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[-‑–—/_«»"“”„'’`…*.,:;!?$()[\]{}<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function searchHelp(query: string, docs: readonly IndexedDoc[]): HelpHit[] {
  // A whole log may be pasted: this many different words are enough to know the message by.
  const words = [...new Set(query.split(' '))].slice(0, 400);
  const line = ` ${query} `;
  const weightOf = (having: number): number => (having === 0 ? 0 : Math.log(1 + docs.length / having));
  const weights = words.map((word) => weightOf(docs.filter((doc) => doc.text.includes(word)).length));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const pasted = words.length >= 4;
  const count = (checks: boolean[]): number => checks.filter(Boolean).length;

  /** The message stands in the paste word by word: then the rest does not count against it, and of two such messages the longer one is meant. */
  const inOnePiece = ({ title }: IndexedDoc): boolean => line.startsWith(` ${title} `) || (title.includes(' ') && line.includes(` ${title} `));
  /** Or all its words do, with other words between them. */
  const inPieces = (message: string[]): boolean => message.length >= 3 && message.every((word) => words.includes(word));
  const places = ({ title, text }: IndexedDoc): number =>
    count([` ${title} `.includes(line), title.includes(query), words.every((word) => ` ${title}`.includes(` ${word}`)), text.includes(query)]);
  // An article that says the words again and again is about them; one that says them once mentions them.
  const often = ({ text }: IndexedDoc): number => Math.min(text.split(query).length - 1, 6) / 4;

  const scored = docs.map((doc) => {
    const found = words.map((word, at) => ({ word, weight: doc.text.includes(word) ? weights[at] ?? 0 : 0 }));
    const message = doc.title.split(' ');
    const exact = inOnePiece(doc) ? 1 + message.length / words.length : 0;
    const share = exact > 0 || inPieces(message) ? 1 : found.reduce((sum, { weight }) => sum + weight, 0) / total;
    const rarest = found.reduce((best, next) => (next.weight > best.weight ? next : best));
    return { id: doc.id, word: rarest.word, share, exact, score: share + places(doc) + often(doc) + exact };
  });
  // Of a pasted message: what is nearly as near as the best one, and has at least half of it.
  const best = scored.reduce((most, { share }) => Math.max(most, share), 0);
  const enough = pasted ? Math.max(0.5, best * 0.75) : 1;
  // Of a few typed words each must be known, unless a whole message stands among them.
  const known = pasted || !weights.includes(0);
  return scored
    .filter(({ share, exact }) => share >= enough - 1e-9 && (known || exact > 0))
    .sort((a, b) => b.score - a.score)
    .filter(({ id }, at, all) => all.findIndex((other) => other.id === id) === at)
    .map(({ id, word }) => ({ id, word }));
}
