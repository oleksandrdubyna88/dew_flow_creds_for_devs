#!/usr/bin/env bash
# Drives deploy/restore-archive.sh end to end, and the stop and rollback of deploy/restore.sh, with `docker` replaced by a shim.
#
#   ./deploy/restore-archive-itest.sh
#
# WHAT THIS IS AND IS NOT. It is not the live-stack rehearsal: no image is pulled, no server runs,
# and nothing here proves that a real archive from a real deployment restores onto a real host. That
# rehearsal is a person's, it is still open, and this harness
# does not replace it.
#
# What it IS: the script's own decisions, exercised as a program rather than read. The ORDER it does
# things in is the whole design — verify before stopping, refuse before moving, roll back on any
# failure past the point of no return — and the order is exactly what reading cannot check. The
# review round found the marker check sitting AFTER `docker compose down`, so a retry took the
# running stack offline before refusing; that is a two-line defect no amount of shellcheck sees, and
# scenario 4 below is now the thing that would have caught it.
#
# The shim records every docker invocation, so an assertion can say "the stack was never stopped"
# rather than "the script printed something reassuring".
set -uo pipefail

# A local run goes below interactive work: the script
# re-runs itself once under `nice -n 19`, and everything it starts inherits that. CI is exempt, read the
# way the shared tool's isCi() reads it: CI unset, empty, "false" or "0" means a local run.
# Git Bash (MSYS/Cygwin) maps nice 19 to the Windows Idle class, which the rule forbids; nice 10 maps to
# BelowNormal there (measured 2026-10-11, os.getPriority read 19 and 10).
ci_flag="$(printf '%s' "${CI:-}" | tr '[:upper:]' '[:lower:]')"
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) nice_level=10 ;; *) nice_level=19 ;; esac
if [[ ( -z "$ci_flag" || "$ci_flag" == false || "$ci_flag" == 0 ) && -z "${LOW_PRIORITY_NICED:-}" ]] \
  && command -v nice >/dev/null 2>&1; then
  LOW_PRIORITY_NICED=1 exec nice -n "$nice_level" bash "$0" "$@"
fi

