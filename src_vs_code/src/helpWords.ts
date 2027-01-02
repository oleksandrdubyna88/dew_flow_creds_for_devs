import type { HelpLanguage } from './helpContent';
import type { HelpGroupId } from './helpOrder';
import type { HelpSection } from './helpPictures';

/** The help page's own words, for each language. */
export const SECTION_LABELS: Record<HelpLanguage, Readonly<Record<HelpSection, string>>> = {
  en: { whatItIs: 'What it is', why: 'Why', setup: 'How to set it up', usage: 'How to use it', whatCanGoWrong: 'What can go wrong' },
  ru: { whatItIs: 'Что это', why: 'Зачем', setup: 'Как настроить', usage: 'Как пользоваться', whatCanGoWrong: 'Что может пойти не так' },
  uk: { whatItIs: 'Що це', why: 'Навіщо', setup: 'Як налаштувати', usage: 'Як користуватися', whatCanGoWrong: 'Що може піти не так' },
  de: { whatItIs: 'Was es ist', why: 'Warum', setup: 'Einrichtung', usage: 'Verwendung', whatCanGoWrong: 'Was schiefgehen kann' },
  es: { whatItIs: 'Qué es', why: 'Por qué', setup: 'Cómo configurarlo', usage: 'Cómo usarlo', whatCanGoWrong: 'Qué puede salir mal' },
};

export interface HelpWords {
  readonly search: string;
  readonly back: string;
  readonly home: string;
  readonly fallback: string;
  readonly noHits: string;
  /** Over the messages a search found. */
  readonly messages: string;
  /** Over the articles a search found. */
  readonly articles: string;
  readonly cause: string;
  readonly fix: string;
  /** The button of one article, and the button of the whole help. */
  readonly copyOne: string;
  readonly copyAll: string;
  readonly copied: string;
  /** The headings of the index. */
  readonly groups: Readonly<Record<HelpGroupId, string>>;
}

export const HELP_UI: Record<HelpLanguage, HelpWords> = {
  en: {
    search: 'Search, or paste an error message…', back: '← Back', home: 'Help', fallback: 'Not translated yet: this is the English text.', noHits: 'Nothing matches. Try fewer words.',
    messages: 'Messages', articles: 'Articles', cause: 'Why:', fix: 'What to do:', copyOne: 'Copy for an AI', copyAll: 'Copy the whole help for an AI', copied: 'Copied',
    groups: { answers: 'Something does not work', start: 'First steps', entries: 'Entries and what they hold', servers: 'Servers and SSH', terminals: 'Terminals, scripts and secrets in programs', agents: 'AI agents', cli: 'Command line and WSL', safety: 'Protection, sync and copies', people: 'Other people', company: 'Company server' },
  },
  ru: {
    search: 'Поиск; можно вставить текст ошибки…', back: '← Назад', home: 'Справка', fallback: 'Ещё не переведено: это английский текст.', noHits: 'Ничего не найдено. Попробуйте меньше слов.',
    messages: 'Сообщения', articles: 'Статьи', cause: 'Почему:', fix: 'Что делать:', copyOne: 'Скопировать для ИИ', copyAll: 'Скопировать всю справку для ИИ', copied: 'Скопировано',
    groups: { answers: 'Что-то не работает', start: 'Первые шаги', entries: 'Записи и что в них хранится', servers: 'Серверы и SSH', terminals: 'Терминалы, скрипты и секреты в программах', agents: 'ИИ-агенты', cli: 'Командная строка и WSL', safety: 'Защита, синхронизация и копии', people: 'Другие люди', company: 'Сервер компании' },
  },
  uk: {
    search: 'Пошук; можна вставити текст помилки…', back: '← Назад', home: 'Довідка', fallback: 'Ще не перекладено: це англійський текст.', noHits: 'Нічого не знайдено. Спробуйте менше слів.',
    messages: 'Повідомлення', articles: 'Статті', cause: 'Чому:', fix: 'Що робити:', copyOne: 'Скопіювати для ШІ', copyAll: 'Скопіювати всю довідку для ШІ', copied: 'Скопійовано',
    groups: { answers: 'Щось не працює', start: 'Перші кроки', entries: 'Записи та що в них зберігається', servers: 'Сервери та SSH', terminals: 'Термінали, скрипти й секрети в програмах', agents: 'ШІ-агенти', cli: 'Командний рядок і WSL', safety: 'Захист, синхронізація та копії', people: 'Інші люди', company: 'Сервер компанії' },
  },
  de: {
    search: 'Suchen oder eine Fehlermeldung einfügen…', back: '← Zurück', home: 'Hilfe', fallback: 'Noch nicht übersetzt: Dies ist der englische Text.', noHits: 'Keine Treffer. Versuchen Sie es mit weniger Wörtern.',
    messages: 'Meldungen', articles: 'Artikel', cause: 'Warum:', fix: 'Was tun:', copyOne: 'Für eine KI kopieren', copyAll: 'Ganze Hilfe für eine KI kopieren', copied: 'Kopiert',
    groups: { answers: 'Etwas funktioniert nicht', start: 'Erste Schritte', entries: 'Einträge und ihr Inhalt', servers: 'Server und SSH', terminals: 'Terminals, Skripte und Geheimnisse in Programmen', agents: 'KI-Agenten', cli: 'Kommandozeile und WSL', safety: 'Schutz, Synchronisierung und Kopien', people: 'Andere Personen', company: 'Firmenserver' },
  },
  es: {
    search: 'Buscar o pegar un mensaje de error…', back: '← Atrás', home: 'Ayuda', fallback: 'Aún sin traducir: este es el texto en inglés.', noHits: 'Sin resultados. Pruebe con menos palabras.',
    messages: 'Mensajes', articles: 'Artículos', cause: 'Por qué:', fix: 'Qué hacer:', copyOne: 'Copiar para una IA', copyAll: 'Copiar toda la ayuda para una IA', copied: 'Copiado',
    groups: { answers: 'Algo no funciona', start: 'Primeros pasos', entries: 'Entradas y lo que guardan', servers: 'Servidores y SSH', terminals: 'Terminales, scripts y secretos en programas', agents: 'Agentes de IA', cli: 'Línea de comandos y WSL', safety: 'Protección, sincronización y copias', people: 'Otras personas', company: 'Servidor de la empresa' },
  },
};
