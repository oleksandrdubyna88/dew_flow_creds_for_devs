import * as vscode from 'vscode';
import type { DbRoadPerson } from './bridgedDbRoad';
import { type CertificateNotice, type PlainPasswordNotice, QuietNotices, certKeyText, certificateNotice, plainPasswordNotice, settingNotice, isFirst } from './dbRoadNotices';
import { acceptsSelfSigned } from './dbCertSetting';
import { describeError } from './describeError';

/** The person's side of the road to a database through a Remote Bridge: the checkbox and the three notices. The words and the pause are `dbRoadNotices.ts`'s. */

const OPEN_SETTINGS = 'Open Settings';
const TRUST_NEW = 'Trust the new one';
const ALLOW_PLAIN = 'Allow for this database';
const NOT_NOW = 'Not now';

export interface DbRoadPersonDeps {
  readonly log: (line: string) => void;
  /** The clock of the pause between notices; a test stands in. */
  readonly now?: () => number;
}

/** Never "acted": the click opened a page, and the next refusal must not cover it with the same notice. */
async function showSetting(entryName: string): Promise<boolean> {
  if ((await vscode.window.showWarningMessage(settingNotice(entryName), OPEN_SETTINGS)) === OPEN_SETTINGS) {
    await vscode.commands.executeCommand('credSshManager.openSettings');
  }
  return false;
}

/** `trust` is the one that came with the words on screen, so a click trusts the certificate the person read about and no later one. */
async function showCertificate(notice: CertificateNotice, log: DbRoadPersonDeps['log']): Promise<boolean> {
  const [yes, ...others] = isFirst(notice) ? [ALLOW_PLAIN, NOT_NOW] : [TRUST_NEW];
  const clicked = await vscode.window.showWarningMessage(certificateNotice(notice), yes, ...others);
  return clicked === yes && kept(notice.trust, 'The certificate of a database could not be remembered', log);
}

async function showPlainPassword(notice: PlainPasswordNotice, log: DbRoadPersonDeps['log']): Promise<boolean> {
  const clicked = await vscode.window.showWarningMessage(plainPasswordNotice(notice), ALLOW_PLAIN, NOT_NOW);
  return clicked === ALLOW_PLAIN && kept(notice.allow, 'That a database may get its password without TLS could not be saved', log);
}

/** What the click asked for, done; a failure is said. */
function kept(keep: () => void, failed: string, log: DbRoadPersonDeps['log']): true {
  try {
    keep();
    return true;
  } catch (error) {
    const failure = `${failed}: ${describeError(error)}`;
    log(failure);
    void vscode.window.showErrorMessage(failure);
    return true; // the person did act: the next refusal asks again at once
  }
}

export function dbRoadPerson(deps: DbRoadPersonDeps): DbRoadPerson {
  const settings = new QuietNotices(deps.now);
  const certificates = new QuietNotices(deps.now);
  const passwords = new QuietNotices(deps.now);
  return {
    acceptsSelfSigned,
    settingWouldHelp: (entryName) => settings.raise(entryName, () => showSetting(entryName)),
    certificateChanged: (notice) => certificates.raise(certKeyText(notice.key), () => showCertificate(notice, deps.log)),
    passwordInPlain: (notice) => passwords.raise(certKeyText(notice.key), () => showPlainPassword(notice, deps.log)),
  };
}
