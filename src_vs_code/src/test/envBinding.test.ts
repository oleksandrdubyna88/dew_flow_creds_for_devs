import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isBindableEnvName,
} from '../envBinding';

test('T12 a name that is not plainly a secret is refused by default: an unknown hook-like name cannot change what a program does', () => {
  for (const name of ['FOO_OPTIONS', 'DENO_V8_FLAGS', 'SOME_NEW_INTERPRETER_VAR', 'MYTOOL_STARTUP', 'ANYTHING', 'NODE_OPTIONS', 'PROMPT_COMMAND', 'BASH_ENV', 'LD_PRELOAD', 'PATH', 'PIP_INDEX_URL', 'NODE_KEY', 'DOCKER_HOST', 'JAVA_TOOL_OPTIONS', 'MY_PRELOAD_KEY', 'RUN_COMMAND_TOKEN', 'GIT_ASKPASS', 'HTTPS_PROXY', 'GOPROXY', '2KEY', 'A-KEY']) {
    assert.equal(isBindableEnvName(name, 'password'), false, name);
    assert.equal(isBindableEnvName(name, 'dbConnection'), false, `${name} (dbConnection)`);
  }
});
