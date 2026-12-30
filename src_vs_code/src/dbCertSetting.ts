import * as vscode from 'vscode';

/** The checkbox *Accept Self Signed Database Certificates*: the one place that reads and writes it. */

export const DB_CERT_SETTING = 'credSshManager.acceptSelfSignedDatabaseCertificates';
const DOT = DB_CERT_SETTING.indexOf('.');
const configuration = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration(DB_CERT_SETTING.slice(0, DOT));
const KEY = DB_CERT_SETTING.slice(DOT + 1);

/** The User value alone: `get` would answer the merged one, and a repository's settings file must not decide this even if the scope in the manifest changed. */
export const acceptsSelfSigned = (): boolean => configuration().inspect<boolean>(KEY)?.globalValue === true;

export const setAcceptsSelfSigned = (value: boolean): Thenable<void> => configuration().update(KEY, value, vscode.ConfigurationTarget.Global);
