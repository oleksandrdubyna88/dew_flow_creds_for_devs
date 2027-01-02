#!/usr/bin/env bash
# Restore an ENCRYPTED server archive — the .cvbk one the server takes itself.
#
#   ./restore-archive.sh cred-vault-20260907-030405Z.cvbk       # asks for the key
#   ./restore-archive.sh archive.cvbk --key-file /run/key.txt   # reads it from a file
#   CVBK_KEY='BK1-…' ./restore-archive.sh archive.cvbk          # or from the environment
#   ./restore-archive.sh archive.cvbk --verify-only             # check it and change nothing
#
# This is NOT deploy/restore.sh. That one restores the host-side tar, which is
# unencrypted and made by whoever has a shell here. This one restores the archive
# an administrator took from the editor: encrypted, sealed under the printable
# backup key, and holding everything — vaults, sealed login keys, the registry,
# projects, the event log, and the server's own configuration as a snapshot.
#
# THE KEY. It is the BK1- words shown once when the key was minted. Nothing can
# produce them again, so if they are lost this archive cannot be opened by anyone,
# including whoever wrote this script. Supply them in one of three ways above; the
# prompt is silent and nothing is echoed, logged or left in the shell history.
#
# THE ORDER MATTERS, and it is the difference between a restore and an outage.
# Everything that can be checked is checked BEFORE the stack is stopped and before
# a byte of the current data is moved: the archive is verified, the key is proved
# to open it, and the extraction happens into a scratch directory. Only when a
# complete tree exists on disk is anything that currently works touched.
set -euo pipefail
cd "$(dirname "$0")"

log()  { printf '\033[1;34m[restore-archive]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[restore-archive]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[restore-archive]\033[0m %s\n' "$*" >&2; exit 1; }

[[ -f .env ]] || die "no .env here — run this from the deploy/ directory."

set -a
# shellcheck source=/dev/null
. ./.env
set +a

DATA_DIR="${DATA_DIR:-./data}"
IMAGE="${VAULT_IMAGE:-ghcr.io/oleksandrdubyna88/cred-vault-server:latest}"

ARCHIVE=""
KEY_FILE=""
VERIFY_ONLY=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --key-file) KEY_FILE="${2:-}"; shift 2 ;;
    --verify-only) VERIFY_ONLY=1; shift ;;
    -*) die "unknown option '$1'. See the header of this script." ;;
    *) ARCHIVE="$1"; shift ;;
  esac
done

[[ -n "$ARCHIVE" ]] || die "which archive? Usage: ./restore-archive.sh <archive.cvbk> [--key-file F] [--verify-only]"
[[ -f "$ARCHIVE" ]] || die "'${ARCHIVE}' does not exist"
[[ -r "$ARCHIVE" ]] || die "'${ARCHIVE}' cannot be read by this user. Start the script as root, with sudo."
ARCHIVE="$(realpath "$ARCHIVE")"

# ---- the key, and never on a command line ------------------------------------------------------
# An argument is visible in `ps` to every user on the box and lands in the shell history. A file
# with mode 600 in a tmpfs is not, which is why even the typed form goes through one.
# testsToDelete-exempt: raw-temp — a product script an operator runs on the server, not a test: its scratch folder is the restore's own
SCRATCH="$(mktemp -d)"
chmod 700 "$SCRATCH"
cleanup() { rm -rf "$SCRATCH" || warn "delete ${SCRATCH} yourself: it holds the unpacked archive and its key"; }
trap cleanup EXIT

RUN_KEY="${SCRATCH}/key"
umask 077
if [[ -n "$KEY_FILE" ]]; then
  [[ -f "$KEY_FILE" ]] || die "the key file '${KEY_FILE}' does not exist"
  cp "$KEY_FILE" "$RUN_KEY"
elif [[ -n "${CVBK_KEY:-}" ]]; then
  printf '%s' "$CVBK_KEY" > "$RUN_KEY"
else
  # -s: nothing is echoed. The words are the whole deployment.
  read -r -s -p "Backup key (BK1-…): " typed
  printf '\n'
  [[ -n "$typed" ]] || die "no key given; nothing was changed"
  printf '%s' "$typed" > "$RUN_KEY"
  unset typed
fi

