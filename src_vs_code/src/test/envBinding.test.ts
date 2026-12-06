import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BINDABLE_FIELDS,
  defaultEnvName,
  isBindableEnvName,
  isValidEnvName,
  staleEnvNames,
} from '../envBinding';

/**
 * Secret fields exported as terminal environment variables. The names travel with the
 * entity's metadata (they are not secrets); the VALUES are written only on this machine,
 * from this machine's own SecretStorage.
 */

test('the default name is derived from the entity name and the field', () => {
  // The requested shape verbatim: entity "git key", private key ->
  assert.equal(defaultEnvName('git key', 'privateKey'), 'ENV_GITKEY_PRIVATEKEY');
  assert.equal(defaultEnvName('git key', 'password'), 'ENV_GITKEY_PASSWORD');
  assert.equal(defaultEnvName('prod db', 'dbConnection'), 'ENV_PRODDB_DBCONNECTION');
  assert.equal(defaultEnvName('prod db', 'dbPassword'), 'ENV_PRODDB_DBPASSWORD');
  assert.equal(defaultEnvName('git key', 'publicKey'), 'ENV_GITKEY_PUBLICKEY');
});

test('an entity name is sanitized into something a shell accepts', () => {
  assert.equal(defaultEnvName('Cient secret 1', 'password'), 'ENV_CIENTSECRET1_PASSWORD');
  assert.equal(defaultEnvName('key — prod (frankfurt)', 'password'), 'ENV_KEYPRODFRANKFURT_PASSWORD');
  // A name that sanitizes to nothing still yields something usable.
  assert.equal(defaultEnvName('———', 'password'), 'ENV_ENTITY_PASSWORD');
});

test('validity is the shell rule: letter or underscore first, then word characters', () => {
  assert.equal(isValidEnvName('ENV_GITKEY_PRIVATEKEY'), true);
  assert.equal(isValidEnvName('_MY_KEY'), true);
  assert.equal(isValidEnvName('my_key2'), true);

  assert.equal(isValidEnvName('2KEY'), false);
  assert.equal(isValidEnvName('MY KEY'), false);
  assert.equal(isValidEnvName('MY-KEY'), false);
  assert.equal(isValidEnvName(''), false);
});

test('renaming or disabling a binding names the variable to delete', () => {
  // The collection outlives the binding: a variable the user renamed or switched off
  // stays set in every future terminal unless the save that changed it also deletes it.
  const before = { password: 'ENV_A_PASSWORD', privateKey: 'ENV_A_PRIVATEKEY' };

  assert.deepEqual(staleEnvNames(before, { password: 'ENV_A_PASSWORD' }), ['ENV_A_PRIVATEKEY']);
  assert.deepEqual(staleEnvNames(before, { password: 'RENAMED', privateKey: 'ENV_A_PRIVATEKEY' }), ['ENV_A_PASSWORD']);
  assert.deepEqual(staleEnvNames(before, before), []);
  assert.deepEqual(staleEnvNames(undefined, { password: 'X' }), []);
});

test('a rename to a name another field still uses deletes nothing', () => {
  // Deleting it would tear down the variable the OTHER field just wrote.
  const before = { password: 'SHARED' };
  const after = { password: 'ENV_NEW', privateKey: 'SHARED' };

  assert.deepEqual(staleEnvNames(before, after), []);
});

test('the bindable field list covers what the viewer masks', () => {
  assert.deepEqual(
    [...BINDABLE_FIELDS],
    ['password', 'privateKey', 'publicKey', 'dbConnection', 'dbPassword'],
  );
});

// ---- security review 2026-12-06: the allow rule of a binding's name ----------------------------------------------------------

test('T12 a binding may take the default name or a name that ends the way the names of secrets end', () => {
  for (const [name, field] of [
    ['ENV_GITKEY_PRIVATEKEY', 'privateKey'],
    ['OPENAI_API_KEY', 'password'],
    ['GITHUB_TOKEN', 'password'],
    ['PGPASSWORD', 'dbPassword'],
    ['PROD_PW', 'password'],
    ['MYSQL_PWD', 'dbPassword'],
    ['DB_USER', 'password'],
    ['DATABASE_URL', 'dbConnection'],
    ['mongodb_uri', 'dbConnection'],
    ['SERVER_PUBLIC_KEY', 'publicKey'],
  ] as const) {
    assert.equal(isBindableEnvName(name, field), true, `${name} (${field})`);
  }
});

test('T12 a name that is not plainly a secret is refused by default: an unknown hook-like name cannot change what a program does', () => {
  for (const name of ['FOO_OPTIONS', 'DENO_V8_FLAGS', 'SOME_NEW_INTERPRETER_VAR', 'MYTOOL_STARTUP', 'ANYTHING', 'NODE_OPTIONS', 'PROMPT_COMMAND', 'BASH_ENV', 'LD_PRELOAD', 'PATH', 'PIP_INDEX_URL', 'NODE_KEY', 'DOCKER_HOST', 'JAVA_TOOL_OPTIONS', 'MY_PRELOAD_KEY', 'RUN_COMMAND_TOKEN', 'GIT_ASKPASS', 'HTTPS_PROXY', 'GOPROXY', '2KEY', 'A-KEY']) {
    assert.equal(isBindableEnvName(name, 'password'), false, name);
    assert.equal(isBindableEnvName(name, 'dbConnection'), false, `${name} (dbConnection)`);
  }
});

test('T12 a connection-string name is allowed for the connection field only', () => {
  assert.equal(isBindableEnvName('DATABASE_URL', 'dbConnection'), true);
  assert.equal(isBindableEnvName('DATABASE_URL', 'password'), false);
  assert.equal(isBindableEnvName('DATABASE_URL'), false, 'no field: the narrow reading');
});
