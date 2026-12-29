import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { BRIDGED_ENV_BLANKED_WINDOWS, BRIDGED_ENV_WINDOWS, bridgedSshEnv } from '../bridgedSshEnv';

/** The environment ASKED FOR a bridged child (E1.6 spec §S6.3, §S6.14 Y1, N1-N6a): an allow-list, built new. What a child RECEIVES is a second fact, observed by (b) 4 and PW1. */

const forty = (): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(Array.from({ length: 36 }, (_, i) => [`NAME_${i}`, `value-${i}`])),
  PATH: '/usr/bin',
  HOME: '/home/me',
  SSH_AUTH_SOCK: '/tmp/agent.sock',
  TEMP: '/tmp',
});

test('N1: on linux, a source with forty names gives exactly PATH and HOME', () => {
  const env = bridgedSshEnv(forty(), 'linux');

  assert.deepEqual(Object.keys(env).sort(), ['HOME', 'PATH']);
  assert.deepEqual(env, { PATH: '/usr/bin', HOME: '/home/me' });
});

test('N2: on win32, the seven are found in any letter case and written under the list\'s spelling with the source\'s values, and the three blanked names are each "", whatever the source holds (Q14)', () => {
  const source: NodeJS.ProcessEnv = {
    Path: 'C:\\Windows', SystemRoot: 'C:\\Windows', UserProfile: 'C:\\Users\\me', HOMEDRIVE: 'C:', homepath: '\\Users\\me', Temp: 'C:\\t', ProgramData: 'C:\\ProgramData',
    UserName: 'me', USERDOMAIN: 'CORP', logonserver: '\\\\DC1',
    TMP: 'C:\\t2', ComSpec: 'C:\\Windows\\cmd.exe', SYSTEMDRIVE: 'C:', WINDIR: 'C:\\Windows', HOME: '/ignored', SSH_AUTH_SOCK: 'x',
  };

  const env = bridgedSshEnv(source, 'win32');

  assert.deepEqual(Object.keys(env).sort(), [...BRIDGED_ENV_WINDOWS, ...BRIDGED_ENV_BLANKED_WINDOWS].sort());
  assert.deepEqual(env, {
    PATH: 'C:\\Windows', SYSTEMROOT: 'C:\\Windows', USERPROFILE: 'C:\\Users\\me', HOMEDRIVE: 'C:', HOMEPATH: '\\Users\\me', TEMP: 'C:\\t', PROGRAMDATA: 'C:\\ProgramData',
    USERNAME: '', USERDOMAIN: '', LOGONSERVER: '',
  });
});