HERE="$(cd "$(dirname "$0")" && pwd)"
SCRIPT="${HERE}/restore-archive.sh"
# The name the server gives the settings in an archive, read from the server itself: this file and the script once
# agreed on a name that no server ever wrote.
SNAPSHOT_NAME="$(sed -nE 's/.*const string EntryName = "([^"]+)".*/\1/p' "${HERE}/../src_minimalapi_server/src/BackupConfigSnapshot.cs")"
[[ -n "$SNAPSHOT_NAME" ]] || { echo "the name of the settings file was not found in BackupConfigSnapshot.cs"; exit 1; }
FAILS=0

# Every world is an owned folder (.github/scripts/lib/owned.sh): claimed first, removed by the helper's one exit trap,
# on every way the harness ends. This file sets no trap of its own. The helper is read AFTER the `nice` re-exec above,
# which keeps the pid, so the claim names the process that runs the worlds.
# shellcheck source-path=SCRIPTDIR
# shellcheck source=../.github/scripts/lib/owned.sh
source "${HERE}/../.github/scripts/lib/owned.sh" || exit 1

pass() { printf 'ok    %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; [[ -n "${2:-}" ]] && printf '      %s\n' "$2"; FAILS=$((FAILS + 1)); }
check() { if [[ "$2" == "yes" ]]; then pass "$1"; else fail "$1" "${3:-}"; fi }
yesno() { if "$@" >/dev/null 2>&1; then echo yes; else echo no; fi }

# ---- a world: a deploy/ directory, a fake archive, and a docker on PATH that we control ---------
# `TMPDIR` is never exported here: the next owned_dir would nest inside this world. The child that makes temp paths
# (restore-archive.sh does) gets this world as its TMPDIR, on its command line, so its scratch goes with the world.
world() {
  owned_dir WORLD world || exit 1
  mkdir -p "${WORLD}/deploy" "${WORLD}/bin"
  # -p keeps the mode: the script must be executable as it is in the repository.
  cp -p "$SCRIPT" "${HERE}/restore.sh" "${HERE}/docker-compose.yml" "${WORLD}/deploy/"
  printf 'DATA_DIR=./data\nVAULT_IMAGE=vault:test\nALLOWED_DOMAINS=example.com\nLOGIN_KEY_KEK=OTHERVALUE\nMAX_INBOX_ITEMS=\n' > "${WORLD}/deploy/.env"
  # The scratch folders of the scripts: a folder of their own, so that a check can say that nothing stayed.
  mkdir -p "${WORLD}/tmp"
  printf '%s' "$SNAPSHOT_NAME" > "${WORLD}/snapshot-name"
  mkdir -p "${WORLD}/deploy/data/vaults"
  printf 'the vault that is here now' > "${WORLD}/deploy/data/vaults/alice.bin"
  printf 'CVBK-not-really' > "${WORLD}/archive.cvbk"
  DOCKER_LOG="${WORLD}/docker.log"
  : > "$DOCKER_LOG"
  # Knobs the scenarios turn. The shim reads them from files rather than the environment, because
  # the script under test is a child process and these have to be readable from inside it.
  printf '0' > "${WORLD}/verify-rc"
  printf '0' > "${WORLD}/down-rc"
  printf '0' > "${WORLD}/rollback-down-rc"
  printf '0' > "${WORLD}/downs"
  printf 'healthy' > "${WORLD}/health"
  write_shim
  PATH="${WORLD}/bin:${PATH}"
  export PATH
}

write_shim() {
  cat > "${WORLD}/bin/docker" <<'SHIM'
#!/usr/bin/env bash
# A docker that writes down what it was asked and answers from the knob files beside it.
WORLD="$(dirname "$(dirname "$0")")"
printf '%s\n' "$*" >> "${WORLD}/docker.log"

case "$1 $2" in
  "compose down")
    # The first stop is the restore's; a later one is the rollback's. They are knobbed separately,
    # because "the stack would not stop while rolling back" is its own scenario.
    downs="$(cat "${WORLD}/downs" 2>/dev/null || echo 0)"
    printf '%s' "$((downs + 1))" > "${WORLD}/downs"
    if [[ "$downs" -eq 0 ]]; then
      exit "$(cat "${WORLD}/down-rc")"
    fi
    exit "$(cat "${WORLD}/rollback-down-rc")" ;;
  "compose up")
    exit 0 ;;
  "compose ps")
    echo "container-id-1"; exit 0 ;;
esac

if [[ "$1" == "inspect" ]]; then
  cat "${WORLD}/health"
  exit 0
fi

if [[ "$1" == "run" ]]; then
  # The scratch directory is on the command line as `-v <host>:/scratch`; find it so the shim can
  # write where the real binary would have written.
  scratch=""
  prev=""
  # The image has a user of its own, and the scratch directory is closed to it: without --user the real
  # binary finds no key there. Seen on a real stack, where no restore had ever worked.
  case " $* " in
    *"-archive "*) [[ " $* " == *" --user $(id -u):$(id -g) "* ]] || { echo "The key file '/scratch/key' does not exist." >&2; exit 1; } ;;
  esac
  for arg in "$@"; do
    [[ "$prev" == "-v" && "$arg" == *":/scratch" ]] && scratch="${arg%:/scratch}"
    prev="$arg"
  done
  for arg in "$@"; do
    case "$arg" in
      --verify-archive)
        rc="$(cat "${WORLD}/verify-rc")"
        [[ "$rc" != "0" ]] && echo "the key does not open this archive" >&2
        exit "$rc" ;;
      --decrypt-archive)
        # What a real decrypt produces: the tree, its vaults, and the plaintext config snapshot.
        mkdir -p "${scratch}/tree/vaults" "${scratch}/tree/org/backup"
        printf 'the vault from the archive' > "${scratch}/tree/vaults/alice.bin"
        printf '# a comment\nVault__LoginKey__Kek=SECRETVALUE=\nVault__DataDir=/data\nVault__AllowedDomains=example.com\nVault__MaxInboxItems=500\n' \
          | tee "${WORLD}/expected-settings" > "${scratch}/tree/$(cat "${WORLD}/snapshot-name")"
        exit 0 ;;
    esac
  done
  # chown, and anything else.
  exit 0
fi
exit 0
SHIM
  # The scripts ask forty times, two seconds apart, whether the stack is healthy. The shim's answer does not change.
  printf '#!/bin/sh\nexit 0\n' > "${WORLD}/bin/sleep"
  chmod +x "${WORLD}/bin/docker" "${WORLD}/bin/sleep"
}

