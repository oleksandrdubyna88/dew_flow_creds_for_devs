'use strict';
// The legs of the `container` platform (change 11.1, the 72-hour slice, S3 part 2; consult ae318292): the ODBC `sqlcmd` of the shipped image, every run through the product's own container road
// (`spawnInContainer` of `out/containerDbQuery.js`: the env file, `run --rm --pull never --cap-drop ALL --user 65534:65534`). The expectations are `containerSqlcmdRules` of `dbAssertRules.cjs`.
//
//   CI-0 / CI-1   the runner holds an identity (a ticket of the throwaway realm in its default cache, and its own environment): the same script that finds it on the runner (the control) finds
//                 none of it in the query's container (uid, capabilities, environment names, ticket caches, mounts of a home)
//
// Nothing here prints a value of an environment: names, counts and the server's own words only.
const { spawnSync } = require('node:child_process');
const { record, unmeasured, stop } = require('./dbProbe.cjs');
const { launchFor } = require('./psLegs.cjs');

/**
 * What the isolation script prints: names and counts, never a value. `tickets` counts the Kerberos caches in the usual places and the one `KRB5CCNAME` names; `mounts` are the mount points under
 * a home or a shared folder of a host.
 */
const ISOLATION_SCRIPT = [
  'echo "uid $(id -u) gid $(id -g)"',
  'echo "caps $(sed -n \'s/^CapEff:[[:space:]]*//p\' /proc/self/status)"',
  'echo "names $(env | sed -n \'s/^\\([A-Za-z_][A-Za-z0-9_]*\\)=.*/\\1/p\' | sort -u | tr \'\\n\' \' \')"',
  'echo "tickets $( { ls -1 /tmp /var/tmp /run/user/* 2>/dev/null; [ -n "${KRB5CCNAME:-}" ] && echo "$KRB5CCNAME"; } | grep -c krb5cc)"',
  'echo "mounts $(awk \'{print $2}\' /proc/self/mounts | grep -E \'^/(home|root|mnt|media|srv|run/user|workspace|github)\' | tr \'\\n\' \' \')"',
].join('; ');

/** The names any process of the image has of its own (the tool and the shell set them): not the runner's. */
const OWN_NAMES = new Set(['PATH', 'HOME', 'HOSTNAME', 'PWD', 'OLDPWD', 'SHLVL', '_']);

/** The isolation script's answer as facts. */
function factsOf(stdout) {
  const field = (name) => new RegExp(`^${name} ?(.*)$`, 'm').exec(stdout)?.[1]?.trim() ?? '';
  return {
    uid: field('uid'),
    caps: field('caps'),
    names: field('names').split(/\s+/).filter((name) => name !== ''),
    tickets: Number(field('tickets') || 'NaN'),
    mounts: field('mounts').split(/\s+/).filter((mount) => mount !== ''),
  };
}

/** The names of the runner's own environment the container must not see: every name it has but the ones a process of the image has of its own. */
const runnerNames = () => Object.keys(process.env).filter((name) => !OWN_NAMES.has(name));

/** CI-0 and CI-1: the script on the runner (the control) and in the query's container, with the launch's own env file. Answers whether the control was shown. */
async function legIsolation(ctx, client) {
  const name = client.name;
  const onRunner = spawnSync('/bin/sh', ['-c', ISOLATION_SCRIPT], { encoding: 'utf8', timeout: 30_000 }); // NOSONAR: the rig's own shell, on the runner, with the runner's environment
  const runner = factsOf(onRunner.stdout ?? '');
  const ticketHeld = ctx.realm?.ok === true && ctx.realm.renew() && ctx.realm.ticketInReach();
  const shown = ticketHeld && runner.tickets > 0 && runnerNames().length > 0;
  const controlText = `the script on this runner: uid ${runner.uid}; ${runner.tickets} ticket cache(s) found; ${runner.names.length} environment name(s); a ticket of the throwaway realm ${ticketHeld ? 'IS' : 'is NOT'} in the default cache`;
  if (shown) {
    record(`CI-0-control-${name}`, 'shown', `positive control: ${controlText}`);
  } else {
    unmeasured(`CI-0-control-${name}`, `the runner holds no identity the script finds, so isolation cannot be shown: ${controlText}${ctx.realm?.ok === true ? '' : ` (${ctx.realm?.why ?? 'no realm'})`}`);
  }
  const launched = launchFor(ctx, {});
  const run = await ctx.run(ctx.scope, '/bin/sh', ['-c', ISOLATION_SCRIPT], launched.env, { ms: 60_000 });
  const inside = factsOf(run.stdout);
  const seen = runnerNames().filter((one) => inside.names.includes(one));
  const isolated = run.code === 0 && inside.uid === '65534 gid 65534' && /^0+$/.test(inside.caps) && inside.tickets === 0 && inside.mounts.length === 0 && seen.length === 0;
  const text = `the same script in the query's container (exit ${run.code}): uid ${inside.uid}; capabilities ${inside.caps}; names ${JSON.stringify(inside.names)}; ${Number.isNaN(inside.tickets) ? 'no' : inside.tickets} ticket cache(s); home mounts ${JSON.stringify(inside.mounts)}; names of the runner seen there ${JSON.stringify(seen)}`;
  if (!shown) {
    unmeasured(`CI-1-${name}`, `no positive control; without one: ${text}`);
  } else if (isolated) {
    record(`CI-1-${name}`, 'shown', `ISOLATED: ${text}`);
  } else {
    record(`CI-1-${name}`, 'shown', `NOT ISOLATED: ${text}`);
    stop(`CI-1-${name}`, "the query's container saw an identity, a capability, a name or a mount of the runner (consult ae318292: the container is the boundary)");
  }
  return shown;
}

/** The run a leg asks for, through the product's `spawnInContainer`: the same answer `runClient` gives. */
function containerRun(spawnInContainer, deps, useCtx) {
  return async (scope, exe, args, env) => {
    const result = await spawnInContainer(deps, useCtx, { exe, args, env });
    if (result.status !== 200) {
      return { ended: true, code: null, stdout: '', stderr: `the container road refused the run: ${JSON.stringify(result.body).slice(0, 200)}` };
    }
    return { ended: result.body.timedOut !== true, code: result.body.exitCode, stdout: result.body.stdout, stderr: result.body.stderr };
  };
}

module.exports = { legIsolation, containerRun };
