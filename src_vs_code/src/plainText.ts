/** What makes a text read differently from what it says, for the questions in which a person allows a query of an agent (issue #519). Pure. */

/** Signs that turn the order of what is shown around them, and half of a sign that no byte can carry. */
export const MISLEADING = /[\u202a-\u202e\u2066-\u2069]|\p{Surrogate}/u;

const ESCAPES = /\\(?:u.{4}|.)/g;

/** Whether a JSON text writes a letter, a digit or a common sign as its number, such as `\u0041`. */
export const hidesLetters = (json: string): boolean => (json.match(ESCAPES) ?? []).some((escape) => /^\\u00[2-7]/.test(escape));

/** An emoji of Unicode's own list, such as a heart or a family: its joiners and selectors are seen as a part of it. A literal with the flag `v` needs a newer compile target. */
const EMOJI = new RegExp('\\p{RGI_Emoji}', 'gv');

/** A sign that shows nothing, or that changes how its neighbours are shown. A line end and a tab are none. */
const UNSEEN = /\r(?!\n)|(?![\t\n\r])[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;

/** More than 5 blank lines in a row, or blanks wider than 100 within a line: what comes after them stands out of sight. */
const WIDE_GAP = /(?:[^\S\n]*\n){7}|[^\S\n]{101}/;

const codeOf = (sign: string): string => `U+${(sign.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;

/** Why a query or a statement of an agent cannot be put before a person as it is, or `undefined` when what they would see is what would run. */
export function unreadable(text: string, name: 'query' | 'statement'): string | undefined {
  if (text.length > 8000) {
    return `That ${name} is too long (8000 characters maximum).`;
  }
  const unseen = UNSEEN.exec(text.replace(EMOJI, (emoji) => '.'.repeat(emoji.length)));
  if (unseen !== null) {
    return (
      `The text holds the sign ${codeOf(unseen[0])} at position ${unseen.index + 1}, which the person who is asked would not see. ` +
      'Leave it out, or write it in another way, such as with CHR() or CHAR() in SQL or with \\u in JSON.'
    );
  }
  return WIDE_GAP.test(text.replace(/\t/g, '    '))
    ? 'The text holds more than 5 blank lines or a gap wider than 100 blanks, which would move the rest out of the sight of the person who is asked. Shorten it.'
    : undefined;
}
