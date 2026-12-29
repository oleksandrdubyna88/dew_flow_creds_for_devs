'use strict';
// Rig K of the E1.7 spec §S7.3: a throwaway Kerberos realm on the Linux runner, with one user's ticket in the DEFAULT cache, so that a bridged client under `PATH` and `HOME`
// alone finds it (rule R2: a ticket found only through `KRB5CCNAME` is no positive control, since a bridged child never gets that name, G5).
//
// What it writes, and where (rule R3). Everything lives in an owned folder but ONE file: `/etc/krb5.conf`, which a client reads with no variable at all. It is written with `sudo`
// and put back by the scope (the old file by its copy, or removed when there was none). The KDC and the principal database are the runner user's own, on a loopback port; no
// service of the image is started or stopped. The realm is BRIDGE.TEST (R5), made here, with a random master key; the keytabs are files of the owned folder.
//
// Nothing of a ticket is read or printed: the rig asks `klist -s` (an exit code) and compares a principal's NAME.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { execFileSync } = require('node:child_process');
const { launch, endChild } = require('../itestSshd.cjs');
const { systemRig, rigRun, findFile, throwawayWord, freePort, waitFor, bridgedEnv, productOf, oneLine } = require('./dbProbe.cjs');

const REALM = 'BRIDGE.TEST';
const USER = 'probe';
const TOOLS = ['/usr/sbin', '/usr/bin', '/usr/lib/mit-krb5', '/usr/lib/krb5/sbin'];

/** The configuration file a client finds by default (the rig's own copy is the same text, with the KDC's logging section after it). */
function clientConfig(port) {
  return [
    '[libdefaults]',
    `  default_realm = ${REALM}`,
    '  dns_lookup_kdc = false',
    '  dns_lookup_realm = false',
    '  rdns = false',
    '  dns_canonicalize_hostname = false',
    // MIT 1.18+ appends the DNS search domain to a short name such as `localhost` (qualify_shortname); the second CI run asked for
    // postgres/localhost.<the runner's domain> in that domain's realm. An empty value turns it off.
    '  qualify_shortname = ""',
    '  udp_preference_limit = 1',
    '  default_ccache_name = FILE:/tmp/krb5cc_%{uid}', // NOSONAR: the MIT default, written out so that the client and the rig name one cache
    '[realms]',
    `  ${REALM} = {`,
    `    kdc = 127.0.0.1:${port}`,
    '  }',
    // Which realm a host name belongs to is asked of this table and never of the DNS (`dns_lookup_realm = false`): a service on `localhost` or on the loopback address has no domain to
    // take a realm from, and a client that cannot name the realm of the service asks for a ticket the KDC does not know.
    // Oracle's LDAP SASL client plugin (the GSSAPI mechanism) asks the Kerberos profile which host is the LDAP server, and asks the KDC for the service `ldap/<that host>`; it also destroys the
    // ticket it used unless it is told not to. The rig names the host (`localhost`, which `[domain_realm]` below maps to the realm) and keeps the rig's ticket.
    '[appdefaults]',
    '  authentication_ldap_sasl_client = {',
    '    ldap_server_host = localhost',
    '    ldap_destroy_tgt = false',
    '  }',
    '[domain_realm]',
    `  localhost = ${REALM}`,
    `  .localhost = ${REALM}`,
    `  127.0.0.1 = ${REALM}`,
    '',
  ].join('\n');
}

/**
 * The KDC's own log, a file of the owned folder: what a leg that got no ticket for a service prints when the rig's check fails (the first run's legs said only `no token followed`). The
 * KDC reads `[logging]` from the profile of its context, so the section is in its own `kdc.conf` and in the rig's own copy of `krb5.conf`, never in the file clients find in `/etc`.
 */
const loggingLines = (dir) => [
  '[logging]',
  `  kdc = FILE:${path.join(dir, 'kdc.log')}`,
  `  admin_server = FILE:${path.join(dir, 'kadmin.log')}`,
  `  default = FILE:${path.join(dir, 'krb5.log')}`,
];

function kdcConfig(dir, port) {
  return [
    ...loggingLines(dir),
    '[kdcdefaults]',
    `  kdc_listen = 127.0.0.1:${port}`,
    `  kdc_tcp_listen = 127.0.0.1:${port}`,
    '[realms]',
    `  ${REALM} = {`,
    `    database_name = ${path.join(dir, 'principal')}`,
    `    key_stash_file = ${path.join(dir, 'stash')}`,
    `    acl_file = ${path.join(dir, 'kadm5.acl')}`,
    '    max_life = 1d 0h 0m 0s',
    '    supported_enctypes = aes256-cts-hmac-sha1-96:normal',
    '  }',
    '',
  ].join('\n');
}

