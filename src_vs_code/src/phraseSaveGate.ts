import { secondModeOf } from './secondModeMarkup';
import { PaymentFields, pickPaymentFields } from './paymentFields';
import { PhraseLayout, layoutRefusal, layoutsFor, phraseColumns, phraseRefusal } from './phraseLayout';
import { ShuffleCode, isShuffleCode, SHUFFLE_CODES, shuffleTokens } from './shuffle';
import { WordlistId, checksumHolds, hasChecksum, indexOf, isWordlistId, listSpelling, wordlistLabel, wordsOf } from './wordlists';
import { Random } from './decoyDigits';
import { generateDecoyPhrase } from './decoyPhrase';

/**
 * What a phrase save writes — and what it refuses to write.
 *
 * <p>The record is `mixed` (the woven tokens, as an ARRAY and never a joined string), the layout and
 * the two wordlists. Its own presence is what marks it woven — see `wovenKeys` — so `hasMixedField`
 * is true and the edit guard fires. <b>The words themselves are stored nowhere</b>, which is the whole
 * point: what is kept is the phrase and its second column shuffled together, and the method that would
 * separate them again lives only in the person's memory.</p>
 *
 * <p><b>Refusals come BEFORE anything is woven</b>, for the reason S4.4 recorded: a refusal after a
 * filled-in form is the failure being prevented, and after the weave there is no original left to
 * compare anything against.</p>
 *
 * <p>Pure: no `vscode`, and the randomness is a parameter.</p>
 */

/** The form's phrase boxes, read and typed. A word of its column's list is spelled as that list spells it. */
export interface PhraseInput {
  readonly words: readonly string[];
  /** The second column's box. Used only when `ownWords` — a decoy is drawn, not typed. */
  readonly second: readonly string[];
  /** A word that will be stored does not read as it was typed, so the person is told before the save. */
  readonly respelled: boolean;
  readonly ownWords: boolean;
  readonly listFirst: WordlistId;
  readonly listSecond: WordlistId;
  readonly layout: PhraseLayout;
  readonly code: ShuffleCode;
}

/** The default list, and the default everything: an unset select is not a reason to refuse a save. */
const DEFAULT_LIST: WordlistId = 'bip39-en';

/**
 * The boxes off the save payload.
 *
 * <p>Every value is checked rather than trusted — the payload crosses a webview boundary, and a
 * `<select>` posting a list this build does not have would otherwise reach `wordlistOf` and throw
 * inside a save. Unknown values fall back; they never refuse, because a refusal here would be about
 * our own defaults rather than about anything the person did.</p>
 *
 * <p><b>The words are respelled here</b> (#524). A decoy is drawn from a list, so a capital, a composed accent
 * or a decoy in another language tells which half is the person's.</p>
 */
export function phraseInputFrom(data: Record<string, unknown>): PhraseInput {
  const code = text(data, 'phraseMethod');
  return {
    ...columnsFrom(data),
    layout: text(data, 'phraseLayout') === 'horizontal' ? 'horizontal' : 'vertical',
    code: isShuffleCode(code) ? code : SHUFFLE_CODES[0],
  };
}

/** The two columns and their lists. */
function columnsFrom(data: Record<string, unknown>): Omit<PhraseInput, 'layout' | 'code'> {
  // Through the shared reader, so there is ONE definition of what the answer `own` is and one
  // place that decides what an unrecognised answer means. The phrase form keeps its own words on
  // screen; what it must not keep is a second opinion about the value behind them.
  const ownWords = secondModeOf(data.phraseSecondMode) === 'own';
  const listFirst = listOf(data, 'phraseListFirst');
  // A generated decoy comes from the phrase's own list. The second select is hidden then, and still posts its default.
  const listSecond = ownWords ? listOf(data, 'phraseListSecond') : listFirst;
  const first = columnFrom(data, 'phraseWords', listFirst);
  const second = columnFrom(data, 'phraseSecond', listSecond);
  const respelled = first.respelled || (ownWords && second.respelled);
  return { words: first.words, second: second.words, respelled, ownWords, listFirst, listSecond };
}

/** One box's words, each spelled by its column's list, and whether any of them now reads differently. */
function columnFrom(data: Record<string, unknown>, key: string, list: WordlistId): { words: string[]; respelled: boolean } {
  const typed = wordsOf(text(data, key));
  const words = typed.map((word) => listSpelling(word, list));
  // NFD and not NFKD: an accent typed composed is the same text, a capital or a full-width letter is not.
  return { words, respelled: typed.some((word, at) => word.normalize('NFD') !== words[at].normalize('NFD')) };
}