run_restore() {
  (cd "${WORLD}/deploy" && printf 'y\n' | TMPDIR="${WORLD}/tmp" ./restore-archive.sh "${WORLD}/archive.cvbk" \
    --key-file "${WORLD}/key.txt" "$@" 2>&1)
}

key() { printf 'BK1-00000-00000-00000-00000-00000-00000-XXXX' > "${WORLD}/key.txt"; }

# ================================================================================================
printf '\nrestore-archive.sh, driven as a program (docker is a shim)\n\n'

# ---- 1. the arguments --------------------------------------------------------------------------
world; key
out="$(cd "${WORLD}/deploy" && TMPDIR="${WORLD}/tmp" ./restore-archive.sh 2>&1)"
check "no archive named: refused with the usage" \
  "$(yesno grep -q 'which archive' <<<"$out")" "$out"
out="$(cd "${WORLD}/deploy" && TMPDIR="${WORLD}/tmp" ./restore-archive.sh /nope.cvbk --key-file "${WORLD}/key.txt" 2>&1)"
check "an archive that does not exist: refused by name" \
  "$(yesno grep -q 'does not exist' <<<"$out")" "$out"
check "...and nothing was asked of docker" \
  "$(yesno test ! -s "$DOCKER_LOG")" "$(cat "$DOCKER_LOG")"

# ---- 2. --verify-only changes nothing -----------------------------------------------------------
world; key
out="$(run_restore --verify-only)"
check "--verify-only says the archive is good" "$(yesno grep -q 'the archive is good' <<<"$out")" "$out"
check "...and the stack was never stopped" \
  "$(yesno grep -qv 'compose down' "$DOCKER_LOG")" "$(cat "$DOCKER_LOG")"
check "...and the live data is untouched" \
  "$(yesno grep -qx 'the vault that is here now' "${WORLD}/deploy/data/vaults/alice.bin")"
check "...and the old settings were not written down" "$(yesno test ! -e "${WORLD}/deploy/.env.snapshot.restored")"

# ---- 3. a key that does not open it: refused BEFORE anything is touched --------------------------
world; key
printf '1' > "${WORLD}/verify-rc"
out="$(run_restore)"
check "a key that does not open the archive is refused" \
  "$(yesno grep -q 'did not verify' <<<"$out")" "$out"
check "...before the stack was stopped" \
  "$(yesno bash -c "! grep -q 'compose down' '$DOCKER_LOG'")" "$(cat "$DOCKER_LOG")"
check "...and the live data is still there" \
  "$(yesno test -f "${WORLD}/deploy/data/vaults/alice.bin")"

# ---- 4. an unfinished restore refuses BEFORE the stack is stopped (the review round's finding) ---
world; key
printf 'archive=old\ndisplaced=./data.before-restore-X\n' > "${WORLD}/deploy/data.restore-in-progress"
out="$(run_restore)"
check "an unfinished restore is refused" \
  "$(yesno grep -q 'previous restore did not finish' <<<"$out")" "$out"
check "...and it says nothing was stopped or moved" \
  "$(yesno grep -q 'Nothing has been stopped' <<<"$out")" "$out"
check "...and it really was not: no 'compose down' reached docker" \
  "$(yesno bash -c "! grep -q 'compose down' '$DOCKER_LOG'")" "$(cat "$DOCKER_LOG")"

# ---- 5. a stack that will not stop: nothing is moved --------------------------------------------
world; key
printf '1' > "${WORLD}/down-rc"
out="$(run_restore)"
check "a stack that will not stop refuses the restore" \
  "$(yesno grep -q 'could not be stopped' <<<"$out")" "$out"
check "...and the data directory was NOT moved out from under a live server" \
  "$(yesno test -f "${WORLD}/deploy/data/vaults/alice.bin")"

# ---- 6. the happy path --------------------------------------------------------------------------
world; key
out="$(run_restore)"
check "a good restore reports itself healthy" "$(yesno grep -q 'restored and healthy' <<<"$out")" "$out"
check "...the archive's vault is in place" \
  "$(yesno grep -qx 'the vault from the archive' "${WORLD}/deploy/data/vaults/alice.bin")"
check "...the previous data was moved aside, not deleted" \
  "$(yesno bash -c "ls -d '${WORLD}/deploy/data.before-restore-'* >/dev/null")"
check "...the in-progress marker is gone" \
  "$(yesno test ! -f "${WORLD}/deploy/data.restore-in-progress")"
