import * as vscode from 'vscode';
import { CLOUD_CLIENTS } from './cloudClients';
import { cloudAsk } from './cloudRoad';
import type { CloudServices } from './cloudUse';

/** For one request: the connection, the question and at most a few megabytes of the answer. */
const REQUEST_MS = 30_000;

const isSet = (value: string | undefined): boolean => value !== undefined && value !== '';

/** Read for the words of a failed connection alone: no proxy is used. */
const proxyIsSet = (): boolean => [vscode.workspace.getConfiguration('http').get<string>('proxy'), process.env.HTTPS_PROXY, process.env.https_proxy].some(isSet);

/** The cloud storages of this window (issue #519, step 4). */
export const cloudServices = (): CloudServices => ({
  clients: CLOUD_CLIENTS,
  ask: (signals) => cloudAsk({ signals, timeoutMs: REQUEST_MS, proxyIsSet: proxyIsSet() }),
});