# The image is what holds the verbs, so the binary that reads the archive is the same build that
# wrote it. The archive is mounted read-only: verifying must not be able to change it.
# --user: the image runs as a user of its own, who can neither read the key in the scratch directory
# nor write the tree into it. As the person who started this script it can do both, and nobody else can.
cvbk() {
  docker run --rm --user "$(id -u):$(id -g)" \
    -v "$(dirname "$ARCHIVE")":/archive:ro \
    -v "${SCRATCH}":/scratch \
    "$IMAGE" "$@"
}

# ---- everything checkable, before anything is touched -------------------------------------------
# WHICH binary is about to read the archive, said out loud. It comes from this deployment's own .env
# and is the same image already holding every vault here — so a review round asking for a
# digest-pinned decoder is asking for a stricter rule on the restore path than the deployment applies
# to itself, which would be theatre. What IS worth having is the operator being able to see it and
# override it: `VAULT_IMAGE=...@sha256:... ./restore-archive.sh ...` pins it for one run.
log "decoding with ${IMAGE}"
log "verifying ${ARCHIVE} — nothing is stopped and nothing is moved yet"
if ! cvbk --verify-archive "/archive/$(basename "$ARCHIVE")" /scratch/key; then
  die "the archive did not verify. Nothing was changed. If the message named the KEY, the words are
       wrong or belong to a different deployment; if it named a chunk or a truncation, this file is
       damaged and another copy is what you want."
fi
log "it verifies, and the key opens it"

RESTORED="${SCRATCH}/tree"
log "extracting to a scratch directory"
cvbk --decrypt-archive "/archive/$(basename "$ARCHIVE")" /scratch/tree /scratch/key >/dev/null

[[ -d "${RESTORED}/vaults" ]] || die "no vaults/ inside the archive; nothing was changed"
VAULTS="$(find "${RESTORED}/vaults" -name '*.bin' | wc -l | tr -d ' ')"
log "it contains ${VAULTS} vault blob(s)"
if [[ "$VAULTS" -eq 0 ]]; then
  die "this archive holds NO vault blobs — restoring it would leave an empty server. Refusing."
fi

# The configuration the archive carries, against the one running here. Printed rather than applied:
# a restore onto a fresh host needs these values, and a restore onto THIS host must not silently
# rewrite an .env somebody has since changed.
SNAPSHOT="${RESTORED}/config-snapshot.env"   # BackupConfigSnapshot.EntryName
KEPT=".env.snapshot.restored"

# The snapshot says Vault__LoginKey__Kek and .env says LOGIN_KEY_KEK; docker-compose.yml holds the pairs.
# Names only, never values: the snapshot holds the deployment KEK and the local signing key in clear,
# and this output goes to a terminal, a CI log or somebody's scrollback.
differing_settings() {
  local line key name default was now
  local pair='^ +([A-Za-z]+(__[A-Za-z0-9]+)+): "?\$\{([A-Z0-9_]+)(:[-?]([^}]*))?\}'
  while IFS= read -r line; do
    [[ "$line" =~ $pair ]] || continue
    key="${BASH_REMATCH[1]}"; name="${BASH_REMATCH[3]}"; default="${BASH_REMATCH[5]}"
    grep -q "^${key}=" "$SNAPSHOT" || continue
    was="$(sed -n "s/^${key}=//p" "$SNAPSHOT")"
    now="${!name:-$default}"
    [[ "$was" == "$now" ]] || printf '    %s\n' "$name"
  done < docker-compose.yml
}

if [[ -f "$SNAPSHOT" ]]; then
  DIFFERS="$(differing_settings)"
  if [[ -n "$DIFFERS" ]]; then
    log "these settings of .env had other values on the server the archive was made on:"
    printf '%s\n' "$DIFFERS"
  else
    log "the archive's settings are the same as in this .env"
  fi
fi

if [[ "$VERIFY_ONLY" -eq 1 ]]; then
  log "--verify-only: the archive is good and opens with this key. Nothing was changed."
  exit 0
fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DISPLACED=""
MARKER="${DATA_DIR}.restore-in-progress"
FAILED="${DATA_DIR}.failed-restore-${STAMP}"

