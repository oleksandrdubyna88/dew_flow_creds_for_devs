#!/usr/bin/env bash
# The release smoke of the VERSION a published binary reports: it must be exactly the version of its tag.
#
#   .github/scripts/version-smoke.sh mcp <creds-mcp binary> <X.Y.Z> [log root]
#   .github/scripts/version-smoke.sh cli <creds binary>     <X.Y.Z> [log root]
#
# The `cli` kind with no log root and no RUNNER_TEMP keeps its log in an owned folder (lib/owned.sh) that is removed
# when the script ends, whatever way it ends; pass a root to keep the log of a failed run.
# Off CI under Git Bash (Windows) the owned folder needs Node;
# without it the script stops before it makes anything — pass a log root there.
#
# Why it exists: until 2026-10-11 `release.yml` published both binaries without `-p:Version`, so every release
# of `creds-mcp` answered `--version` with `creds-mcp 1.0.0` and every `creds` log said `version 1.0.0` — the SDK
# default — while the extension's WSL install check compares exactly that answer with the release it installed.
#Nothing failed; every check that ran was green.
#
# What it asserts:
#   mcp — the FIRST line of `--version` equals `creds-mcp <X.Y.Z>`. Inside WSL a second line names the Windows
#         half the bridge would start; it is not judged here, because no release runner is WSL.
#   cli — what `--version` prints, its trailing newline aside, equals `creds <X.Y.Z>` and nothing else; for 0.0.0, what a run that is not a tag
#         stamps, the line ends ` (not a release build)`. The serving verb's log says the version too:
#         `relay-pipe` runs with no agent announced (it ends at once with `noAgentAnnounced`), and its log's start
#         line must hold `started: relay-pipe, version <X.Y.Z>, ` — the trailing comma stops `0.4.1` from
#         matching `0.4.10`.
#
# Literal comparisons only (`[[ == ]]` on a whole line, `grep -F`): a regex would let `.` match any character. A
# trailing CR is stripped first, because .NET ends a line with CRLF on Windows. Every run of the binary is bounded
# by a guard (60 s, or SMOKE_GUARD_SECONDS) so a binary that never ends fails the leg instead of holding it for its
# half hour.
set -euo pipefail

usage='usage: version-smoke.sh <mcp|cli> <binary> <X.Y.Z> [log root]'
kind="${1:?$usage}"
binary="${2:?$usage}"
version="${3:?$usage}"
root="${4:-${RUNNER_TEMP:-}}"
seconds="${SMOKE_GUARD_SECONDS:-60}"

[[ -x "$binary" ]] || { echo "not an executable: $binary"; exit 1; }
# The binaries print `Assembly.GetName().Version.ToString(3)`, which can only ever be X.Y.Z: a prerelease suffix
# would be cut off, so asking for one would be a check that can never pass.
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "expected version must be X.Y.Z, got '$version'"; exit 1; }

if command -v timeout > /dev/null; then guard=(timeout "$seconds")
elif command -v gtimeout > /dev/null; then guard=(gtimeout "$seconds")
else guard=(perl -e 'alarm shift; exec @ARGV' "$seconds")
fi

# 124 is coreutils' timeout; 142 is 128 + SIGALRM, perl's alarm; 137 is a KILL after it.
ended_by_guard() {
  local exit_code="$1"
  [[ "$exit_code" -eq 124 || "$exit_code" -eq 137 || "$exit_code" -eq 142 ]]
}

case "$kind" in
  mcp)
    code=0
    out="$("${guard[@]}" "$binary" --version)" || code=$?
    if ended_by_guard "$code"; then echo "--version did not end within $seconds s"; exit 1; fi
    [[ "$code" -eq 0 ]] || { echo "--version exited $code; it printed:"; printf '%s\n' "$out"; exit 1; }
    first="${out%%$'\n'*}"
    first="${first%$'\r'}"
    if [[ "$first" != "creds-mcp $version" ]]; then
      echo "--version printed '$first', expected exactly 'creds-mcp $version'"
      exit 1
    fi
    echo "version smoke passed: $binary --version prints '$first'"
    ;;
  cli)
    code=0
    out="$("${guard[@]}" "$binary" --version)" || code=$?
    if ended_by_guard "$code"; then echo "--version did not end within $seconds s"; exit 1; fi
    [[ "$code" -eq 0 ]] || { echo "--version exited $code; it printed:"; printf '%s\n' "$out"; exit 1; }
    expected="creds $version"
    [[ "$version" != 0.0.0 ]] || expected="$expected (not a release build)"
    if [[ "${out%$'\r'}" != "$expected" ]]; then
      echo "--version printed '$out', expected exactly '$expected'"
      exit 1
    fi
    echo "version smoke passed: $binary --version prints '$expected'"
    # A log root (the fourth argument, or RUNNER_TEMP in CI) is the caller's: the leaf stays in it. With neither, a person
    # is running it: the scratch is an owned folder of owned.sh, removed on every exit; `owned.sh` is read on this branch
    # only, so the release jobs gain no dependency. A person who wants the log after a failed run passes a root.
    if [[ -n "$root" ]]; then
      abs="$(cd "$root" 2>/dev/null && (pwd -W 2> /dev/null || pwd))" || { echo "the log root '$root' cannot be entered"; exit 1; }
      dir="$abs/version-smoke-log-$$"
      mkdir -p "$dir"
    else
      # shellcheck source-path=SCRIPTDIR
      # shellcheck source=lib/owned.sh
      source "$(dirname "${BASH_SOURCE[0]}")/lib/owned.sh"
      owned="" # set by owned_dir through printf -v, which ShellCheck cannot see (SC2154)
      owned_dir owned smoke || exit 1
      dir="$(cd "$owned" && (pwd -W 2> /dev/null || pwd))"
    fi
    code=0
    CREDS_LOG_DIR="$dir" CREDS_ENDPOINT_DIR="$dir/no-endpoints" "${guard[@]}" "$binary" relay-pipe < /dev/null > "$dir/stdout" 2> "$dir/stderr" || code=$?
    if ended_by_guard "$code"; then echo "relay-pipe did not end within $seconds s"; exit 1; fi
    log="$(find "$dir" -name 'creds-relay-pipe-*.log' | head -1)"
    [[ -n "$log" ]] || { echo "relay-pipe (exit $code) wrote no log under $dir; stderr was:"; cat "$dir/stderr"; exit 1; }
    line="$(grep -m1 -F 'started: relay-pipe, ' "$log" | tr -d '\r' || true)"
    [[ -n "$line" ]] || { echo "the log has no start line:"; cat "$log"; exit 1; }
    if [[ "$line" != *"started: relay-pipe, version $version, "* ]]; then
      echo "the log's start line does not name version $version:"
      printf '  %s\n' "$line"
      exit 1
    fi
    echo "version smoke passed: $binary logs '$line'"
    ;;
  *)
    echo "$usage"
    exit 1
    ;;
esac