/**
 * Why this cannot be saved, in a sentence — or `''` when it can.
 *
 * <p>A generated decoy is always the phrase's own length, so the pair check for that case is the
 * phrase against itself: what it is really testing is the 6–50 range, which is the half a decoy
 * cannot fix. Only an own-words column can be the wrong LENGTH, and that is the case somebody pastes
 * their way into.</p>
 */
export function phraseRefusalFor(input: PhraseInput): string {
  if (input.words.length === 0) {
    return '';
  }
  const pair = phraseRefusal(input.words, input.ownWords ? input.second : input.words);
  return pair !== '' ? pair : layoutCheck(input);
}

/**
 * What does not check out in what the person TYPED, as a paragraph — or `''` when there is nothing to say.
 *
 * <p>Asked about and never refused: this form also holds passphrases and word lists of one's own, so a length
 * the list checksums nothing at says nothing, whatever the words are. The person's own second column is checked
 * as well — it can be a second real key, and its original is lost the same way. A generated decoy is not typed
 * and is not checked.</p>
 *
 * <p>Never a word, a position or a count: this sentence is on screen, where the phrase must not be.</p>
 */
export function phraseDoubt(input: PhraseInput): string {
  const doubts = [
    columnDoubt('the phrase', input.words, input.listFirst),
    input.ownWords ? columnDoubt('the second column', input.second, input.listSecond) : '',
  ].filter((doubt) => doubt !== '');
  return doubts.length === 0 ? '' : `${doubts.join(' ')} ${DOUBT_ADVICE}`;
}

function columnDoubt(name: string, words: readonly string[], list: WordlistId): string {
  if (!hasChecksum(list, words.length) || checksumHolds(words, list)) {
    return '';
  }
  const unknown = words.some((word) => indexOf(word, list) < 0) ? UNKNOWN_WORD : '';
  return `The checksum of ${name} does not hold for ${wordlistLabel(list)}.${unknown}`;
}

const UNKNOWN_WORD =
  ' At least one of its words is not in that list; such a word is saved exactly as typed, so it stands out beside the list’s '
  + 'own words.';

/** Said when `respelled`: a phrase of one's own made of list words can be case-sensitive, and this is the last chance. */
export const RESPELLED_NOTE =
  'Words of the chosen wordlist are saved as the list spells them, not as you typed them: capitals become lower case '
  + 'and full-width letters become ordinary ones. If that matters for a phrase of your own, cancel.';

const DOUBT_ADVICE =
  'Check what you typed and the chosen wordlist now: once woven there is no original to compare against, so a mistake '
  + 'cannot be found later. Cancel keeps everything you typed in the form. For words of your own, rather than a wallet’s '
  + 'seed, this is expected.';

/** A layout the count cannot carry — the arithmetic the form already removes from the list. */
function layoutCheck(input: PhraseInput): string {
  return layoutsFor(input.words.length).includes(input.layout) ? '' : layoutRefusal(input.words.length);
}

/**
 * The record to store.
 *
 * <p>Callers check `phraseRefusalFor` first. This throws only where `generateDecoyPhrase` does —
 * loudly and by design, because an unbounded search in a save path is a hung window rather than a
 * test failure — and the gate runs a build of its own so that failure is a refusal rather than an
 * exception out of a save.</p>
 *
 * <p><b>The decoy is drawn HERE and only here</b>, on a save that is actually going through. A
 * refusal, a declined confirmation or a second attempt never leaves a spent decoy behind, and the one
 * that is stored is the one this call made.</p>
 */
export function phraseRecordFor(input: PhraseInput, random: Random): PaymentFields {
  if (input.words.length === 0) {
    return {};
  }
  const second = input.ownWords
    ? input.second
    : generateDecoyPhrase({ words: input.words, from: input.listFirst, to: input.listSecond }, random);
  const columns = phraseColumns(input.words, second, input.layout);
  return pickPaymentFields({
    mixed: shuffleTokens(columns.first, columns.secondColumn, input.code),
    layout: input.layout,
    wordlistFirst: input.listFirst,
    wordlistSecond: input.listSecond,
    ownWords: input.ownWords,
    // No `shuffledFields` entry, and that is the design rather than an omission: `mixed` is not a
    // field that got woven, it IS the woven phrase, so its PRESENCE is the mark (`wovenKeys`).
    // Naming it there would be pruned by `pickPaymentFields` anyway — `SHUFFLEABLE_KEYS` excludes
    // it, and the compiler enforces that list.
  });
}

function text(data: Record<string, unknown>, key: string): string {
  const value = data[key];
  return typeof value === 'string' ? value : '';
}

function listOf(data: Record<string, unknown>, key: string): WordlistId {
  const value = data[key];
  return isWordlistId(value) ? value : DEFAULT_LIST;
}
