import { CLOUD_ENGINES, CLOUD_NAMES, type CloudEngine, type CloudFields, type CloudRead, type S3Store, SCOPE_WORDS, checkedS3, cloudEngineOf, cloudSite, readCloudStore, s3Parts, writeS3 } from './cloudStore';
import { CLOUD_CLIENTS } from './cloudClients';
import { escapeHtml, jsonForScript } from './webviewHtml';

/**
 * The fields of a cloud storage in the entry form (issue #519, step 4): the types in the list, the inputs, the script that shows them, and what a save takes from them.
 *
 * <p>They stand beside the fields of a database and never write into them: a change of the type only shows one family and hides the other, so a look at
 * another type and back loses nothing. Only the family of the chosen type is saved.</p>
 */

interface Stored {
  readonly details: (CloudFields & { readonly cloudScope?: string }) | undefined;
  readonly connection: string | undefined;
}

/** The types this version can ask, and that of the entry itself: an entry of a later version keeps its type here. */
const offered = (own: CloudEngine | undefined, served: readonly string[]): readonly CloudEngine[] => CLOUD_ENGINES.filter((engine) => served.includes(engine) || engine === own);

/** The group at the end of the list of types; nothing while there is no type to offer. */
export function cloudTypeOptions(details: CloudFields | undefined, served: readonly string[] = Object.keys(CLOUD_CLIENTS)): string {
  const own = cloudEngineOf(details ?? {});
  const options = offered(own, served).map((engine) => `<option value="${engine}"${engine === own ? ' selected' : ''}>${CLOUD_NAMES[engine]}</option>`);
  return options.length === 0 ? '' : `<optgroup label="Cloud storage">${options.join('')}</optgroup>`;
}

interface Field {
  readonly id: string;
  readonly label: string;
  readonly value: string | undefined;
  readonly hint: string;
  readonly isSecret?: boolean;
}

function fieldHtml({ id, label, value = '', hint, isSecret }: Field): string {
  return `<label for="${id}" id="${id}Label">${label}</label>
    <input id="${id}" type="${isSecret === true ? 'password' : 'text'}" autocomplete="off" spellcheck="false" aria-describedby="${id}Hint" value="${escapeHtml(value)}">
    <p class="hint" id="${id}Hint">${hint}</p>`;
}

const scopeHint = (word: string): string => `An agent can use only this ${word}. Type * to allow all of them.`;

function s3Html({ region, keyId, secret, scope, token, owner }: Partial<S3Store>): string {
  const isOpen = Boolean(token ?? owner);
  return [
    fieldHtml({ id: 's3Region', label: 'Region', value: region, hint: 'Such as eu-central-1.' }),
    fieldHtml({ id: 's3KeyId', label: 'Access key ID', value: keyId, hint: 'Amazon shows it beside the secret key.' }),
    fieldHtml({ id: 's3Secret', label: 'Secret access key', value: secret, isSecret: true, hint: 'It is kept encrypted, and no agent can read it.' }),
    fieldHtml({ id: 's3Bucket', label: 'Bucket', value: scope, hint: scopeHint('bucket') }),
    `<details${isOpen ? ' open' : ''}><summary>More: session token, account of the bucket owner</summary>`,
    fieldHtml({ id: 's3Token', label: 'Session token (optional)', value: token, isSecret: true, hint: 'For a key that ends after some hours.' }),
    fieldHtml({ id: 's3Owner', label: 'Account of the bucket owner (optional)', value: owner, hint: '12 digits. A request fails if the bucket belongs to another account.' }),
    '</details>',
  ].join('\n    ');
}

const azureHtml = (text: string | undefined, scope: string | undefined): string =>
  [
    fieldHtml({ id: 'azureText', label: 'Connection string or SAS address', value: text, isSecret: true, hint: 'Copy it from the Azure portal: Access keys, or Shared access signature.' }),
    fieldHtml({ id: 'azureScope', label: 'Container', value: scope, hint: scopeHint('container') }),
  ].join('\n    ');

const engineIn = ({ details }: Stored): CloudEngine | undefined => cloudEngineOf(details ?? {});

const s3In = (stored: Stored): Partial<S3Store> => (engineIn(stored) === 's3' ? s3Parts(stored.connection ?? '') : undefined) ?? {};

const NOTHING: Stored = { details: undefined, connection: undefined };
const azureIn = (stored: Stored): Stored => ([undefined, 's3'].includes(engineIn(stored)) ? NOTHING : stored);

/** Both families and the sentence; the script shows what belongs to the chosen type. */
export function cloudFieldsHtml(stored: Stored): string {
  const azure = azureIn(stored);
  return `<div id="s3Fields" style="display: none">
    ${s3Html(s3In(stored))}
    </div>
    <div id="azureFields" style="display: none">
    ${azureHtml(azure.connection, azure.details?.cloudScope)}
    </div>
    <p class="hint cloudReach" id="cloudReach" role="status" aria-live="polite" style="display: none"></p>`;
}

/** What the box of a database holds at the start: the secret of a cloud storage is not one of its strings. */
export const databaseString = (stored: Stored): string => (engineIn(stored) === undefined ? (stored.connection ?? '') : '');

