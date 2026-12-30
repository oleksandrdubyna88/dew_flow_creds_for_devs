import * as vscode from 'vscode';
import type { DbRoadPerson } from './bridgedDbRoad';
import { type CertificateNotice, QuietNotices, certKeyText, certificateNotice, settingNotice } from './dbRoadNotices';
import { describeError } from './describeError';

/** The person's side of the road to a database through a Remote Bridge: the checkbox and the two notices. The words and the pause are `dbRoadNotices.ts`'s. */

const SECTION = 'credSshManager';
const SETTING = 'acceptSelfSignedDatabaseCertificates';
const OPEN_SETTINGS = 'Open Settings';
const TRUST_NEW = 'Trust the new one';

export interface DbRoadPersonDeps {
  readonly log: (line: string) => void;
  /** The clock of the pause between notices; a test stands in. */
  readonly now?: () => number;
}

/** The User value alone: `get` would answer the merged one, and a repository's settings file must not decide this even if the scope in the manifest changed. */
const acceptsSelfSigned = (): boolean => vscode.workspace.getConfiguration(SECTION).inspect<boolean>(SETTING)?.globalValue === true;

/** Never "acted": the click opened a page, and the next refusal must not cover it with the same notice. */
async function showSetting(entryName: string): Promise<boolean> {
  if ((await vscode.window.showWarningMessage(settingNotice(entryName), OPEN_SETTINGS)) === OPEN_SETTINGS) {
    await vscode.commands.executeCommand('workbench.action.openSettings', `@id:${SECTION}.${SETTING}`);
  }
  return false;
}

/** `trust` is the one that came with the words on screen, so a click trusts the certificate the person read about and no later one. */
async function showCertificate(notice: CertificateNotice, log: DbRoadPersonDeps['log']): Promise<boolean> {
  if ((await vscode.window.showWarningMessage(certificateNotice(notice), TRUST_NEW)) !== TRUST_NEW) {
    return false;
  }
  try {
    notice.trust();
    return true;
  } catch (error) {
    log(`the new certificate of a database could not be remembered: ${describeError(error)}`);
    return false;
  }
}

export function dbRoadPerson(deps: DbRoadPersonDeps): DbRoadPerson {
  const settings = new QuietNotices(deps.now);
  const certificates = new QuietNotices(deps.now);
  return {
    acceptsSelfSigned,
    settingWouldHelp: (entryName) => settings.raise(entryName, () => showSetting(entryName)),
    certificateChanged: (notice) => certificates.raise(certKeyText(notice.key), () => showCertificate(notice, deps.log)),
  };
}
