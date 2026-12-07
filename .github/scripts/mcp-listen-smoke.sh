#!/usr/bin/env bash
# The release smoke of a published `creds-mcp`: it serves a real Claude Code session start — with its
# `subscriptions/listen` held open — and ends when the client closes stdin, writing its own log.
#
#   .github/scripts/mcp-listen-smoke.sh <creds-mcp binary> [log root]
#
# With no log root and no RUNNER_TEMP the log lives in an owned folder (lib/owned.sh) that is removed when the script
# ends, whatever way it ends; pass a root to keep the log of a failed run.
# Off CI under Git Bash (Windows) the owned folder needs Node and the shared rules mount (`git submodule update --init
# .agents/conventions`); without them the script stops before it makes anything — pass a log root there.
#
# Why a script rather than a workflow step: so the same check runs on a developer's machine against a
# locally published binary before a tag, in `release.yml` on every runner that can execute what it built,
# and in `ci-clients.yml` on every pull request against the binary that job builds — on all three operating
# systems (PLAN_wsl_bridge_outlives_its_client.md, E5.S2 — replacing E1's 2025-06-18 handshake step). Its own
# test is `mcp-listen-smoke.test.sh`.
#
# What it asserts, in order:
#   1. the captured 2026-07-28 session (`src_mcp/tests/fixtures/claude-code-2.1.289-handshake-2026-07-28.jsonl`)
#      is answered — the `tools/list` RESULT (id 1, with its tools; an error reply does not count) arrives while
#      stdin is still open, so the listen is really open when the client leaves (defect A of the plan: the
#      server never exited then, on either build). A reply that never comes is a failure, not a closed stdin
#      and a pass;
#   2. the binary exits within 10 s of the client's end-of-stream, with code 0 — measured with a sub-second
#      MONOTONIC clock (lib/clock.sh; bash's SECONDS is whole seconds, which let a server ending 10.2 s after
#      end-of-stream pass a 10 s bound — E5 code round, finding 2 — and a wall clock can step, issue #471);
#   3. its log carries the start line, a real parent pid and `exited: code 0, reason clientClosed` (E1's smoke);
#   4. with SMOKE_VERSION set, the start line names exactly that version (release.yml passes the tag's).
#
# Portable across the release runners: coreutils `timeout` where it exists, `gtimeout` or perl's alarm on
# macOS (which ships neither), lib/clock.sh for the clock (python3 or perl's Time::HiRes where /proc/uptime is missing:
# macOS and Windows), `pwd -W` on Windows so .NET and
# `find` read the same path. The client is a subshell writing into the binary's stdin: it sends the four
# requests, waits for the reply to show up in the captured stdout, records what it saw and when, and exits —
# which is the end-of-stream.
set -euo pipefail

binary="${1:?usage: mcp-listen-smoke.sh <creds-mcp binary> [log root]}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fixture="$here/../../src_mcp/tests/fixtures/claude-code-2.1.289-handshake-2026-07-28.jsonl"
# A log root (the second argument, or RUNNER_TEMP in CI) is the caller's: the smoke makes its own leaf inside it and
# leaves the leaf, so the caller can read the log after a failed run. With neither, a person is running it: the scratch
# is an owned folder of owned.sh, claimed first and removed on every exit (a person who wants the log after a failed run
# passes a root). `owned.sh` is read on that branch only, so the release jobs gain no dependency.
root="${2:-${RUNNER_TEMP:-}}"
if [[ -n "$root" ]]; then
  abs="$(cd "$root" 2>/dev/null && (pwd -W 2>/dev/null || pwd))" || { echo "the log root '$root' cannot be entered"; exit 1; }
  dir="$abs/listen-smoke-log-$$"
  mkdir -p "$dir"
else
  # shellcheck source-path=SCRIPTDIR
  # shellcheck source=lib/owned.sh
  source "$here/lib/owned.sh"
  owned="" # set by owned_dir through printf -v, which ShellCheck cannot see (SC2154)
  owned_dir owned smoke || exit 1
  dir="$(cd "$owned" && (pwd -W 2>/dev/null || pwd))"
fi
out="$dir/stdout.jsonl"
stamp="$dir/stdin-closed"

