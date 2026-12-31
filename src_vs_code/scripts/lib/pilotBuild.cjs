'use strict';
// The Remote Bridge pilot's build, for a check on real servers before a release: the changes that make a
// pilot VSIX out of the shipped one. Pure: `scripts/build-pilot.mjs` reads and writes the files, and nothing here is in a release.

/** The pilot's display name: a person who installs it sees it is not a release. */
const PILOT_LABEL = ' (Remote Bridge pilot)';

/**
 * The pilot's manifest, a new object: the display name marked, and no `vscode:prepublish` (the bundle is built before packaging). Everything
 * else is the shipped manifest's.
 */
function pilotManifest(manifest) {
  const { 'vscode:prepublish': _dropped, ...scripts } = manifest.scripts ?? {};
  return { ...manifest, displayName: `${manifest.displayName}${PILOT_LABEL}`, scripts };
}

/** The version the pilot's clients report: the released version of each, marked as the pilot of one commit. */
const pilotVersion = (released, sha) => `${released}-pilot.${sha.slice(0, 7)}`;

/** The pilot VSIX's file name: the extension's version, marked, and the commit. */
const pilotVsixName = (version, sha) => `creds-for-devs-${version}-bridge-pilot-${sha.slice(0, 7)}.vsix`;

module.exports = { pilotManifest, pilotVersion, pilotVsixName, PILOT_LABEL };