/** A fragment of the page's one script, beside the `val` and `show` it uses. */
export function cloudFormScript(): string {
  return `// ---- Cloud storage: its own fields, and what the entry is for ----
  const CLOUD_WORDS = ${jsonForScript(SCOPE_WORDS)};
  const ONLY_READS = ' This version only reads: an agent cannot change or delete anything with it.';
  const cloudText = (id, text) => { document.getElementById(id).textContent = text; };

  function cloudReachOf(type) {
    const word = CLOUD_WORDS[type];
    const name = val(type === 's3' ? 's3Bucket' : 'azureScope').trim();
    const region = type === 's3' ? val('s3Region').trim() : '';
    if (name === '') { return ''; }
    return name === '*'
      ? 'Warning: this entry is for every ' + word + ' that the key can open. Type one name if the agent needs only one.' + ONLY_READS
      : 'This entry is only for the ' + word + ' "' + name + '"' + (region === '' ? '' : ' in ' + region) + '.' + ONLY_READS;
  }
  function updateCloud() {
    const type = val('dbType');
    const word = CLOUD_WORDS[type];
    const reach = word ? cloudReachOf(type) : '';
    show('dbFields', !word);
    show('s3Fields', type === 's3');
    show('azureFields', !!word && type !== 's3');
    show('cloudReach', reach !== '');
    cloudText('cloudReach', reach);
    if (word && type !== 's3') {
      cloudText('azureScopeLabel', word.charAt(0).toUpperCase() + word.slice(1));
      cloudText('azureScopeHint', 'An agent can use only this ' + word + '. Type * to allow all of them.');
    }
  }
  document.getElementById('dbType').addEventListener('change', updateCloud);
  // Once a name is written, not at every letter: the sentence is read aloud each time.
  for (const id of ['s3Region', 's3Bucket', 'azureScope']) { document.getElementById(id).addEventListener('change', updateCloud); }
  updateCloud();
  const collectCloud = () => ({
    region: val('s3Region'), keyId: val('s3KeyId'), secret: val('s3Secret'), bucket: val('s3Bucket'), token: val('s3Token'), owner: val('s3Owner'),
    text: val('azureText'), scope: val('azureScope'),
  });`;
}

/** Why the fields cannot be saved, for the person. */
export function cloudSaveRefusal(type: string, posted: unknown): string | undefined {
  const saved = cloudSaved(type, posted);
  return saved?.ok === false ? `${saved.sentence} Nothing has been saved.` : undefined;
}

/** What a save takes from the fields: the text for the secret slot with the name and the address beside it, or why the save is refused. */
export type CloudSaved = { readonly ok: true; readonly connection: string; readonly cloudScope: string; readonly cloudSite: string } | { readonly ok: false; readonly sentence: string };

const textIn = (posted: unknown, name: string): string => {
  const value = (posted as Readonly<Record<string, unknown>> | undefined)?.[name];
  return typeof value === 'string' ? value.trim() : '';
};

const orNothing = (text: string): string | undefined => (text === '' ? undefined : text);

function s3Saved(posted: unknown): CloudSaved {
  const at = (name: string): string => textIn(posted, name);
  const store: S3Store = { engine: 's3', region: at('region'), keyId: at('keyId'), secret: at('secret'), scope: at('bucket'), token: orNothing(at('token')), owner: orNothing(at('owner').replace(/[\s-]/g, '')) };
  const read = checkedS3(store);
  return read.ok ? { ok: true, connection: writeS3(store), cloudScope: store.scope, cloudSite: cloudSite(store) } : read;
}

function azureSaved(engine: CloudEngine, posted: unknown): CloudSaved {
  const [connection, cloudScope] = [textIn(posted, 'text'), textIn(posted, 'scope')];
  const read: CloudRead = readCloudStore(engine, connection, cloudScope);
  return read.ok ? { ok: true, connection, cloudScope, cloudSite: cloudSite(read.store) } : read;
}

/** `undefined` for an entry that is no cloud storage by the type that was chosen. */
export function cloudSaved(type: string, posted: unknown): CloudSaved | undefined {
  const engine = cloudEngineOf({ dbEngine: type });
  return engine && (engine === 's3' ? s3Saved(posted) : azureSaved(engine, posted));
}

/** The key of a cloud storage goes into no variable. A name from when the entry was a database is dropped with it: an older version would still write it. */
export function withoutCloudNames(bindings: Record<string, string> | undefined, cloud: CloudSaved | undefined): Record<string, string> | undefined {
  const kept = Object.entries(bindings ?? {}).filter(([field]) => cloud === undefined || !['dbConnection', 'dbPassword'].includes(field));
  return kept.length > 0 ? Object.fromEntries(kept) : undefined;
}

/** What stands beside the secret of a cloud storage; nothing for another entry, so that a changed type leaves nothing behind. */
export const cloudBeside = (cloud: CloudSaved | undefined): { cloudScope?: string; cloudSite?: string } =>
  cloud?.ok === true ? { cloudScope: cloud.cloudScope, cloudSite: cloud.cloudSite } : { cloudScope: undefined, cloudSite: undefined };
