#!/usr/bin/env bash
# SC2016: the child scripts and the patterns are in single quotes on purpose (they expand in the child, or never).
# shellcheck disable=SC2016
# The self-test of clock.sh, the monotonic millisecond clock behind every elapsed-time measure of .github/scripts
# (issue #471). It runs on Linux, on macOS with /bin/bash (3.2) and on Git for Windows' bash, from ci-clients.yml
# (the step "Self-test the shell helper"), and by hand:
#
#   .github/scripts/lib/clock.test.sh
#
# What it proves, each in a REAL child bash that sources the helper:
#   a. every source that this machine offers (CLOCK_SOURCE=uptime|python|perl) answers a whole number of milliseconds;
#   b. two reads 0.3 s apart differ by 250 to 3000 ms, on each source — it counts real time;
#   c. a thousand reads never go backward;
#   d. the clock never asks `date`: a `date` shim on PATH that records every call is never called;
#   e. /proc/uptime is read in centiseconds (10 ms steps) and a leading zero is not octal ("0.08" is 80, not an error);
#   f. a forced source that is not readable, and an unknown name, FAIL with a message — never a silent fallback;
#   g. with no /proc/uptime the clock falls to python3 or perl, and still counts;
#   h. SCAN (one road in): no script of .github/scripts and no workflow reads the wall clock for elapsed time — `date +%s…`,
#      perl's Time::HiRes `time`, bash's SECONDS — outside lib/clock.sh. Its companion proves the scan still finds a known
#      instance (the old `now_ms() { date +%s%3N; }`), because a scan that matches nothing passes forever.
# Wall-clock STAMPS for a log (`date -u +%Y-%m-%dT%H:%M:%SZ`) are not elapsed time and are not matched.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
clock="$here/clock.sh"
scripts="$(cd "$here/.." && pwd)"
workflows="$(cd "$here/../../workflows" && pwd)"
failures=0

# The scratch folder is an owned folder (lib/owned.sh): claimed first, removed by the helper's exit trap on every way
# the test ends. The test sets no trap of its own.
# shellcheck source-path=SCRIPTDIR
# shellcheck source=owned.sh
source "$here/owned.sh"
work="" # set by owned_dir through printf -v, which ShellCheck cannot see (SC2154)
owned_dir work clock-test || exit 1

verdict() {
  local name="$1" ok="$2"
  if [[ "$ok" == yes ]]; then
    echo "ok   $name"
  else
    echo "FAIL $name"
    failures=$((failures + 1))
  fi
}

# Runs one bash -c snippet that has sourced the helper; extra environment goes before the call.
in_clock() { bash -c 'source "$1"; shift; eval "$1"' _ "$clock" "$1"; }
ms_of() { CLOCK_SOURCE="$1" in_clock 'now_ms' 2> /dev/null; }

# The sources this machine really offers: asked for by name, so a missing one is skipped, not faked.
offered=""
for name in uptime python perl; do
  if [[ -n "$(ms_of "$name" || true)" ]]; then offered="$offered $name"; fi
done
offered="${offered# }"
echo "     sources on this machine: ${offered:-none}"
[[ -n "$offered" ]] || { echo "no monotonic source is readable here"; exit 1; }

# a. + b.
for name in $offered; do
  ok=no
  first="$(ms_of "$name")"
  sleep 0.3
  second="$(ms_of "$name")"
  if [[ "$first" =~ ^[0-9]+$ && "$second" =~ ^[0-9]+$ ]] && ((second - first >= 250 && second - first <= 3000)); then ok=yes; fi
  if [[ "$ok" == no ]]; then echo "     reads: $first then $second"; fi
  verdict "a. $name answers whole milliseconds that count real time (0.3 s apart: $((second - first)) ms)" "$ok"
done

# c. Never backward, on every offered source (the python and perl ones cost a process a read, so fewer).
for name in $offered; do
  count=1000
  [[ "$name" == uptime ]] || count=100
  ok="$(CLOCK_SOURCE="$name" COUNT="$count" in_clock '
    previous=$(now_ms); verdict=yes
    for ((i = 0; i < COUNT; i++)); do
      now=$(now_ms)
      if ((now < previous)); then verdict=no; break; fi
      previous=$now
    done
    echo "$verdict"')"
  verdict "c. $name: $count reads in a row never go backward" "$ok"
done

# d. The clock never asks `date`: the shim records every call, and none must be recorded.
shim="$work/shim-date"
mkdir "$shim"
printf '#!/usr/bin/env bash\necho called >> "%s/calls"\necho 0\n' "$shim" > "$shim/date"
chmod +x "$shim/date"
for name in $offered; do
  : > "$shim/calls"
  PATH="$shim:$PATH" CLOCK_SOURCE="$name" in_clock 'for _ in 1 2 3; do now_ms > /dev/null; done'
  ok=no
  [[ ! -s "$shim/calls" ]] && ok=yes
  verdict "d. $name never calls date" "$ok"
done

