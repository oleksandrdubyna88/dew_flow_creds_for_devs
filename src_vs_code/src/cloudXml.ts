import { insist } from './dbLink';

/** The XML of Amazon S3 and Azure Blob: elements and text (issue #519, step 4). Pure. Attributes are passed over; a document type, and with it an entity of its own, is refused. */

export interface XmlElement {
  readonly name: string;
  /** The text straight inside, with nothing trimmed. */
  readonly text: string;
  readonly children: readonly XmlElement[];
}

interface Open {
  readonly name: string;
  text: string;
  readonly children: XmlElement[];
}

const MAX_DEPTH = 20;
const ENTITIES: ReadonlyMap<string, string> = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"]]);
const TOKEN = /<\?[^>]*\?>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)/y;

function entity(name: string): string {
  const [, hex, digits] = /^#(?:x([0-9a-f]{1,6})|(\d{1,7}))$/i.exec(name) ?? [];
  const point = hex === undefined ? Number(digits) : Number.parseInt(hex, 16);
  const known = Number.isNaN(point) ? ENTITIES.get(name) : pointText(point);
  insist(known !== undefined);
  return known as string;
}

/** No NUL and no half of a letter: neither is a character of XML. */
const pointText = (point: number): string | undefined => (point > 0x10ffff || /^[\0\p{Cs}]$/u.test(String.fromCodePoint(point)) ? undefined : String.fromCodePoint(point));

const plain = (text: string): string => text.replace(/&([^;&]*);?/g, (_all, name: string) => entity(name));

class Reader {
  private readonly stack: Open[] = [{ name: '', text: '', children: [] }];

  private get at(): Open {
    return this.stack[this.stack.length - 1];
  }

  open(name: string, isClosed: boolean): void {
    insist(this.stack.length <= MAX_DEPTH);
    this.stack.push({ name, text: '', children: [] });
    if (isClosed) {
      this.close(name);
    }
  }

  close(name: string): void {
    const done = this.stack.pop();
    insist(done !== undefined && done.name === name && this.stack.length > 0);
    this.at.children.push(done as XmlElement);
  }

  add(text: string): void {
    this.at.text += plain(text);
  }

  root(): XmlElement {
    const { children, text } = this.at;
    insist(this.stack.length === 1 && children.length === 1 && text.trim() === '');
    return children[0];
  }
}

function put(reader: Reader, [, slash, name, , closed, text]: RegExpExecArray): void {
  if (text !== undefined) {
    reader.add(text);
  } else if (name !== undefined) {
    (slash === '/' ? reader.close.bind(reader) : reader.open.bind(reader))(name, closed === '/');
  }
}

/** The one element of a document; throws the error of a broken protocol for anything else. */
export function readXml(document: string): XmlElement {
  const reader = new Reader();
  const source = document.replace(/^\uFEFF/, '');
  for (TOKEN.lastIndex = 0; TOKEN.lastIndex < source.length; ) {
    const token = TOKEN.exec(source);
    insist(token !== null);
    put(reader, token as RegExpExecArray);
  }
  return reader.root();
}

export const childrenOf = (element: XmlElement | undefined, name: string): readonly XmlElement[] => element?.children.filter((child) => child.name === name) ?? [];

/** The text of the first child of that name. */
export const textOf = (element: XmlElement | undefined, name: string): string | undefined => childrenOf(element, name)[0]?.text;
