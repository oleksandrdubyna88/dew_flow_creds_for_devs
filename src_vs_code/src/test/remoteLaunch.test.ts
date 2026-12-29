import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HostShell } from '../hostShell';
import {
  COPY_NOTE,
  type LaunchEntry,
  type LaunchPlan,
  type NodeLookup,
  type PreparedForTyping,
  type SshLink,
  copiedLineOf,
  planLaunch,
  secretsStdin,
  sshLinkOf,
  trustLineFor,
  typedLine,
} from '../remoteLaunch';
import { sshOptionArgv } from '../sshOptions';
import { NONCE } from './remoteShellHarness';
import type { EntityMetadata, PortForward, TreeNode } from '../types';


const entry = (over: Partial<LaunchEntry> = {}): LaunchEntry => ({ id: 't1', name: 'deploy', command: 'echo hi', ...over });

function sshNode(id: string, over: Partial<EntityMetadata> = {}, parentId: string | null = null, name = id): TreeNode {
  return { id, name, type: 'entity', parentId, details: { id, name, kind: 'ssh', isSshEnabled: true, host: 'prod.corp.com', ...over } };
}

function folder(id: string, parentId: string | null = null, isTrash = false): TreeNode {
  return { id, name: id, type: 'folder', parentId, ...(isTrash ? { isTrash: true } : {}) } as TreeNode;
}

const lookupOf = (nodes: readonly TreeNode[]): NodeLookup => (id) => nodes.find((n) => n.id === id);


const refusedOf = (link: SshLink): string => {
  assert.equal(link.kind, 'refused', JSON.stringify(link));
  return (link as { reason: string }).reason;
};

test('R3 a_missing_or_folder_or_detail_less_node_is_refused_as_missing', () => {
  const sentence = `"deploy" runs over an SSH connection that is no longer in this vault. Edit it and choose an SSH connection, or set "Runs over SSH" to "Do not use".`;
  const noDetails: TreeNode = { id: 's1', name: 's1', type: 'entity', parentId: null };
  for (const nodes of [[], [folder('s1')], [noDetails]]) {
    assert.equal(refusedOf(sshLinkOf(entry({ sshEntityId: 's1' }), lookupOf(nodes))), sentence);
  }
});

test('R6 an_unsafe_host_or_user_is_refused', () => {
  const sentence = `"deploy" runs over the SSH connection "s1", whose address is not a valid host and user.`;
  const bad: Partial<EntityMetadata>[] = [
    { host: '-oProxyCommand=id' },
    { host: 'a.com;id' },
    { user: 'a@b' },
    { host: undefined },
  ];
  for (const over of bad) {
    assert.equal(refusedOf(sshLinkOf(entry({ sshEntityId: 's1' }), lookupOf([sshNode('s1', over)]))), sentence, JSON.stringify(over));
  }
});

// ---- planLaunch (§S2.3 P1-P7) -----------------------------------------------------------------------------------

const LINKED: SshLink = { kind: 'linked', ssh: { id: 's1', name: 'prod', isSshEnabled: true, host: 'prod.corp.com' }, sshName: 'prod' };

const planOf = (e: LaunchEntry, link: SshLink, stayOpen = false): LaunchPlan => planLaunch(e, link, { stayOpen });
const remotePlan = (e: LaunchEntry = entry(), stayOpen = false): Extract<LaunchPlan, { kind: 'remote' }> => {
  const plan = planOf(e, LINKED, stayOpen);
  assert.equal(plan.kind, 'remote', JSON.stringify(plan));
  return plan as Extract<LaunchPlan, { kind: 'remote' }>;
};

test('R14 a_line_break_is_refused', () => {
  const sentence = `"deploy" has a line break in its command, which cannot be sent over SSH as one command. Put the steps on one line, joined with ";" or "&&".`;
  for (const ch of ['\n', '\r', '\0']) {
    assert.deepEqual(planOf(entry({ command: `echo a${ch}echo b` }), LINKED), { kind: 'refused', reason: sentence }, JSON.stringify(ch));
    assert.deepEqual(planOf(entry({ commandArgs: [{ value: `x${ch}y` }] }), LINKED), { kind: 'refused', reason: sentence }, JSON.stringify(ch));
  }
});

