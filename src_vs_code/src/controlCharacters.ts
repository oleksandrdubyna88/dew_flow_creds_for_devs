/**
 * Control characters in text that a terminal types (security review, 2026-12-06, finding H1).
 *
 * <p>A terminal's line editor ACTS on a control character instead of storing it: Ctrl-U erases the line typed so far, Ctrl-A and
 * Ctrl-K move and cut, ESC then DEL deletes a word, DEL erases a character. A key path of `x<Ctrl-U>touch m #` is typed as one
 * word, the editor wipes the `ssh -i x` that came before it, and what is left runs — in bash and dash alike. No quoting helps,
 * because the shell never sees these bytes as text. So a word of a typed line holds none, and a whole typed line holds none of the
 * editing ones. One module owns both rules, so every road that types states the same thing.</p>
 */

/** A word (a path, an option, a destination, a remote command): no C0 control, DEL, C1 control, or the Unicode line and paragraph separators. */
const CONTROL_IN_WORD = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** A whole line: the same, except tab, line feed and carriage return, which are the line's own structure and show in the approval. */
const EDITING_CONTROL_IN_LINE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/;

/** Whether a word holds a control character. */
export function hasControlCharacter(word: string): boolean {
  return CONTROL_IN_WORD.test(word);
}

/** The first control character of a word, spelled `U+0015`, or `undefined`. */
export function firstControlCharacter(text: string, wholeLine = false): string | undefined {
  const found = (wholeLine ? EDITING_CONTROL_IN_LINE : CONTROL_IN_WORD).exec(text);
  return found === null ? undefined : `U+${found[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
}

/** The refusal of a line that holds an editing control character, or `undefined` for a line that may be typed. */
export function typedLineRefusal(line: string): string | undefined {
  const control = firstControlCharacter(line, true);
  return control === undefined
    ? undefined
    : `The line holds a control character (${control}). A terminal's line editor acts on it instead of typing it, so the line would not run as it reads. Nothing was typed.`;
}