check "...the plaintext config snapshot is NOT left in the data directory" \
  "$(yesno test ! -f "${WORLD}/deploy/data/${SNAPSHOT_NAME}")"
kept="${WORLD}/deploy/.env.snapshot.restored"
check "...it is beside .env, whole, for the person who needs the old login key" \
  "$(yesno cmp "${WORLD}/expected-settings" "$kept")" "$out"
check "...and only its owner can read it" "$(yesno test "$(stat -c %a "$kept" 2>/dev/null)" = 600)"
check "...the output names the file" "$(yesno grep -q '.env.snapshot.restored' <<<"$out")" "$out"
check "...the setting that differs is named as it is in .env" "$(yesno grep -qx ' *LOGIN_KEY_KEK' <<<"$out")" "$out"
check "...one that is the same is not named" "$(yesno test -z "$(grep 'ALLOWED_DOMAINS' <<<"$out")")" "$out"
check "...nor an empty one whose default is the same" "$(yesno test -z "$(grep 'MAX_INBOX_ITEMS' <<<"$out")")" "$out"
check "...and no scratch folder is left" "$(yesno test -z "$(ls -A "${WORLD}/tmp")")"
check "...and its SECRET was never printed" \
  "$(yesno bash -c "! grep -q 'SECRETVALUE' <<<\"\$(cat <<'EOF'
$out
EOF
)\"")" "$out"

# ---- 7. a stack that never becomes healthy: rolled back -----------------------------------------
world; key
printf 'starting' > "${WORLD}/health"
out="$(run_restore)"
check "a stack that never becomes healthy fails the restore" \
  "$(yesno grep -q 'did not converge' <<<"$out")" "$out"
check "...the original data is back where it was" \
  "$(yesno grep -qx 'the vault that is here now' "${WORLD}/deploy/data/vaults/alice.bin")" \
  "$(cat "${WORLD}/deploy/data/vaults/alice.bin" 2>/dev/null)"
check "...and the marker was cleared, so a retry is not refused" \
  "$(yesno test ! -f "${WORLD}/deploy/data.restore-in-progress")"
check "...and the old settings are still there: a missing key may be why it did not start" \
  "$(yesno grep -q 'SECRETVALUE' "${WORLD}/deploy/.env.snapshot.restored")"
: > "$DOCKER_LOG"
printf 'healthy' > "${WORLD}/health"
out="$(run_restore)"
check "...a second try that finds them unchanged goes on" "$(yesno grep -q 'restored and healthy' <<<"$out")" "$out"

# ---- 8. the rollback STOPS the stack before it touches the data ---------------------------------
world; key
printf 'starting' > "${WORLD}/health"
run_restore >/dev/null 2>&1
# The order is the assertion: `compose up` starts the stack, and nothing may move the data until a
# `compose down` has taken it away again. A rollback that swaps directories under a running server
# damages the copy it is writing and the one it is giving back.
up_line="$(grep -n 'compose up' "$DOCKER_LOG" | head -1 | cut -d: -f1)"
down_after="$(awk -v n="${up_line:-0}" 'NR>n && /compose down/ {print NR; exit}' "$DOCKER_LOG")"
check "the rollback stops the stack before restoring the data" \
  "$(yesno test -n "$down_after")" "$(cat "$DOCKER_LOG")"
# The log says the ORDER; these say the OUTCOME. A review round pointed out that scenario 8 was
# reading `docker compose` lines and nothing else, so a rollback that swapped the directories at the
# wrong moment would still have passed as long as it stopped the stack at some point afterwards.
check "...and the original data is what is at the live path" \
  "$(yesno grep -qx 'the vault that is here now' "${WORLD}/deploy/data/vaults/alice.bin")" \
  "$(cat "${WORLD}/deploy/data/vaults/alice.bin" 2>/dev/null)"
check "...and nothing displaced is left over" \
  "$(yesno bash -c "! ls -d '${WORLD}/deploy/data.before-restore-'* >/dev/null 2>&1")"

# ---- 9. a stack that will not stop during ROLLBACK leaves both copies alone ----------------------
world; key
printf 'starting' > "${WORLD}/health"
printf '1' > "${WORLD}/rollback-down-rc"
out="$(run_restore)"
check "a rollback that cannot stop the stack says so" \
  "$(yesno grep -q 'could NOT be stopped' <<<"$out")" "$out"
