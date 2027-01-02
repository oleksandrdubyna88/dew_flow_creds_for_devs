/** What makes a text read differently from what it says, for the questions in which a person allows a query of an agent (issue #519). Pure. */

/** Signs that turn the order of what is shown around them, and half of a sign that no byte can carry. */
export const MISLEADING = /[\u202a-\u202e\u2066-\u2069]|\p{Surrogate}/u;

const ESCAPES = /\\(?:u.{4}|.)/g;

/** Whether a JSON text writes a letter, a digit or a common sign as its number, such as `\u0041`. */
export const hidesLetters = (json: string): boolean => (json.match(ESCAPES) ?? []).some((escape) => /^\\u00[2-7]/.test(escape));

/** An emoji of Unicode's own list, such as a heart or a family: its joiners and selectors are seen as a part of it. Not `#` and `*` in a box, which a database reads as a comment or a sign. A literal with the flag `v` needs a newer compile target. */
const EMOJI = new RegExp('(?![#*])\\p{RGI_Emoji}', 'gv');

/**
 * A sign that shows nothing, that changes how its neighbours are shown, or that looks like a space and is none: PostgreSQL and MySQL read a no-break
 * space as a letter of a name. A line end and a tab are none of these.
 */
const UNSEEN_SIGNS = String.raw`\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Z}\p{Default_Ignorable_Code_Point}\u2800\ufffc\u{13441}\u{13442}`;
const UNSEEN = new RegExp(String.raw`\r(?!\n)|(?![\t\n\r ])[${UNSEEN_SIGNS}]|(?<=[#*])\u20e3`, 'u');

/** One sign that a name has to be written without, and is written as its number instead: all that {@link unreadable} refuses, and what no font may know. A blank is none. */
export const TO_NUMBER = String.raw`(?! )[${UNSEEN_SIGNS}\p{Cn}\u20e3]`;

/** Six lines in a row that hold nothing but blanks, from the start of a line. */
const BLANK_LINES = /(?<![^\n])(?:[ \r]*\n){6}/;

/** More blanks than 100 within a line. Both are looked for with each tab as eight blanks, and when no other kind of blank is left ({@link UNSEEN}). */
const WIDE_GAP = / {101}/;

const codeOf = (sign: string): string => `U+${(sign.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;

/** Why a query or a statement of an agent is refused for its length, a sign or a gap before the person is asked, or `undefined` when it breaks none of these rules. */
export function unreadable(text: string, name: 'query' | 'statement'): string | undefined {
  return text.length > 8000 ? `That ${name} is too long (8000 characters maximum).` : (unseenSign(text) ?? wideGap(text.replace(/\t/g, ' '.repeat(8))));
}

function unseenSign(text: string): string | undefined {
  const unseen = UNSEEN.exec(text.replace(EMOJI, (emoji) => '.'.repeat(emoji.length)));
  return unseen === null
    ? undefined
    : `The text holds the sign ${codeOf(unseen[0])} as character ${[...text.slice(0, unseen.index)].length + 1}, which the person who is asked would not see as what it is. ` +
        'Leave it out, or write it with a function or an escape of that database.';
}

function wideGap(text: string): string | undefined {
  const lineOf = (index: number): number => text.slice(0, index).split('\n').length;
  const lines = BLANK_LINES.exec(text);
  if (lines !== null) {
    return `The text holds more than 5 blank lines in a row, from line ${lineOf(lines.index)} on. They would move the rest out of the sight of the person who is asked. Leave some out.`;
  }
  const gap = WIDE_GAP.exec(text);
  return gap === null
    ? undefined
    : `The text holds a gap wider than 100 blanks in line ${lineOf(gap.index)}, where a tab counts as 8. It would move the rest out of the sight of the person who is asked. Shorten it.`;
}
