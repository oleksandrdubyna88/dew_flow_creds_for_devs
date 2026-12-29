'use strict';
// The install's stand-in of the rows (first built for probe P1 of E3.S3, `research/PLAN_person_roads_pin_host_key_E3_S3_spec.md`; the probe itself was
// removed with the test triage): M6 uses it. The product's *Install creds on host* runs `installCommand()` on the host, which downloads the published
// installer and runs it. A row must run that install to its end on the real `sshd` without fetching the installer and without writing outside the owned folder.
//
// The stand-in, in `<dir>/standin/`: `bin/curl` records its start and fetches nothing; `bin/sh` records its start and `exec`s the real `/bin/sh`
// with `installer.sh` by its absolute path; `installer.sh` writes the run's nonce, writes what `command -v` answers, and prints the line the product
// looks for. The login's `PATH` is the `extra` line `SetEnv PATH=<dir>/standin/bin:...` of the serving launcher.
const fs = require('node:fs');
const path = require('node:path');

/** `text` in single quotes for `sh` (a `'` inside ends the quote, is escaped, and opens it again). */
const quoted = (text) => `'${text.replaceAll("'", String.raw`'\''`)}'`;

/** The lines of a stand-in that records its start as the shim does (pid, start time, count, each word NUL-ended), into `records`. */
const recordLines = (records) => [
  'set -C',
  `{ printf '%s\\0' "$$" "$(cut -d' ' -f22 /proc/$$/stat)" "$#"; printf '%s\\0' "$@"; } > ${quoted(records)}/"$$".argv || exit 97`,
];

/**
 * The stand-in of the install, written into `<rig.dir>/standin`. `nonce` is this run's. Answers `{ extra, bin, records, marker, env, files }`: the
 * `extra` lines of the serving launcher, the folder to put first, the two folders the stand-ins record into (`records.curl`, `records.sh`), the file
 * the installer writes the nonce into, the file it writes its environment into, and the three files by role.
 */
function installStandIn(rig, nonce) {
  const root = path.join(rig.dir, 'standin');
  const bin = path.join(root, 'bin');
  const records = { curl: path.join(root, 'records', 'curl'), sh: path.join(root, 'records', 'sh') };
  [bin, records.curl, records.sh].forEach((folder) => fs.mkdirSync(folder, { recursive: true }));
  const marker = path.join(root, 'marker');
  const env = path.join(root, 'env');
  const files = { curl: path.join(bin, 'curl'), sh: path.join(bin, 'sh'), installer: path.join(root, 'installer.sh') };
  const write = (file, lines) => fs.writeFileSync(file, `${lines.join('\n')}\n`, { mode: 0o700 });
  write(files.curl, ['#!/bin/sh', '# The curl of probe P1: records its start, fetches nothing, writes no file.', ...recordLines(records.curl), 'exit 0']);
  write(files.sh, ['#!/bin/sh', '# The sh of probe P1: records its start, then runs the stand-in installer with the real sh.', ...recordLines(records.sh), `exec /bin/sh ${quoted(files.installer)}`]);
  write(files.installer, [
    '#!/bin/sh',
    '# The installer of probe P1: it writes the nonce of the run and what it sees, and prints the line the product looks for.',
    `printf '%s\\n' ${quoted(nonce)} > ${quoted(marker)}`,
    `{ printf 'PATH=%s\\n' "$PATH"; printf 'curl=%s\\n' "$(command -v curl)"; printf 'sh=%s\\n' "$(command -v sh)"; } > ${quoted(env)}`,
    `printf 'creds-install: installed %s\\n' ${quoted(path.join(bin, 'creds'))}`,
  ]);
  return { extra: [`SetEnv PATH=${bin}:/usr/local/bin:/usr/bin:/bin`], bin, records, marker, env, files };
}

module.exports = { installStandIn };