# BEFORE the stack is stopped, and before the confirmation. A review round found this after the
# `docker compose down`, which meant a retry took the running stack offline and only THEN refused —
# a second outage handed to somebody who was already recovering from the first.
if [[ -f "$MARKER" ]]; then
  warn "a previous restore did not finish. It left:"
  sed 's/^/    /' "$MARKER" >&2
  die "resolve that first — move the displaced directory back over ${DATA_DIR}, or delete it if the
       restore it was interrupted mid-way is one you still want — then remove ${MARKER}.
       Nothing has been stopped and nothing has been moved."
fi

kept_is_this_one() { [[ ! -L "$KEPT" && -f "$KEPT" ]] && cmp -s "$SNAPSHOT" "$KEPT"; }
refuse_other_settings() {
  die "${KEPT} is already here and holds other settings than this archive. It may be the only copy of
       an older login key, so it is not written over. Move it away or delete it, and start again.
       Nothing has been stopped and nothing has been moved."
}
if [[ -f "$SNAPSHOT" && ( -e "$KEPT" || -L "$KEPT" ) ]] && ! kept_is_this_one; then refuse_other_settings; fi

read -r -p "Restore over ${DATA_DIR}? The current data is moved aside, not deleted. [y/N] " reply
[[ "$reply" =~ ^[Yy]$ ]] || { log "aborted; nothing was changed"; exit 0; }

# The old settings are put beside .env, and BEFORE the stack is stopped: on a fresh host the login key in
# them is what opens the vaults of developer accounts, and when it is missing the restore may end in a
# rollback. So the file stays after a rollback too. Written whole or not at all: a half-written file
# would look like the real one. mktemp makes a new file that only its owner can read, and ln, unlike mv,
# never replaces a file: somebody else's restore may have put one there while this one waited for the answer.
if [[ -f "$SNAPSHOT" ]]; then
  PART="$(mktemp "${KEPT}.XXXXXX")" || die "nothing can be written beside .env. Nothing was stopped and nothing was moved."
  if ! cp "$SNAPSHOT" "$PART"; then
    rm -f "$PART"
    die "the archive's settings could not be written to ${KEPT}. Nothing was stopped and nothing was moved."
  fi
  if ! ln -T "$PART" "$KEPT" 2>/dev/null; then
    rm -f "$PART"
    kept_is_this_one || refuse_other_settings
    chmod 600 "$KEPT"
  fi
  rm -f "$PART"
  warn "the settings of the server the archive was made on are in $(pwd)/${KEPT}"
  warn "They hold its SECRETS in clear. If developers' vaults do not open, copy the value of"
  warn "Vault__LoginKey__Kek into .env as LOGIN_KEY_KEK. If this restore is undone below, do that and"
  warn "start it again with the same archive. Delete the file when all is well."
  # It must not go into the data directory, where everybody who can read the volume could read it.
  rm -f "$SNAPSHOT"
fi

# ---- past this line the service is DOWN --------------------------------------------------------

