#!/usr/bin/env bash
# What no release carries yet, for the nightly full run (nightly.yml, #501). Run from the repository root of a FULL clone (every tag).
#
# Prints a table, and writes `any=true|false` to $GITHUB_OUTPUT when it is set. `any` is true when at least one commit is waiting, or
# when a component's tag is missing (the comparison cannot be made, which is a reason to run, never a zero). Release-please's own
# release commits (`chore(main): release …`) are left out. Exit 1 only when the release files cannot be read.
set -euo pipefail

config=release-please-config.json
manifest=.release-please-manifest.json
release_subject='^chore\(main\): release '

for file in "$config" "$manifest"; do
  [ -r "$file" ] || { echo "::error title=nightly waiting::$file cannot be read"; exit 1; }
done

# Commits of RANGE (optionally under PATH) that are not release commits, one sha per line.
waiting_in() {
  local range=$1; shift
  git log --format='%H %s' "$range" -- "$@" | { grep -Ev "^[0-9a-f]+ ${release_subject}" || true; } | cut -d' ' -f1
}

all=""
missing=0
newest_tag=""
newest_time=0
printf '%-10s %-28s %s\n' component tag waiting
while IFS=$'\t' read -r path component; do
  version=$(jq -r --arg p "$path" '.[$p] // empty' "$manifest")
  if [ -z "$version" ]; then
    echo "::error title=nightly waiting::$manifest has no version for $path"
    exit 1
  fi
  tag="$component-v$version"
  if ! git rev-parse -q --verify "refs/tags/$tag^{commit}" > /dev/null; then
    printf '%-10s %-28s %s\n' "$component" "$tag" "tag missing: counted as waiting"
    echo "::warning title=nightly waiting::the tag $tag that $manifest names is not in the repository (a release pull request merged and its tag not cut yet?); the suites run"
    missing=$((missing + 1))
    continue
  fi
  shas=$(waiting_in "$tag..HEAD" "$path")
  printf '%-10s %-28s %s\n' "$component" "$tag" "$(printf '%s' "$shas" | grep -c . || true)"
  all=$(printf '%s\n%s' "$all" "$shas")
  time=$(git log -1 --format=%ct "$tag^{commit}")
  if [ "$time" -gt "$newest_time" ]; then newest_time=$time; newest_tag=$tag; fi
done < <(jq -r '.packages | to_entries[] | "\(.key)\t\(.value.component)"' "$config")

# Anything at all since the newest release: tools/, deploy/, http/, the workflows, the build files.
if [ -n "$newest_tag" ]; then
  shas=$(waiting_in "$newest_tag..HEAD")
  printf '%-10s %-28s %s\n' "any path" "since $newest_tag" "$(printf '%s' "$shas" | grep -c . || true)"
  all=$(printf '%s\n%s' "$all" "$shas")
fi

distinct=$(printf '%s\n' "$all" | grep . | sort -u | grep -c . || true)
any=false
if [ "$distinct" -gt 0 ] || [ "$missing" -gt 0 ]; then any=true; fi
echo "distinct commits waiting: $distinct; tags missing: $missing; run the full suites: $any"
if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "any=$any" >> "$GITHUB_OUTPUT"; fi
