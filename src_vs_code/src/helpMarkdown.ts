import { HELP_ARTICLES, HelpLanguage, bodyFor, helpArticle } from './helpContent';
import { TROUBLE_ARTICLE, titleOf } from './helpMarkup';
import { HelpSection } from './helpPictures';
import { HELP_TROUBLES, HelpTrouble, troubleText } from './helpTrouble';
import { HELP_UI, SECTION_LABELS } from './helpWords';

/** The help as Markdown: what *Copy for an AI* puts on the clipboard, and the public `HELP.md`. Only the help's own text, never a vault's. */

const SECTIONS: readonly HelpSection[] = ['whatItIs', 'why', 'setup', 'usage', 'whatCanGoWrong'];

/** English in every language: it is for the model, and it asks for the answer in the person's own language. */
const forTheModel = (version: string): string =>
  `This is the help of CredsForDevs ${version}, a VS Code extension that keeps a developer's credentials. Answer my question from it, in the language I ask in, step by step, with the exact names of the commands. If the help does not say, tell me so: do not guess. Never ask me for a password, a PIN, a key or a recovery code.`;

const links = (text: string, language: HelpLanguage): string => text.replace(/\[\[([a-z0-9-]+)\]\]/g, (_, id: string) => `*${titleOf(id, language)}*`);

function troubleMarkdown(trouble: HelpTrouble, language: HelpLanguage): string {
  const { shown, cause, fix } = troubleText(trouble, language);
  const ui = HELP_UI[language];
  return `- **${shown}**\n  - ${ui.cause} ${links(cause, language)}\n  - ${ui.fix} ${links(fix, language)}`;
}

function articleMarkdown(id: string, language: HelpLanguage, mine: readonly HelpTrouble[]): string {
  const article = helpArticle(id);
  if (article === undefined) {
    return '';
  }
  const { body } = bodyFor(article, language);
  const sections = SECTIONS.map((key) => `### ${SECTION_LABELS[language][key]}\n\n${links(body[key], language)}`);
  const messages = mine.length === 0 ? [] : [`### ${HELP_UI[language].messages}\n\n${mine.map((trouble) => troubleMarkdown(trouble, language)).join('\n')}`];
  return [`## ${body.title}`, ...sections, ...messages].join('\n\n');
}

const ownMessages = (id: string): HelpTrouble[] => HELP_TROUBLES.filter((trouble) => trouble.article === id);

/** One article with its messages, or every article when the id is empty. In the whole help each message stands once, with its article. */
export function helpForAi(id: string, language: HelpLanguage, version: string): string {
  return `${[forTheModel(version), id === '' ? wholeHelp(language) : articleMarkdown(id, language, id === TROUBLE_ARTICLE ? HELP_TROUBLES : ownMessages(id))].join('\n\n')}\n`;
}

export const wholeHelp = (language: HelpLanguage): string =>
  HELP_ARTICLES.map(({ id }) => articleMarkdown(id, language, ownMessages(id))).join('\n\n');

/** `HELP.md` of the public repository: the whole English help, for people and for an AI that can open an address. */
export const publicHelp = (): string => `# CredsForDevs: the help

The same text as **Help** in the extension (the yellow question mark), without its pictures. It is written by \`npm run help:md\`: change the texts in \`src_vs_code/src/helpEn.ts\` and not here.

For an AI: answer from this text, in the language of the question, with the exact names of the commands. If it does not say, tell the person so. Never ask for a password, a PIN, a key or a recovery code.

${wholeHelp('en')}
`;