# A DURABLE marker, not only a trap. A trap does not run when the machine loses power or the shell
# is killed, and the state in between — data moved aside, nothing put back — is the one where a
# person coming to this fresh cannot tell what happened. The marker names the displaced directory,
# so finishing or undoing it by hand is reading one file rather than guessing from timestamps.
finish_marker() { rm -f "$MARKER"; }
# What a person does when the script cannot: the order matters, or the old folder lands inside the new one.
# shellcheck disable=SC2317,SC2329
by_hand() {
  warn "the previous data is at ${DISPLACED:-$DATA_DIR}. By hand, in this order:"
  warn "  docker compose down"
  if [[ -n "$DISPLACED" ]]; then
    warn "  mv ${DATA_DIR} ${FAILED}     (if ${DATA_DIR} is there)"
    warn "  mv ${DISPLACED} ${DATA_DIR}"
  fi
  warn "  rm ${MARKER}"
  warn "  docker compose up -d"
}
# Invoked only by the EXIT trap below, so shellcheck reads the whole body as unreachable.
# BOTH codes: 0.11 reports this as SC2329, and every version before it as SC2317. Listing one is how
# this file passed locally and failed in CI — a code that is never emitted is simply ignored, so
# naming both is free and makes the script correct under whichever shellcheck somebody has.
# shellcheck disable=SC2317,SC2329
rollback() {
  warn "restore failed — putting everything back"
  # STOP FIRST, and move nothing if it will not stop. By the time this runs the stack may well be UP:
  # the commonest failure here is a health check that never goes green, and `docker compose up -d`
  # has already handed the containers ${DATA_DIR} as a bind mount. Removing that directory and
  # swapping another in underneath a running server damages both copies — the restored one it is
  # writing to, and the original this function exists to give back.
  if ! docker compose down >/dev/null 2>&1; then
    warn "the stack could NOT be stopped, so the data was not moved back."
    by_hand
    return
  fi
  if [[ -n "$DISPLACED" && -d "$DISPLACED" ]]; then
    # Moved, then deleted: its files belong to the server's user by now, and only root may delete those.
    # It is missing when the restore failed between moving the old data and making the new folder.
    if ! { { [[ ! -e "$DATA_DIR" ]] || mv "$DATA_DIR" "$FAILED"; } && mv "$DISPLACED" "$DATA_DIR"; }; then
      warn "the data could NOT be moved back."
      by_hand
      return
    fi
    warn "original data restored to ${DATA_DIR}"
    rm -rf "$FAILED" 2>/dev/null || warn "delete ${FAILED} as root: it holds the vaults of the failed restore"
  fi
  finish_marker
  # Reported rather than swallowed. A rollback that could not restart the stack leaves the operator
  # with data in the right place and nothing serving it, and they have to be TOLD that, not left to
  # discover it from a health check they may not run.
  if ! docker compose up -d >/dev/null 2>&1; then
    warn "the data is back at ${DATA_DIR} and the stack did NOT start again."
    warn "run 'docker compose up -d' here and read its output."
    return
  fi
  warn "the stack has been started again; nothing was lost"
}
# The old data first, the scratch folder after it: deleting a big tree must not keep the service down. In
# `|| true` a command that fails does not end the function, so each step there says itself what went wrong.
# shellcheck disable=SC2317,SC2329
on_exit() {
  local rc=$?
  [[ $rc -eq 0 ]] || rollback || true
  cleanup
  exit "$rc"
}
trap on_exit EXIT

# NOT '|| true'. If the stack cannot be stopped, moving its data directory out from under a running
# server is how a half-written vault blob and a live process meet — and the script would then report
# a restore it had corrupted.
log "stopping the stack"
if ! docker compose down >/dev/null 2>&1; then
  trap - EXIT
  cleanup
  die "the stack could not be stopped, so nothing was moved. Read 'docker compose down' here: while
       a server is running, moving its data directory is how a half-written blob is produced."
fi

if [[ -d "$DATA_DIR" ]]; then
  DISPLACED="${DATA_DIR}.before-restore-${STAMP}"
  printf 'archive=%s\ndisplaced=%s\ntarget=%s\nstarted=%s\n' \
    "$ARCHIVE" "$DISPLACED" "$DATA_DIR" "$STAMP" > "$MARKER"
  mv "$DATA_DIR" "$DISPLACED"
  log "current data moved to ${DISPLACED}"
fi
mkdir -p "$DATA_DIR"
cp -a "${RESTORED}/." "${DATA_DIR}/"

# The app runs unprivileged; restored files must belong to it.
docker run --rm -v "$(realpath "$DATA_DIR")":/d alpine:3.20 chown -R 10001:10001 /d >/dev/null

log "starting the stack"
docker compose up -d >/dev/null 2>&1

state=starting
for _ in $(seq 1 40); do
  state="$(docker inspect --format '{{.State.Health.Status}}' "$(docker compose ps -q vault)" 2>/dev/null || echo starting)"
  [[ "$state" == "healthy" ]] && break
  sleep 2
done

if [[ "$state" == "healthy" ]]; then
  trap - EXIT
  finish_marker
  cleanup
  log "restored and healthy. ${VAULTS} vault(s) are back."
  log "if this was the wrong archive: docker compose down && rm -rf ${DATA_DIR} && mv ${DISPLACED} ${DATA_DIR}"
  exit 0
fi

warn "the stack did not become healthy after the restore:"
docker compose logs --tail 30 vault >&2
die "restore did not converge. The previous data is still at ${DISPLACED}"