check "...and does NOT swap the directories underneath it" \
  "$(yesno bash -c "ls -d '${WORLD}/deploy/data.before-restore-'* >/dev/null")" \
  "the displaced copy must still be where it was"
# BOTH copies, by content. Existence alone would pass a rollback that had already half-swapped them,
# and the state this scenario is about is precisely "the operator has to be able to tell which is
# which by hand".
displaced_dir="$(find "${WORLD}/deploy" -maxdepth 1 -name 'data.before-restore-*' | head -1)"
check "...the displaced copy still holds the ORIGINAL data" \
  "$(yesno grep -qx 'the vault that is here now' "${displaced_dir}/vaults/alice.bin")" \
  "$(cat "${displaced_dir}/vaults/alice.bin" 2>/dev/null)"
check "...the live path still holds what the restore put there" \
  "$(yesno grep -qx 'the vault from the archive' "${WORLD}/deploy/data/vaults/alice.bin")" \
  "$(cat "${WORLD}/deploy/data/vaults/alice.bin" 2>/dev/null)"
check "...so both copies exist and neither was destroyed" \
  "$(yesno bash -c "test -d '${displaced_dir}' && test -d '${WORLD}/deploy/data'")"
check "...and leaves the marker, which names where the previous data is" \
  "$(yesno test -f "${WORLD}/deploy/data.restore-in-progress")"

# ---- 10. somebody else's settings are never written over -----------------------------------------
world; key
printf 'Vault__LoginKey__Kek=AN-OLDER-ONE\n' > "${WORLD}/deploy/.env.snapshot.restored"
out="$(run_restore)"
check "an older settings file with other values stops the restore" \
  "$(yesno grep -q 'other settings' <<<"$out")" "$out"
check "...it is not written over" \
  "$(yesno grep -qx 'Vault__LoginKey__Kek=AN-OLDER-ONE' "${WORLD}/deploy/.env.snapshot.restored")"
check "...and the stack was not stopped" \
  "$(yesno bash -c "! grep -q 'compose down' '$DOCKER_LOG'")" "$(cat "$DOCKER_LOG")"

world; key
ln -s .env "${WORLD}/deploy/.env.snapshot.restored"
out="$(run_restore)"
check "a link in the place of the settings file is not followed" \
  "$(yesno bash -c "grep -q 'LOGIN_KEY_KEK=OTHERVALUE' '${WORLD}/deploy/.env' && ! grep -q 'compose down' '$DOCKER_LOG'")" "$out"

# Another restore ends while this one waits for the answer: its file appears after this one looked, just before it writes.
world; key
# shellcheck disable=SC2016   # the shim expands them, not this line
printf '#!/bin/sh\necho "Vault__LoginKey__Kek=AN-OLDER-ONE" > .env.snapshot.restored\nexec "$(PATH=/usr/bin:/bin command -v mktemp)" "$@"\n' > "${WORLD}/bin/mktemp"; chmod +x "${WORLD}/bin/mktemp"
(cd "${WORLD}/deploy" && printf 'y\n' | TMPDIR="${WORLD}/tmp" ./restore-archive.sh "${WORLD}/archive.cvbk" --key-file "${WORLD}/key.txt" >/dev/null 2>&1)
rm "${WORLD}/bin/mktemp"   # the worlds before stay on PATH
check "settings that another restore wrote meanwhile are not replaced" \
  "$(yesno grep -qx 'Vault__LoginKey__Kek=AN-OLDER-ONE' "${WORLD}/deploy/.env.snapshot.restored")"
check "...and the stack was not stopped" "$(yesno test -z "$(grep 'compose down' "$DOCKER_LOG")")"

world
check "every setting the compose file takes from .env can be compared" \
  "$(yesno test "$(grep -cE '^ +[A-Za-z]+(__[A-Za-z0-9]+)+:.*[$][{]' "${WORLD}/deploy/docker-compose.yml")" = \
    "$(grep -cE '^ +([A-Za-z]+(__[A-Za-z0-9]+)+): "?[$][{]([A-Z0-9_]+)(:[-?]([^}]*))?[}]"?$' "${WORLD}/deploy/docker-compose.yml")")"

