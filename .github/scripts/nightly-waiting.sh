#!/usr/bin/env bash
# What no release carries yet, for the nightly full run (nightly.yml, #501). Run from the repository root of a FULL clone (every tag).
#
# A component (release-please-config.json: its folder and its name) is WAITING when main has a commit since its tag
# `<component>-v<version>` (the version from .release-please-manifest.json) that touches anything but the OTHER components' own folders.
# So a change to a shared library (src_broker_client, src_service_defaults, contract), to tools/, deploy/, http/ or a workflow counts for
# every component, and a release of one component never hides it from the others. A commit a component release tag points at (a release
# commit) is not counted. A tag the manifest names but the repository lacks cannot be compared: that is a reason to RUN, never a zero.
#
# Prints a table, and writes `any=true|false` to $GITHUB_OUTPUT when it is set. FORCE=true (a manual run) answers true whatever waits.
# Exits 1 when the release files cannot be read or name no component, so a broken read never looks like "nothing waiting".
set -euo pipefail

config=release-please-config.json
manifest=.release-please-manifest.json

for file in "$config" "$manifest"; do
  [ -r "$file" ] || { echo "::error title=nightly waiting::$file cannot be read"; exit 1; }
done

# Read once, checked: a parse error or an empty list fails here rather than inside a loop's input, where bash would not see it.
packages=$(jq -er '.packages | to_entries[] | "\(.key)\t\(.value.component)"' "$config") \
  || { echo "::error title=nightly waiting::$config has no readable .packages"; exit 1; }
[ -n "$packages" ] || { echo "::error title=nightly waiting::$config names no package"; exit 1; }
folders=$(printf '%s\n' "$packages" | cut -f1)

# The commits that release tags point at: release-please's own release commits, the only ones left out.
released=$(git for-each-ref --format='%(*objectname)%(objectname)' 'refs/tags/*-v*' | cut -c1-40 | sort -u)

all=""
missing=0
printf '%-10s %-24s %s\n' component tag waiting
while IFS=$'\t' read -r folder component; do
  version=$(jq -r --arg p "$folder" '.[$p] // empty' "$manifest")
  [ -n "$version" ] || { echo "::error title=nightly waiting::$manifest has no version for $folder"; exit 1; }
  tag="$component-v$version"
  if ! git rev-parse -q --verify "refs/tags/$tag^{commit}" > /dev/null; then
    printf '%-10s %-24s %s\n' "$component" "$tag" "tag missing: counted as waiting"
    echo "::warning title=nightly waiting::the tag $tag that $manifest names is not in the repository (a release pull request merged and its tag not cut yet?); the suites run"
    missing=$((missing + 1))
    continue
  fi
  # Everything but the other components' own folders.
  excludes=()
  while IFS= read -r other; do
    if [ "$other" != "$folder" ]; then excludes+=(":(exclude)$other"); fi
  done <<< "$folders"
  shas=$(git log --format=%H "$tag..HEAD" -- . "${excludes[@]}" | { grep -vxF -f <(printf '%s\n' "$released") || true; })
  printf '%-10s %-24s %s\n' "$component" "$tag" "$(printf '%s' "$shas" | grep -c . || true)"
  all=$(printf '%s\n%s' "$all" "$shas")
done <<< "$packages"

distinct=$(printf '%s\n' "$all" | grep . | sort -u | grep -c . || true)
any=false
if [ "$distinct" -gt 0 ] || [ "$missing" -gt 0 ]; then any=true; fi
if [ "${FORCE:-false}" = true ] && [ "$any" = false ]; then
  any=true
  echo "nothing waits, but this is a manual run: the full suites run anyway"
fi
echo "distinct commits waiting: $distinct; tags missing: $missing; run the full suites: $any"
if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "any=$any" >> "$GITHUB_OUTPUT"; fi
