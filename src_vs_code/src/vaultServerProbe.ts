/**
 * Is this URL a Cred Vault Server? Asked once, when a person sets it as a sync location.
 *
 * <p>The owner, 2026-12-01: a location of `https://vault.example.com` (a name with no DNS record) was saved
 * without a word, and every sync after it failed in the background. The real server was another name. Its
 * `/api/health` answers without a token, `{"status":"ok","service":"cred-vault-server","storage":"writable"}`
 * (`Program.cs`, `HealthDto`), and a different site can answer 200 there too (the coai hub does), so the
 * service name is what proves it, not the status.</p>
 *
 * <p>`fetch` is passed in, so the classification is tested without a network.</p>
 */

import { describeError } from './describeError';

export const VAULT_SERVICE = 'cred-vault-server';
export const PROBE_TIMEOUT_MS = 10_000;

export type ProbeAnswer =
  | { kind: 'ok' }
  | { kind: 'unhealthy'; text: string }
  | { kind: 'refused'; text: string };

type Fetch = (url: string, init: { signal: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;

export function healthUrl(location: string): string {
  return `${location.trim().replace(/\/+$/, '')}/api/health`;
}

function serviceOf(body: string): { service?: unknown; status?: unknown } {
  try {
    const parsed: unknown = JSON.parse(body);
    return typeof parsed === 'object' && parsed !== null ? (parsed as { service?: unknown; status?: unknown }) : {};
  } catch {
    return {};
  }
}

const NO_SYNC = 'Sync there is not possible; the location was not saved.';

/** What a fetch error says, in words: a name that does not resolve is the common case. */
function unreachableText(location: string, error: unknown): string {
  if (error instanceof Error && error.name === 'TimeoutError') {
    return `${location} did not answer within ${PROBE_TIMEOUT_MS / 1000} s. ${NO_SYNC}`;
  }
  const detail = withCause(error);
  return /ENOTFOUND|EAI_AGAIN/.test(detail)
    ? `${location} cannot be reached: the name is not found (no DNS record). ${NO_SYNC}`
    : `${location} cannot be reached: ${detail}. ${NO_SYNC}`;
}

/** `fetch failed` says nothing alone; Node puts the reason (ENOTFOUND, ECONNREFUSED) in `cause`. */
function withCause(error: unknown): string {
  const cause = error instanceof Error && error.cause !== undefined ? describeError(error.cause) : '';
  return cause.length > 0 ? `${describeError(error)} (${cause})` : describeError(error);
}

export function classifyHealth(location: string, status: number, body: string): ProbeAnswer {
  const health = serviceOf(body);
  if (health.service !== VAULT_SERVICE) {
    return {
      kind: 'refused',
      text: `${location} answers, but it is not a Cred Vault Server (${healthUrl(location)} gave HTTP ${status} without "${VAULT_SERVICE}"). ${NO_SYNC}`,
    };
  }
  if (status !== 200 || health.status !== 'ok') {
    return {
      kind: 'unhealthy',
      text: `The Cred Vault Server at ${location} reports a problem (HTTP ${status}, status "${String(health.status)}"). Sync there fails until it is fixed. Use it anyway?`,
    };
  }
  return { kind: 'ok' };
}

export async function probeVaultServer(location: string, fetchFn: Fetch): Promise<ProbeAnswer> {
  let response: { status: number; text(): Promise<string> };
  try {
    response = await fetchFn(healthUrl(location), { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
  } catch (error) {
    return { kind: 'refused', text: unreachableText(location, error) };
  }
  // A body that breaks off says nothing about what kind of server it is: it is a broken connection.
  let body: string;
  try {
    body = await response.text();
  } catch (error) {
    return { kind: 'refused', text: unreachableText(location, error) };
  }
  return classifyHealth(location, response.status, body);
}