world; key
# shellcheck disable=SC2016   # the shim expands them, not this line
printf '#!/bin/sh\ncase "$2" in .env.snapshot.restored.*) printf half > "$2"; exit 1;; esac\nexec /bin/cp "$@"\n' > "${WORLD}/bin/cp"; chmod +x "${WORLD}/bin/cp"
out="$(run_restore)"
check "settings that cannot be written down stop the restore before the stack" \
  "$(yesno test -z "$(grep 'compose down' "$DOCKER_LOG")")" "$out"
check "...and leave no half-written file" "$(yesno test -z "$(find "${WORLD}/deploy" -name '.env.snapshot*')")"
rm "${WORLD}/bin/cp"
out="$(run_restore)"
check "...so the next try works" "$(yesno grep -q 'restored and healthy' <<<"$out")" "$out"

# ---- 11. restore.sh, the one for the host's own .tar.gz ------------------------------------------
tar_world() {
  world
  mkdir -p "${WORLD}/src/data/vaults" "${WORLD}/src/certs/conf/live"
  printf 'the vault from the archive' > "${WORLD}/src/data/vaults/alice.bin"
  printf 'PRIVATE' > "${WORLD}/src/certs/conf/live/privkey.pem"
  tar -czf "${WORLD}/cred-vault-1.tar.gz" -C "${WORLD}/src" data certs
}
run_tar_restore() {
  (cd "${WORLD}/deploy" && printf 'y\n' | TMPDIR="${WORLD}/tmp" ./restore.sh "${WORLD}/cred-vault-1.tar.gz" 2>&1)
}
nothing_unpacked() { check "...and nothing of the archive, which holds private keys, stays unpacked" "$(yesno test -z "$(ls -A "${WORLD}/tmp")")"; }

tar_world
out="$(run_tar_restore)"
check "restore.sh: a good restore reports itself healthy" "$(yesno grep -q 'restored and healthy' <<<"$out")" "$out"
check "...the archive's vault is in place" \
  "$(yesno grep -qx 'the vault from the archive' "${WORLD}/deploy/data/vaults/alice.bin")"
nothing_unpacked

# It fails between moving the old data away and making the new folder.
tar_world
printf '#!/bin/sh\n[ "$*" = "-p ./data" ] && exit 1\nexec /bin/mkdir "$@"\n' > "${WORLD}/bin/mkdir"; chmod +x "${WORLD}/bin/mkdir"
out="$(run_tar_restore)"
rm "${WORLD}/bin/mkdir"
check "restore.sh: the old data comes back also when the new folder was never made" \
  "$(yesno grep -qx 'the vault that is here now' "${WORLD}/deploy/data/vaults/alice.bin")" "$out"

tar_world
printf '1' > "${WORLD}/down-rc"
out="$(run_tar_restore)"
check "restore.sh: a stack that will not stop refuses the restore" \
  "$(yesno grep -q 'could not be stopped' <<<"$out")" "$out"
check "...and the data was NOT moved out from under a live server" \
  "$(yesno bash -c "grep -qx 'the vault that is here now' '${WORLD}/deploy/data/vaults/alice.bin' && ! ls -d '${WORLD}/deploy/data.before-restore-'*")"
nothing_unpacked

tar_world
printf 'starting' > "${WORLD}/health"
out="$(run_tar_restore)"
check "restore.sh: a stack that never becomes healthy is rolled back" \
  "$(yesno grep -qx 'the vault that is here now' "${WORLD}/deploy/data/vaults/alice.bin")" "$out"
nothing_unpacked

tar_world
printf 'starting' > "${WORLD}/health"
printf '1' > "${WORLD}/rollback-down-rc"
out="$(run_tar_restore)"
displaced_dir="$(find "${WORLD}/deploy" -maxdepth 1 -name 'data.before-restore-*' | head -1)"
check "restore.sh: a rollback that cannot stop the stack leaves both copies alone" \
  "$(yesno bash -c "grep -qx 'the vault that is here now' '${displaced_dir}/vaults/alice.bin' && grep -qx 'the vault from the archive' '${WORLD}/deploy/data/vaults/alice.bin'")" "$out"
check "...and says where the previous data is, and what to do in which order" \
  "$(yesno bash -c "grep -A9 'could NOT be stopped' | grep -A1 'mv ./data ./data.failed' | grep -q 'mv ./${displaced_dir##*/} ./data'" <<<"$out")" "$out"
nothing_unpacked

printf '\n'
if [[ "$FAILS" -eq 0 ]]; then
  printf 'all checks passed\n'
  exit 0
fi
printf '%d check(s) failed\n' "$FAILS"
exit 1