/**
 * What the rig changed outside its owned folder, each with the step that puts it back, in the order they are put back (the last change first). A step that has succeeded is not run again; one that
 * failed is tried again by a later call. The shared scope only warns when a callback fails, so the harness calls `putBackSystemFiles` itself before it judges, and a failed step is a FAIL of the
 * rig's check (a runner left with the rig's profile or without the user's ticket is a rig defect, never a quiet one). The scope calls it again on every way out, as the last resort.
 */
const changes = [];

/** Runs the steps not yet done, newest first. Returns whether everything is back. */
function putBackSystemFiles() {
  for (const change of changes.toReversed()) {
    if (change.done) {
      continue;
    }
    try {
      change.putBack();
      change.done = true;
    } catch (error) {
      // not done: a later call tries it again; the old file is copied out of the rig's folder first, so it does not go with that folder
      console.log(`rig K: ${change.what} was not put back (${oneLine(String(error?.message ?? error), 300)})${keptWords(change)}`);
    }
  }
  return changes.every((change) => change.done);
}

/**
 * Where the old file of a change that could not be put back is kept: the copy in the rig's folder would go with that folder when the scope removes it, so a copy is made once, outside it, in the
 * account's own home (a name of its own, never over a file that is there), and the words say where.
 */
function keptWords(change) {
  if (change.kept === undefined) {
    return '';
  }
  if (change.rescued === undefined && fs.existsSync(change.kept)) {
    const rescued = path.join(os.homedir(), `.creds-rig-kept-${path.basename(change.kept)}-${process.pid}`);
    try {
      fs.copyFileSync(change.kept, rescued, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(rescued, 0o600);
      change.rescued = rescued;
    } catch (error) {
      return `; the old one is in ${change.kept}, and could not be copied out of the rig's folder (${oneLine(String(error?.message ?? error), 120)}): it goes with that folder`;
    }
  }
  return change.rescued === undefined ? '' : `; the old one is kept at ${change.rescued}, outside the rig's folder, until a person puts it back`;
}

/** Registers a change of the rig (`{ what, putBack, kept? }`); the first registration also hands the scope its last-resort call. */
function remember(scope, change) {
  if (changes.length === 0) {
    scope.after(() => putBackSystemFiles());
  }
  changes.push({ ...change, done: false });
}

/** Puts `text` in `/etc/krb5.conf` with `sudo`, keeping the old file to put back. */
function installSystemConfig(scope, dir, text) {
  const target = '/etc/krb5.conf';
  const kept = path.join(dir, 'krb5.conf.system');
  const had = fs.existsSync(target);
  if (had) {
    execFileSync('sudo', ['-n', 'cp', '-p', target, kept], { stdio: 'pipe' }); // NOSONAR: the CI runner's own sudo
  }
  remember(scope, {
    what: target,
    kept: had ? kept : undefined,
    putBack: () => (had
      ? execFileSync('sudo', ['-n', 'cp', '-p', kept, target], { stdio: 'pipe' }) // NOSONAR: the CI runner's own sudo
      : execFileSync('sudo', ['-n', 'rm', '-f', target], { stdio: 'pipe' })), // NOSONAR: the CI runner's own sudo
  });
  execFileSync('sudo', ['-n', 'tee', target], { input: text, stdio: ['pipe', 'ignore', 'pipe'] }); // NOSONAR: the CI runner's own sudo
  execFileSync('sudo', ['-n', 'chmod', '644', target], { stdio: 'pipe' }); // NOSONAR: the CI runner's own sudo
}

/**
 * The default ticket cache of this user (`default_ccache_name` of the profile, the MIT default): a ticket the runner's user already had there would be replaced by `kinit` and removed by
 * `kdestroy`, so a copy is kept in the owned folder and put back after the rig's ticket is destroyed. The cache stays the default one: a client finds the rig's ticket with no variable (R2).
 */
function keepUserCache(scope, dir, destroy) {
  const cache = `/tmp/krb5cc_${process.getuid()}`; // NOSONAR: the MIT default cache, the one the profile names
  const kept = path.join(dir, 'krb5cc.user');
  const had = fs.existsSync(cache);
  if (had) {
    fs.copyFileSync(cache, kept);
    fs.chmodSync(kept, 0o600);
  }
  remember(scope, {
    what: had ? `the user's own ticket cache ${cache}` : `the rig's ticket in ${cache}`,
    kept: had ? kept : undefined,
    putBack: () => {
      if (!destroy() && fs.existsSync(cache)) {
        throw new Error('kdestroy under the bridged environment failed and the cache is still there');
      }
      if (had) {
        fs.copyFileSync(kept, cache);
        fs.chmodSync(cache, 0o600);
      }
    },
  });
}

/** Whether something accepts a TCP connection on `port` of the loopback. */
const listening = (port) => new Promise((resolve) => {
  const probe = net.connect(port, '127.0.0.1');
  probe.once('connect', () => {
    probe.destroy();
    resolve(true);
  });
  probe.once('error', () => resolve(false));
});

/**
 * Builds the realm. `{ ok: true, ... }` with the handle below, or `{ ok: false, why }`: off CI or without the step's switch it is the printed skip of R3 (not measured), and a missing tool is named
 * in `why`.
 */
async function startRealm(scope, dir, home) {
  if (!systemRig()) {
    return { ok: false, why: 'the realm writes /etc/krb5.conf: it runs on a CI runner whose step sets BRIDGED_DB_SYSTEM_RIG=1 (rule R3)' };
  }
  const needed = { krb5kdc: 'krb5-kdc', 'kdb5_util': 'krb5-kdc', 'kadmin.local': 'krb5-admin-server', kinit: 'krb5-user', klist: 'krb5-user', kdestroy: 'krb5-user' };
  const tool = {};
  for (const name of Object.keys(needed)) {
    tool[name] = findFile(TOOLS, [name]);
  }
  const missing = Object.keys(needed).filter((name) => tool[name] === undefined);
  if (missing.length > 0) {
    const named = missing.map((name) => name + ' (the ' + needed[name] + ' package)').join(', ');
    return { ok: false, why: `a Kerberos tool is missing: ${named} is not in ${TOOLS.join(', ')}` };
  }
  fs.mkdirSync(dir, { recursive: true }); // the caller names the folder; nothing before this made it (the first CI run: ENOENT on its `krb5.conf`)
  const port = await freePort();
  const rigEnv = { PATH: process.env.PATH, KRB5_CONFIG: path.join(dir, 'krb5.conf'), KRB5_KDC_PROFILE: path.join(dir, 'kdc.conf') };
  fs.writeFileSync(rigEnv.KRB5_CONFIG, `${clientConfig(port)}${loggingLines(dir).join('\n')}\n`);
  fs.writeFileSync(rigEnv.KRB5_KDC_PROFILE, kdcConfig(dir, port));
  fs.writeFileSync(path.join(dir, 'kadm5.acl'), '');
  rigRun(tool['kdb5_util'], ['-r', REALM, 'create', '-s', '-P', throwawayWord()], { env: rigEnv });
  const keytab = (name) => path.join(dir, `${name.replaceAll(/[/@:]/g, '_')}.keytab`);
  const addPrincipal = (name) => {
    rigRun(tool['kadmin.local'], ['-r', REALM, '-q', `addprinc -randkey ${name}@${REALM}`], { env: rigEnv });
    rigRun(tool['kadmin.local'], ['-r', REALM, '-q', `ktadd -k ${keytab(name)} ${name}@${REALM}`], { env: rigEnv });
    return keytab(name);
  };
  const userKeytab = addPrincipal(USER);
  const kdc = launch(scope, tool.krb5kdc, ['-n', '-r', REALM], { env: rigEnv });
  const up = await waitFor(() => listening(port), 10_000);
  if (!up) {
    await endChild(kdc);
    return { ok: false, why: 'the KDC did not start' };
  }
  installSystemConfig(scope, dir, clientConfig(port));
  const product = productOf();
  const env = bridgedEnv(product, home);
  const client = (program, args) => {
    try {
      execFileSync(tool[program], args, { env, stdio: 'pipe', timeout: 30_000 }); // NOSONAR: the rig's own path; the bridged environment
      return true;
    } catch {
      return false;
    }
  };
  const handle = {
    ok: true, realm: REALM, user: USER, identity: `${USER}@${REALM}`, addPrincipal, kdcPort: port, rigEnv, tool,
    /** A ticket in the default cache, found under the bridged environment alone. */
    ticketInReach: () => client('klist', ['-s']),
    /** The ticket taken away (the leg's `no ticket` half). */
    // Named with -c: a later try of the put-back may run after /etc/krb5.conf is back, and that profile may name another cache of the person's. The rig's ticket is only ever in this one.
    destroy: () => client('kdestroy', ['-c', `FILE:/tmp/krb5cc_${process.getuid()}`]), // NOSONAR: the MIT default cache, the one the rig's profile names
    /** The ticket made again from the keytab, by the bridged environment, into the default cache. */
    renew: () => client('kinit', ['-k', '-t', userKeytab, `${USER}@${REALM}`]),
  };
  keepUserCache(scope, dir, handle.destroy);
  // Not a rig fault: a client that finds no ticket by default leaves every leg that needs one without its positive control (spec §S7.17), and those legs say so.
  const found = handle.renew() && handle.ticketInReach();
  console.log(`rig K: kinit under PATH and HOME alone ${found ? 'put a ticket in the default cache, and klist under the same finds it' : 'did NOT leave a ticket that klist finds under the same environment'}`);
  if (!found) {
    return { ok: false, why: 'no ticket is found by default under PATH and HOME alone' };
  }
  return handle;
}

module.exports = { startRealm, putBackSystemFiles, REALM, USER };