# e. Centiseconds, and a leading zero is not octal. The seam file stands in for /proc/uptime.
if [[ " $offered " == *" uptime "* ]]; then
  ok=yes
  for sample in "12345.67 99.00:12345670" "0.05 0.00:50" "0.08 0.00:80" "0.00 0.00:0" "100000.09 1.0:100000090"; do
    printf '%s\n' "${sample%%:*}" > "$work/uptime"
    got="$(CLOCK_SOURCE=uptime CLOCK_UPTIME_FILE="$work/uptime" in_clock 'now_ms' 2>&1 || true)"
    if [[ "$got" != "${sample##*:}" ]]; then
      ok=no
      echo "     '${sample%%:*}' read as '$got', expected ${sample##*:}"
    fi
  done
  verdict 'e. /proc/uptime is read in centiseconds, with a leading zero never octal' "$ok"
fi

# f. A source that is not readable, and an unknown name, fail loudly.
for scenario in "uptime|$work/no-such-file" "bogus|/proc/uptime"; do
  ok=no
  message="$(CLOCK_SOURCE="${scenario%%|*}" CLOCK_UPTIME_FILE="${scenario##*|}" bash -c 'set -e; source "$1"; echo UNREACHABLE' _ "$clock" 2>&1 || true)"
  if [[ "$message" == *'no monotonic clock is readable'* && "$message" != *UNREACHABLE* ]]; then ok=yes; fi
  verdict "f. CLOCK_SOURCE=${scenario%%|*} that cannot be read stops the sourcing script with a message" "$ok"
done

# g. With no /proc/uptime the clock falls to python3 or perl and still counts.
if [[ -n "${offered/uptime/}" ]]; then
  ok=no
  used="$(CLOCK_UPTIME_FILE="$work/no-such-file" in_clock 'echo "$CLOCK_SOURCE_IN_USE"')"
  first="$(CLOCK_UPTIME_FILE="$work/no-such-file" in_clock 'now_ms')"
  sleep 0.3
  second="$(CLOCK_UPTIME_FILE="$work/no-such-file" in_clock 'now_ms')"
  if [[ "$used" != uptime && -n "$used" ]] && ((second - first >= 250 && second - first <= 3000)); then ok=yes; fi
  verdict "g. with no /proc/uptime the clock falls back to $used and counts" "$ok"
fi

# i. An uptime file that is empty or malformed is never the clock (bash 3.2 read the empty case as 0, #472's macOS leg),
#    and a fraction of one or three digits is read as milliseconds.
for bad in "" "garbage here" "12 34"; do
  printf '%s\n' "$bad" > "$work/uptime-bad"
  used="$(CLOCK_UPTIME_FILE="$work/uptime-bad" in_clock 'echo "$CLOCK_SOURCE_IN_USE"' 2> /dev/null)"
  ok=no; [[ "$used" != uptime ]] && ok=yes
  verdict "i. an uptime line '$bad' is not taken as the clock (took: ${used:-nothing})" "$ok"
done
for pair in "7.5 0.00|7500" "12.345 0|12345" "0.05 0|50"; do
  printf '%s\n' "${pair%%|*}" > "$work/uptime-good"
  got="$(CLOCK_SOURCE=uptime CLOCK_UPTIME_FILE="$work/uptime-good" in_clock 'now_ms')"
  ok=no; [[ "$got" == "${pair##*|}" ]] && ok=yes
  verdict "i. the uptime line '${pair%%|*}' reads as ${pair##*|} ms (got $got)" "$ok"
done

# h. The scan: elapsed time never comes from the wall clock outside the helper. Comment lines are skipped (the helper's own
# header and the scripts' notes name the pattern they replaced); wall-clock STAMPS (`date -u +%Y…`) do not match.
wall_clock='date( -u)? \+%s|Time::HiRes=time|\$SECONDS|[^_A-Za-z]SECONDS='
scan() {
  local file
  for file in "$@"; do
    grep -nE -- "$wall_clock" "$file" 2> /dev/null | grep -vE '^[0-9]+:[[:space:]]*#' | sed "s|^|$file:|" || true
  done
}
files=()
while IFS= read -r file; do files+=("$file"); done < <(find "$scripts" "$workflows" -type f \( -name '*.sh' -o -name '*.yml' \) ! -path "$here/clock.sh" ! -path "$here/clock.test.sh" | sort)
found="$(scan "${files[@]}")"
ok=no
[[ -z "$found" && "${#files[@]}" -gt 5 ]] && ok=yes
if [[ "$ok" == no ]]; then printf '%s\n' "$found" | sed 's/^/     /'; fi
verdict "h. no script or workflow measures elapsed time on the wall clock (${#files[@]} files scanned)" "$ok"

printf 'now_ms() { date +%%s%%3N; }\n' > "$work/old-clock.sh"
printf 'start="$(date -u +%%Y-%%m-%%dT%%H:%%M:%%SZ)"  # a log stamp\n# date +%%s%%3N in a comment\n' > "$work/stamp-only.sh"
ok=no
[[ -n "$(scan "$work/old-clock.sh")" && -z "$(scan "$work/stamp-only.sh")" ]] && ok=yes
verdict 'h. the scan still finds the old wall-clock reader and lets a log stamp and a comment through' "$ok"

if [[ "$failures" -eq 0 ]]; then
  echo "all clock self-test checks passed"
else
  echo "$failures clock self-test check(s) failed"
fi
exit "$failures"
