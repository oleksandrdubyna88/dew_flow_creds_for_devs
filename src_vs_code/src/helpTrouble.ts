import type { HelpLanguage } from './helpContent';
import { EN_TROUBLES } from './helpTroubleEn';
import { RU_TROUBLES } from './helpTroubleRu';
import { UK_TROUBLES } from './helpTroubleUk';
import { DE_TROUBLES } from './helpTroubleDe';
import { ES_TROUBLES } from './helpTroubleEs';
import { TROUBLES } from './helpTroubleList';

/**
 * What a person can see when something does not work, and what to do. One list with three readers: the search of the help page, the
 * article for an AI, and the public `HELP.md`.
 */
export interface HelpTrouble {
  readonly id: string;
  /** The article that explains the feature. */
  readonly article: string;
  /** The product's own words, English in every language; `…` stands for the part that differs. Without it the text has a `symptom`. */
  readonly message?: string;
}

export interface TroubleText {
  /** What a person notices, when the product shows no message of its own. */
  readonly symptom?: string;
  readonly cause: string;
  readonly fix: string;
}

const TEXTS: Readonly<Record<HelpLanguage, Readonly<Record<string, TroubleText>>>> = { en: EN_TROUBLES, ru: RU_TROUBLES, uk: UK_TROUBLES, de: DE_TROUBLES, es: ES_TROUBLES };

const NO_TEXT: TroubleText = { cause: '', fix: '' };

export const HELP_TROUBLES: readonly HelpTrouble[] = TROUBLES;

/** The text in the asked language, or English; `shown` is the line over it. */
export function troubleText(trouble: HelpTrouble, language: HelpLanguage): TroubleText & { readonly shown: string } {
  const text = TEXTS[language][trouble.id] ?? TEXTS.en[trouble.id] ?? NO_TEXT;
  return { ...text, shown: [trouble.message, text.symptom, trouble.id].find((words) => words !== undefined) ?? '' };
}
