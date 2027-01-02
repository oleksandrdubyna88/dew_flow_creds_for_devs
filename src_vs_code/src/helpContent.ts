import { HELP_ARTICLE_IDS } from './helpOrder';
import { HELP_PICTURES, HelpPicture } from './helpPictures';
import { EN_BODIES } from './helpEn';
import { RU_BODIES } from './helpRu';
import { UK_BODIES } from './helpUk';
import { DE_BODIES } from './helpDe';
import { ES_BODIES } from './helpEs';

/**
 * The help catalog (tails T21): every article, in the one fixed shape the owner asked for —
 * what it is → why → how to set it up → how to use it → what can go wrong.
 *
 * <p>The TYPE enforces the style: an article that skips *why* does not compile. English is the source and the floor; the other
 * languages fall back VISIBLY, because a missing translation must never hide an article. The bodies live one file per language, keyed
 * by article id (`helpOrder.ts`), the pictures in `helpPictures.ts`, and the messages of the product in `helpTrouble.ts`.
 * `helpCatalog.test.ts` holds all of them together.</p>
 */

export const HELP_LANGUAGES = ['en', 'ru', 'uk', 'de', 'es'] as const;
export type HelpLanguage = (typeof HELP_LANGUAGES)[number];

export const HELP_LANGUAGE_LABELS: Readonly<Record<HelpLanguage, string>> = {
  en: 'English',
  ru: 'Русский',
  uk: 'Українська',
  de: 'Deutsch',
  es: 'Español',
};

/** One article's text in one language. Every field required — the style IS the schema. */
export interface HelpBody {
  readonly title: string;
  readonly whatItIs: string;
  readonly why: string;
  readonly setup: string;
  readonly usage: string;
  readonly whatCanGoWrong: string;
  /** What each picture of `helpPictures.ts` shows, in the same order: under the picture, and for a reader who cannot see it. */
  readonly pictures: readonly string[];
}

export interface HelpArticle {
  readonly id: string;
  /** English is the floor; the rest appear as they are translated. */
  readonly en: HelpBody;
  readonly ru?: HelpBody;
  readonly uk?: HelpBody;
  readonly de?: HelpBody;
  readonly es?: HelpBody;
  readonly pictures: readonly HelpPicture[];
}

/** The article as shown: the asked language, or English with a visible note. */
export function bodyFor(
  article: HelpArticle,
  language: HelpLanguage,
): { body: HelpBody; fallback: boolean } {
  const body = article[language];
  return body === undefined ? { body: article.en, fallback: language !== 'en' } : { body, fallback: false };
}

/** Every language's bodies, so assembly is a loop rather than five hand-written lines. */
const BODIES: Readonly<Record<HelpLanguage, Readonly<Record<string, HelpBody>>>> = {
  en: EN_BODIES,
  ru: RU_BODIES,
  uk: UK_BODIES,
  de: DE_BODIES,
  es: ES_BODIES,
};

/**
 * The catalog, assembled in the documented order.
 *
 * <p>An id with no English body would be an article nobody can read, so it is dropped here rather
 * than shipped half-present — and the test asserts that never happens, because dropping one
 * silently is the failure this arrangement could introduce that the single file could not.</p>
 */
export const HELP_ARTICLES: readonly HelpArticle[] = HELP_ARTICLE_IDS.flatMap((id) => {
  const en = EN_BODIES[id];
  return en === undefined ? [] : [{ id, en, pictures: HELP_PICTURES[id] ?? [], ...translationsOf(id) }];
});

/** Whichever languages have this article, as the optional fields of `HelpArticle`. */
function translationsOf(id: string): Partial<Record<HelpLanguage, HelpBody>> {
  const found: Partial<Record<HelpLanguage, HelpBody>> = {};
  for (const language of HELP_LANGUAGES) {
    const body = BODIES[language][id];
    if (language !== 'en' && body !== undefined) {
      found[language] = body;
    }
  }
  return found;
}

export { HELP_GROUPS } from './helpOrder';

/** One article by id, or nothing — the lookup the panel and the tests use. */
export function helpArticle(id: string): HelpArticle | undefined {
  return HELP_ARTICLES.find((article) => article.id === id);
}