const SSH: EntityMetadata = { id: 's', name: 'srv', host: 'host', user: 'deploy', port: 2222, isSshEnabled: true };

test('R18 the_trust_line_changes_with_host_user_port_and_jump_and_not_with_key_or_pin', () => {
  const base = trustLineFor(SSH, 'j@b', 'echo hi');
  const changed = [
    trustLineFor({ ...SSH, host: 'other' }, 'j@b', 'echo hi'),
    trustLineFor({ ...SSH, user: 'root' }, 'j@b', 'echo hi'),
    trustLineFor({ ...SSH, port: 2223 }, 'j@b', 'echo hi'),
    trustLineFor(SSH, 'j@c', 'echo hi'),
  ];
  assert.equal(new Set([base, ...changed]).size, 5);
  // The key is not an input of the text at all, even when it is hostile (B14).
  assert.equal(trustLineFor({ ...SSH, sshKeyPath: '/k "x" y' }, 'j@b', 'echo hi'), base);
  for (const text of [base, ...changed]) {
    assert.equal(/ -i | -o |\//.test(text), false, text);
  }
});

test('F1 the_trust_line_changes_with_agent_forwarding_and_every_enabled_forward_and_names_them_as_the_launch_does', () => {
  const base = trustLineFor(SSH, 'j@b', 'echo hi');
  const withAgent = trustLineFor({ ...SSH, agentForward: true }, 'j@b', 'echo hi');
  assert.notEqual(withAgent, base, 'ONLY agent forwarding changed: a new text');
  assert.equal(withAgent, "ssh -p 2222 -J j@b -A -- deploy@host 'echo hi'");
  const local: PortForward = { kind: 'local', bindPort: 8080, host: 'db', hostPort: 5432 };
  const remote: PortForward = { kind: 'remote', bindAddress: 'localhost', bindPort: 9000, host: 'app', hostPort: 80 };
  const withLocal = trustLineFor({ ...SSH, portForwards: [local] }, 'j@b', 'echo hi');
  assert.notEqual(withLocal, base, 'ONLY a forward changed: a new text');
  assert.equal(withLocal, "ssh -p 2222 -J j@b -L 8080:db:5432 -- deploy@host 'echo hi'");
  const withRemote = trustLineFor({ ...SSH, portForwards: [remote] }, 'j@b', 'echo hi');
  assert.equal(withRemote, "ssh -p 2222 -J j@b -R localhost:9000:app:80 -- deploy@host 'echo hi'");
  const moved = trustLineFor({ ...SSH, portForwards: [{ ...local, hostPort: 5433 }] }, 'j@b', 'echo hi');
  assert.equal(new Set([base, withAgent, withLocal, withRemote, moved]).size, 5, 'each change is its own text');
  // The text is what the launch composes: the same options, in the same order, from the same function.
  const both: EntityMetadata = { ...SSH, agentForward: true, portForwards: [local, remote] };
  assert.equal(trustLineFor(both, 'j@b', 'x'), `ssh -p 2222 ${sshOptionArgv(both, 'j@b').join(' ')} -- deploy@host 'x'`);
});

const POSIX: HostShell = { shellPath: '/bin/bash', family: 'posix' };

function prepared(over: Partial<PreparedForTyping> = {}): PreparedForTyping {
  return { entity: SSH, options: { program: 'ssh' }, platform: 'linux', prefix: undefined, acceptNew: false, ...over };
}

test('T11 typedLine_refuses_a_double_quote_for_every_PowerShell_whatever_its_version, and says so', () => {
  const quoted = remotePlan(entry({ command: 'echo "x"' }));
  for (const shellPath of ['pwsh.exe', 'C:\\Program Files\\PowerShell\\7\\pwsh.exe', 'powershell.exe']) {
    const refused = typedLine(quoted, prepared({ platform: 'win32' }), { shellPath, family: 'powershell' });
    assert.equal(refused.kind, 'refused', shellPath);
    assert.match(String((refused as { reason: string }).reason), /PowerShell.*double quote/s, shellPath);
  }
});

test('R21 typedLine_is_prefix_then_the_builder_with_t_and_the_remote_word', () => {
  const plan = remotePlan();
  const prefix = "env SSH_AUTH_SOCK='/s' ";
  assert.deepEqual(typedLine(plan, prepared({ prefix }), POSIX), {
    kind: 'typed',
    line: `env SSH_AUTH_SOCK='/s' ssh -t -p 2222 -- deploy@host 'exec \${SHELL:-sh} -l -c '"'"'echo hi'"'"''`,
  });
  assert.deepEqual(typedLine(plan, prepared({ acceptNew: true }), POSIX), {
    kind: 'typed',
    line: `ssh -o StrictHostKeyChecking=accept-new -t -p 2222 -- deploy@host 'exec \${SHELL:-sh} -l -c '"'"'echo hi'"'"''`,
  });
  assert.deepEqual(typedLine(plan, prepared({ platform: 'win32' }), { shellPath: 'pwsh.exe', family: 'powershell' }), {
    kind: 'typed',
    line: "ssh -t -p 2222 -- deploy@host 'exec ${SHELL:-sh} -l -c ''echo hi'''",
  });
});

test('R22 typedLine_reads_the_snapshot_not_the_plan', () => {
  const plan = { ...remotePlan(), ssh: { ...SSH, host: 'a' } };
  const line = typedLine(plan, prepared({ entity: { ...SSH, host: 'b' } }), POSIX);
  assert.deepEqual(line, { kind: 'typed', line: `ssh -t -p 2222 -- deploy@b 'exec \${SHELL:-sh} -l -c '"'"'echo hi'"'"''` });
});

test('R23 secretsStdin_is_exact', () => {
  assert.equal(
    secretsStdin({ CREDS_REF_1: 'a', CREDS_REF_2: "it's" }, 'echo x', NONCE),
    [
      `#creds-secrets-${NONCE}`,
      "CREDS_REF_1='a'; export CREDS_REF_1",
      `CREDS_REF_2='it'"'"'s'; export CREDS_REF_2`,
      '{',
      'echo x',
      '',
      '} </dev/null',
      'exit $?',
      `#creds-secrets-end-${NONCE}`,
      '',
    ].join('\n'),
  );
  assert.equal(
    secretsStdin({}, 'echo x', NONCE),
    [`#creds-secrets-${NONCE}`, '{', 'echo x', '', '} </dev/null', 'exit $?', `#creds-secrets-end-${NONCE}`, ''].join('\n'),
  );
  for (const bad of ['X; id', '1A', '', 'A-B', 'A B']) {
    assert.throws(
      () => secretsStdin({ [bad]: 'v' }, 'echo x', NONCE),
      (error: Error) => /not a valid variable name/.test(error.message) && (bad === '' || !error.message.includes(bad)),
      `${JSON.stringify(bad)}: refused with a fixed message that does not echo the name`,
    );
  }
});

// ---- the login form (PLAN_ssh_line_runs_in_login_shell.md §5, U1-U9) ------------------------------------------------


test('T26 the copy is the ssh line alone: no approval suffix, never the recorded system, whatever that holds (CodeRabbit thread AnWg3)', () => {
  for (const terminalOs of ['linux', 'macos', 'linux\nprintf injected', 'x --- creds y']) {
    const copied = copiedLineOf(entry({ sshEntityId: 's1', terminalOs } as never), lookupOf([sshNode('s1')]));
    assert.deepEqual(copied, { kind: 'linked', line: "ssh -- prod.corp.com 'echo hi'", note: COPY_NOTE }, JSON.stringify(terminalOs));
  }
  // The approval keeps the system, so a synced change of it still asks again.
  const plan = remotePlan(entry({ terminalOs: 'linux' } as never));
  assert.notEqual(trustLineFor(SSH, undefined, plan.line, 'linux'), trustLineFor(SSH, undefined, plan.line, 'macos'));
});
