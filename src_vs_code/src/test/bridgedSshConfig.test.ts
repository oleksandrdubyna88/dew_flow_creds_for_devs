import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ConfigInput,
  HopBlock,
  bridgedConfigText,
  unsafeBridgedUser,
} from '../bridgedSshConfig';

/**
 * The text of the per-call ssh_config of a bridged `ssh:exec` (E1.6 spec §S6.3, scenarios F1-F10): the shape, the order, and every rule a value
 * must pass before it is written. Pure: no file is made here.
 */

const KEYS = '/s/keys/1';
const FIRST_CONTACT = '/s/bridges/known_hosts';
const PERSON = '/home/me/.ssh/known_hosts';
const SENTINEL = `${KEYS}/no-default-identity`;

const stored = (host: string, id: string, check: HopBlock['check']): HopBlock => ({ host, identityFile: `${KEYS}/${id}.key`, typedKeyPath: false, check });
const typed = (host: string, identityFile: string, check: HopBlock['check'] = { firstContact: true }): HopBlock => ({ host, identityFile, typedKeyPath: true, check });

function input(overrides: Partial<ConfigInput> = {}): ConfigInput {
  return {
    hops: [],
    destination: { host: 'prod.corp.com' },
    noDefaultIdentity: SENTINEL,
    firstContactFile: FIRST_CONTACT,
    personKnownHosts: PERSON,
    ...overrides,
  };
}

const text = (given: ConfigInput): string => {
  const made = bridgedConfigText(given);
  assert.ok(made.ok, `the file was refused: ${JSON.stringify(made)}`);
  return made.text;
};


const HOST_STAR = (sentinel: string, firstContact: string, person: string): string[] => [
  'Host *',
  '  BatchMode yes',
  '  PasswordAuthentication no',
  '  KbdInteractiveAuthentication no',
  '  IdentityAgent none',
  '  IdentitiesOnly yes',
  `  IdentityFile "${sentinel}"`,
  '  PubkeyAcceptedAlgorithms -sk-*',
  '  ForwardAgent no',
  '  ControlMaster no',
  '  ControlPath none',
  '  ClearAllForwardings yes',
  '  ForwardX11 no',
  '  Tunnel no',
  '  PermitLocalCommand no',
  '  ProxyCommand none',
  '  ConnectTimeout 10',
  '  StrictHostKeyChecking yes',
  `  UserKnownHostsFile "${firstContact}" "${person}"`,
  '  GlobalKnownHostsFile none',
];

const TWO_HOPS = input({
  hops: [
    stored('hop1.example.com', 'call-a', { pinnedFile: `${KEYS}/call-b.known_hosts` }),
    typed('Hop2.Example', '/home/me/.ssh/hop2'),
  ],
  destination: { host: 'prod.corp.com', pinnedFile: `${KEYS}/call-c.known_hosts` },
});

test('F1: two hops and a pinned destination are the file of §S6.3, byte for byte, in its order', () => {
  const expected = [
    'Host hop1.example.com',
    `  IdentityFile "${KEYS}/call-a.key"`,
    '  StrictHostKeyChecking yes',
    `  UserKnownHostsFile "${KEYS}/call-b.known_hosts"`,
    'Host Hop2.Example',
    '  IdentityFile "/home/me/.ssh/hop2"',
    '  StrictHostKeyChecking accept-new',
    `  UserKnownHostsFile "${FIRST_CONTACT}" "${PERSON}"`,
    'Host prod.corp.com',
    '  StrictHostKeyChecking yes',
    `  UserKnownHostsFile "${KEYS}/call-c.known_hosts"`,
    ...HOST_STAR(SENTINEL, FIRST_CONTACT, PERSON),
    '',
  ].join('\n');

  assert.equal(text(TWO_HOPS), expected);
  assert.ok(!text(TWO_HOPS).includes('\r'), 'LF line ends');
});




/** The measured value of the parent's D15: a line break and a ProxyCommand that wins over `Host *`'s. */
const MEASURED = '/k/id\nProxyCommand /tmp/evil %h';

const PATH_FIELDS: ReadonlyArray<readonly [field: string, build: (value: string) => ConfigInput]> = [
  ['hop:0:key', (value) => input({ hops: [typed('hop.example', value)] })],
  ['hop:0:key', (value) => input({ hops: [{ host: 'hop.example', identityFile: value, typedKeyPath: false, check: { firstContact: true } }] })],
  ['hop:0:pin', (value) => input({ hops: [stored('hop.example', 'call-a', { pinnedFile: value })] })],
  ['destination:pin', (value) => input({ destination: { host: 'prod.corp.com', pinnedFile: value } })],
  ['keys', (value) => input({ noDefaultIdentity: value })],
  ['first-contact', (value) => input({ firstContactFile: value })],
  ['known-hosts', (value) => input({ personKnownHosts: value })],
];

test('F5: the measured value, a quote, CR, ESC, DEL, "${", a last backslash, two backslashes in a row, a backslash before an apostrophe and the empty text are each refused in each path field, with the field and none of the value', () => {
  const bad = [MEASURED, 'a\nb', 'a"b', 'a\rb', 'a\u001bb', 'a\u007fb', '/k/${X}/id', '/k/dir\\', '', 'C:\\keys\\\\id', "C:\\'k\\id", '\\\\fs\\share\\id'];
  for (const [field, build] of PATH_FIELDS) {
    for (const value of bad) {
      const made = bridgedConfigText(build(value));
      assert.deepEqual(made, { ok: false, field }, `${field}: ${JSON.stringify(value)}`);
      assert.ok(!JSON.stringify(made).includes('evil'), 'the answer holds nothing of the value');
    }
  }
  assert.equal(bridgedConfigText(PATH_FIELDS[0][1]('/k/id')).ok, true, 'control: the same field with a plain path is written');
});

test('F9: a user that holds "$", a backslash or a space is refused; a plain one and one with a dash are not', () => {
  assert.deepEqual(['$BRIDGE_PROBE', 'CORP\\alice', 'alice', 'alice-name', 'a b'].map(unsafeBridgedUser), [true, true, false, false, true]);
});
