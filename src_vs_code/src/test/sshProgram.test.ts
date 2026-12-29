import assert from 'node:assert/strict';
import * as path from 'node:path';
import { test } from 'node:test';
import {
  AGENT_SOCKET_ENV,
  E3_INHERITED_DROP,
  NOTHING_DROPPED,
  envWithout,
  spawnableSshProgram,
} from '../sshProgram';


// ---- the spawn of Run with Secrets over SSH (E3.S1, P1-P7) -------------------------------------------------------------------
//
// Any host: the platform, the PATH value and `exists` are injected, so a Linux runner decides for Windows.

/** In each string one backslash per `\\`: a relative folder, a drive-relative one, an absolute one and the built-in client's. */
const WIN_PATH = '.;tools;\\rooted;C:\\Git\\usr\\bin;C:\\Windows\\System32\\OpenSSH';


/** An `exists` that says yes to every candidate and records what it was asked. */
function recordingExists(answer: (candidate: string) => boolean): { exists: (candidate: string) => boolean; asked: string[] } {
  const asked: string[] = [];
  return {
    exists: (candidate) => {
      asked.push(candidate);
      return answer(candidate);
    },
    asked,
  };
}

test('on_windows_a_bare_ssh_becomes_the_first_absolute_path_folder_that_holds_it', () => {
  const seen = recordingExists((candidate) => candidate.endsWith('ssh.exe'));
  assert.equal(spawnableSshProgram('ssh', 'win32', WIN_PATH, seen.exists), path.win32.join('C:\\Git\\usr\\bin', 'ssh.exe'));
  assert.deepEqual(seen.asked, [path.win32.join('C:\\Git\\usr\\bin', 'ssh.exe')], '`.`, `tools` and the drive-relative `\\rooted` are skipped, never asked');
});

test('the_hosts_agent_socket_does_not_reach_the_ssh_of_e3s_two_roads', () => {
  const base = { SSH_AUTH_SOCK: '/h', CREDS_REF_9: 'x', PATH: '/p' };
  assert.deepEqual(envWithout(base, E3_INHERITED_DROP, 'linux'), { PATH: '/p' });
  assert.deepEqual(base, { SSH_AUTH_SOCK: '/h', CREDS_REF_9: 'x', PATH: '/p' }, 'a copy: the argument still holds all three');

  const windows = { Ssh_Auth_Sock: '/h', creds_ref_9: 'x', Path: 'p' };
  assert.deepEqual(envWithout(windows, E3_INHERITED_DROP, 'win32'), { Path: 'p' }, 'a Windows environment does not tell the spellings apart');
  assert.deepEqual(envWithout(windows, E3_INHERITED_DROP, 'linux'), windows, 'elsewhere they are other variables');

  assert.deepEqual(envWithout(base, NOTHING_DROPPED, 'linux'), base, 'nothing dropped: every variable stays');
  assert.deepEqual(E3_INHERITED_DROP, { names: [AGENT_SOCKET_ENV], prefixes: ['CREDS_REF_'] });
  assert.equal(AGENT_SOCKET_ENV, 'SSH_AUTH_SOCK');
});
