import type { StoredAccount } from './types';

/** The header a corporate server sets when the CALLER's own account is the reason for a 403. */
const REASON_HEADER = 'X-Creds-Reason';

/** Its one value today: an administrator set this account to inactive. */
const ACCOUNT_DEACTIVATED = 'account-deactivated';

/** Told what a server's answer says about the account that asked: active, or deactivated. `askedAt` is when the request began, by `performance.now()`. */
export type HearStanding = (account: StoredAccount, active: boolean, askedAt: number) => void;

export function saysDeactivated(response: Response): boolean {
  return response.status === 403 && response.headers.get(REASON_HEADER) === ACCOUNT_DEACTIVATED;
}

/** Nobody listens. */
export const UNHEARD: HearStanding = () => undefined;

/** The server refuses every route to a deactivated account, so an answer it serves says "active" (#464). Any other answer says nothing. */
export function tellStanding(hear: HearStanding, account: StoredAccount, response: Response, askedAt: number): void {
  if (response.ok && !response.redirected) { // a sign-in page some gateway sent the request to is not the server's word
    hear(account, true, askedAt);
  } else if (saysDeactivated(response)) {
    hear(account, false, askedAt);
  }
}
