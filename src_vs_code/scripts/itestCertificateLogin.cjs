// The certificate leg of section 7 of `ssh-agent-itest.cjs` (#279, `PLAN_ssh_certificate_logins.md` §5 step 5), in a file of
// its own so that script stays under the 800-line limit.
//
// A real `ssh` logs in to a real `sshd -d` with an OpenSSH user CERTIFICATE whose key is in the real manager: *Allow longer…*
// -> 1 hour, and the next certificate login raises no dialog. Measured on OpenSSH 10.2 (2026-12-06): the client asks the agent to
// sign with the PLAIN key and names the certificate in the userauth data, which the classifier now reads as this key's login.
//
// The CA and the leg's key are throwaway, made at run time in the section's owned folder: no private key is committed. The leg's
// `authorized_keys` holds NO line — a refused certificate cannot fall back to the plain key and pass for the wrong reason — and
// sshd trusts the CA (`TrustedUserCAKeys`); each login's `sshd -d` output must say it accepted a certificate. POSIX only, like
// the rest of section 7, which calls it after its own skip check.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');

/**
 * @param {object} base the section's `{ dir, sshdDir, hostKey, scope }`, and `check`, `run` and `sshKeygen` of the main script.
 * @param {object} legs `windowLeg`, `firstLoginPicksOneHour` and `secondLoginRidesTheWindow` of the main script.
 */
async function certificateLeg(base, legs) {
  const ca = `${base.sshdDir}/user_ca`;
  const made = await base.run(base.sshKeygen, ['-q', '-t', 'ed25519', '-N', '', '-C', 'itest throwaway user CA', '-f', ca]);
  base.check('a throwaway user CA was generated for the certificate leg', made.code === 0, made.stderr.trim());
  if (made.code !== 0) {
    return;
  }
  const pem = crypto.generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey.toString();
  const rig = { ...base, label: 'Ed25519 certificate', pem, folder: 'w4', authorizedLine: '', extraConfig: [`TrustedUserCAKeys ${ca}.pub`] };
  await legs.windowLeg(rig, (leg) => certificateScenario(leg, ca, legs));
}

/**
 * The leg's public key signed by the CA for the login user, then login 1 (one hour) and login 2 (no dialog), each with the
 * certificate. The rig `windowLeg` gave is not changed: the logins run on a NEW rig with the certificate's `ssh` option, and
 * each `sshd -d` output is collected here, in this scenario's own list.
 */
async function certificateScenario(leg, ca, legs) {
  const signed = await leg.run(leg.sshKeygen, ['-q', '-s', ca, '-I', 'itest certificate', '-n', os.userInfo().username, '-V', '-5m:+1h', leg.publicPath]);
  const certificate = leg.publicPath.replace(/\.pub$/, '-cert.pub');
  leg.check('the certificate leg key was signed by the throwaway CA', signed.code === 0 && fs.existsSync(certificate), signed.stderr.trim());
  if (signed.code !== 0) {
    return;
  }
  const sshdLogs = [];
  const rig = { ...leg, loginOptions: ['-o', `CertificateFile=${certificate}`], onSshdLog: (log) => sshdLogs.push(log) };
  await legs.firstLoginPicksOneHour(rig);
  const said = global.__AGENT_DIALOGS__[0]?.message ?? '';
  leg.check('Ed25519 certificate: the prompt names a certificate login', / with an OpenSSH certificate\?/.test(said), JSON.stringify(said));
  await legs.secondLoginRidesTheWindow(rig);
  const certified = sshdLogs.filter((log) => /Accepted publickey for \S+ from .* ED25519-CERT /.test(log)).length;
  leg.check(
    'Ed25519 certificate: sshd accepted both logins by the CERTIFICATE (no plain key is authorised)',
    sshdLogs.length === 2 && certified === 2,
    `${certified} of ${sshdLogs.length} sshd runs say ED25519-CERT`,
  );
}

module.exports = { certificateLeg };
