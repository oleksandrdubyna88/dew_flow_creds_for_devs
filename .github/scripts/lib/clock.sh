#!/usr/bin/env bash
# A MONOTONIC millisecond clock for the scripts of .github/scripts that measure ELAPSED time (issue #471).
#
#   source .github/scripts/lib/clock.sh
#   began="$(now_ms)"; ...; elapsed_ms=$(($(now_ms) - began))
#
# Why it exists: `date +%s%3N` is the WALL clock. A step of the runner's clock (time sync) between two reads
# moved elapsed time by tens of milliseconds, and check d of start-server-and-wait.test.sh saw 3968 ms on a 4 s
# deadline (PR #469, run 47837733514) although both ends read one clock. Elapsed time is read here from a clock
# that only runs forward. The VALUE of now_ms means nothing alone — only a difference of two reads does — and it
# must never be printed as a date: a wall-clock stamp for a log stays `date -u`.
#
# The source, chosen once when this file is sourced (CLOCK_SOURCE=uptime|python|perl forces one — the self-test's
# seam; an unknown or unavailable name is an error, not a silent fallback):
#   uptime  /proc/uptime, monotonic since boot — Linux, WSL, Git Bash (MSYS2). RESOLUTION: 10 ms (centiseconds).
#           No process is started: it is a `read` of one line.
#   python  python3 `time.monotonic()` — where /proc/uptime is missing (macOS). Resolution: 1 ms (the integer
#           part of the milliseconds). One process per read.
#   perl    perl's Time::HiRes clock_gettime(CLOCK_MONOTONIC) — the last resort, where python3 is missing or does
#           not run (a Windows runner without it); perl is already needed by mcp-listen-smoke.sh on every
#           platform. Resolution: 1 ms. One process per read.
# When no source can be read at all, sourcing this file FAILS with a message that says so (under the caller's `set -e`
# that ends the script): a clock that answered 0 would let every deadline pass at once.
#
# Portable to bash 3.2 (macOS /bin/bash): no associative arrays, no `$EPOCHREALTIME`.

# The three readers and now_ms are called by a computed name, which ShellCheck cannot follow.
# shellcheck disable=SC2317,SC2329

# Test seam: the file read for `uptime` (default /proc/uptime).
: "${CLOCK_UPTIME_FILE:=/proc/uptime}"

_clock_uptime_ms() {
  local up _
  # A missing file or an empty or malformed line is a failure, never a 0: bash 3.2 (macOS) reads `$((10# * 10))` as 0,
  # and a clock stuck at 0 would let every deadline pass (#472, the macOS leg).
  [[ -r "$CLOCK_UPTIME_FILE" ]] || return 1
  read -r up _ < "$CLOCK_UPTIME_FILE" || return 1
  [[ "$up" =~ ^([0-9]+)\.([0-9]+)$ ]] || return 1
  # "12345.67" seconds -> whole seconds and the fraction padded or cut to milliseconds ("67" -> "670");
  # 10# keeps a leading zero ("05") from being read as octal.
  local whole="${BASH_REMATCH[1]}" frac="${BASH_REMATCH[2]}000"
  echo $((10#$whole * 1000 + 10#${frac:0:3}))
}

_clock_python_ms() {
  python3 -c 'import time; print(int(time.monotonic() * 1000))'
}

_clock_perl_ms() {
  perl -MTime::HiRes=clock_gettime,CLOCK_MONOTONIC -e 'printf "%d\n", clock_gettime(CLOCK_MONOTONIC) * 1000'
}

# The first source that answers with an integer, in the order above — or the one CLOCK_SOURCE names.
_clock_pick() {
  local want="${CLOCK_SOURCE:-}" name reading
  for name in uptime python perl; do
    [[ -z "$want" || "$want" == "$name" ]] || continue
    reading="$("_clock_${name}_ms" 2> /dev/null)" || continue
    [[ "$reading" =~ ^[0-9]+$ ]] || continue
    CLOCK_SOURCE_IN_USE="$name"
    return 0
  done
  local asked=""
  [[ -z "$want" ]] || asked=" (asked for '$want')"
  echo "clock.sh: no monotonic clock is readable$asked: tried /proc/uptime, python3 and perl Time::HiRes" >&2
  return 1
}

_clock_pick || return 1 2> /dev/null || exit 1

# Whole milliseconds on a clock that never runs backward. Only differences are meaningful.
now_ms() { "_clock_${CLOCK_SOURCE_IN_USE}_ms"; }