[[ -x "$binary" ]] || { echo "not an executable: $binary"; exit 1; }
[[ -f "$fixture" ]] || { echo "no fixture at $fixture"; exit 1; }

# The clock: monotonic whole milliseconds, read the same way by the client subshell and by this script. `now_ms` is the helper's.
# shellcheck source-path=SCRIPTDIR
# shellcheck source=lib/clock.sh
source "$here/lib/clock.sh"
# The tools/list RESULT and nothing else: the one line carrying id 1 must hold a `result` member with its `tools`
# and no `error` member — an error reply whose message merely mentions tools does not count (CodeRabbit and the
# gate on #218; the self-test's fourth case). One `grep -m1`, never two greps in a pipe, where a `-q` that closes
# early would end the first with SIGPIPE and `pipefail` would read a real answer as none.
answered() {
  local line
  line="$(grep -m1 -E '"id":1[,}]' "$out" 2> /dev/null || true)"
  [[ -n "$line" && "$line" == *'"result":'* && "$line" == *'"tools":['* && "$line" != *'"error":'* ]]
}

# A hard limit on the whole run, whatever the platform offers.
if command -v timeout > /dev/null; then guard=(timeout 60)
elif command -v gtimeout > /dev/null; then guard=(gtimeout 60)
else guard=(perl -e 'alarm shift; exec @ARGV' 60)
fi

: > "$out"
code=0
(
  cat "$fixture"
  # Hold stdin open until the server has answered tools/list — so the listen is open at the hang-up. Without the
  # answer within 10 s, record that and close anyway, so the run stays bounded: the verdict is read below.
  verdict=timeout
  for _ in $(seq 1 100); do
    if answered; then
      verdict=answered
      break
    fi
    sleep 0.1
  done
  printf '%s %s\n' "$verdict" "$(now_ms)" > "$stamp"
) | CREDS_LOG_DIR="$dir" "${guard[@]}" "$binary" > "$out" || code=$?
exited="$(now_ms)"

read -r verdict closed < "$stamp" || { echo "the client left no record of its end-of-stream"; exit 1; }
if [[ "$verdict" != answered ]]; then
  echo "the tools/list reply did not arrive within 10 s of the session — stdin was closed without it; stdout was:"
  cat "$out"
  exit 1
fi
elapsed_ms=$((exited - closed))
elapsed="$((elapsed_ms / 1000)).$(printf '%03d' "$((elapsed_ms % 1000))")"
echo "tools/list answered while stdin was open; the server exited with code $code ${elapsed} s after the client's end-of-stream"
[[ "$code" -eq 0 ]] || { echo "expected exit code 0 after the client's end-of-stream"; exit 1; }
((elapsed_ms <= 10000)) || { echo "the server took more than 10 s (${elapsed} s) to exit after end-of-stream"; exit 1; }

log="$(find "$dir" -name 'creds-mcp-*.log' | head -1)"
[[ -n "$log" ]] || { echo "no log file under $dir"; exit 1; }
cat "$log"
grep -q 'started: serve' "$log" || { echo "the log has no start line"; exit 1; }
grep -Eq 'parent [1-9][0-9]*' "$log" || { echo "the log names no parent pid"; exit 1; }
grep -q 'exited: code 0, reason clientClosed' "$log" || { echo "the log has no 'exited: code 0, reason clientClosed' line"; exit 1; }
# With SMOKE_VERSION set (release.yml sets it to the tag's version), the start line must name exactly that version
# (research/PLAN_release_binaries_carry_their_version.md: every release said 1.0.0 until this was checked). The FIRST
# start line is judged, never any line that happens to hold the text (code round 1); a literal comparison with the
# trailing comma, so neither a `.` nor a longer `0.10.10` can match `0.10.1`.
if [[ -n "${SMOKE_VERSION:-}" ]]; then
  start="$(grep -m1 -F 'started: serve, ' "$log" | tr -d '\r' || true)"
  if [[ "$start" != *"started: serve, version $SMOKE_VERSION, "* ]]; then
    echo "the log's start line does not name version $SMOKE_VERSION: $start"
    exit 1
  fi
fi
echo "listen smoke passed: $binary"
