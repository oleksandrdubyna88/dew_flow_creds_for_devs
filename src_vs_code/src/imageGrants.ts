import type { AuditDoor } from './agentAuditLog';
import type { Grant } from './grantRegistry';
import { ASK_WINDOW_MS } from './mcpConsentPolicy';
import { PUT_IMAGE_ACTION } from './putImageRequest';

/**
 * The narrow consent of `creds_put_image` (#515): "Allow images for this session".
 *
 * <p>An entry set to ask every time would raise a dialog for every screenshot, and the only ways out would be `every12h` or `never`, which quiet
 * `exec` too. So the image dialog has one more button. It covers later images of ONE entry, session name, destination and port, and no other
 * action; it writes no stamp.</p>
 *
 * <p>Held in this window's memory only. A grant is dated from when its dialog was RAISED, so a Forget that runs while the dialog stands ends it
 * too. It counts only under the ladder it was given for. Like a stamp it is not tied to a caller: any local agent may use it, and the dialog
 * says so. The session is a name, not a live session: one ended and made again under the same name is the same to it.</p>
 */

export const ALLOW_IMAGES_BUTTON = 'Allow images for this session';

/** How many MORE images one click covers: far more than a day of screenshots, and an end to a loop. */
export const IMAGE_GRANT_USES = 100;

/** A wider Allow a dialog offers beside the plain one. `chosen` is set by the gate on that click; `keep` acts only then. */
export interface WiderAllow {
  readonly button: string;
  readonly tail: string;
  chosen: boolean;
  keep(): void;
}

interface ImageGrant {
  readonly at: number;
  readonly rungs: string;
  left: number;
}

type EntryRef = Pick<Grant, 'accountId' | 'entityId'>;

/** One call, as the offer needs it: the door, the action, the grant it runs on, its body and the ladder it was looked up under. */
export interface OfferedCall {
  readonly via: AuditDoor;
  readonly action: string;
  readonly grant: Grant;
  readonly body: Record<string, unknown>;
  readonly rungs: string | undefined;
}

/** JSON of the five parts: no value can run into the next one. */
const keyOf = (entry: EntryRef, body: Record<string, unknown>): string =>
  JSON.stringify([entry.accountId, entry.entityId, body.session, body.destination, body.port]);

const isLocalImage = ({ via, action, grant }: OfferedCall): boolean => via === 'mcp' && action === PUT_IMAGE_ACTION && grant.bridge === undefined;

/** {@link ImageGrants.offer} of a window that may keep none. */
export const offerImages = (grants: ImageGrants | undefined, call: OfferedCall): WiderAllow | undefined => grants?.offer(call);

export class ImageGrants {
  private readonly held = new Map<string, ImageGrant>();

  /** `forgottenAt`: when Forget was last run on this machine, read fresh at every use. */
  constructor(
    private readonly now: () => number,
    private readonly forgottenAt: () => number | undefined,
  ) {}

  /** Take one use of a grant that covers this call. One synchronous step, so two calls cannot both take the last one. */
  take(action: string, entry: EntryRef, body: Record<string, unknown>, rungs: string): boolean {
    const grant = action === PUT_IMAGE_ACTION ? this.covering(keyOf(entry, body), rungs) : undefined;
    if (grant === undefined) {
      return false;
    }
    grant.left -= 1;
    return true;
  }

  private covering(key: string, rungs: string): ImageGrant | undefined {
    const grant = this.held.get(key);
    return grant !== undefined && grant.rungs === rungs && this.live(grant) ? grant : undefined;
  }

  /** The third button for this call, or nothing: only for an image, on the MCP door, off a bridge, with a ladder to bind it to. */
  offer(call: OfferedCall): WiderAllow | undefined {
    const { grant, body, rungs = '' } = call;
    if (!isLocalImage(call) || rungs === '') {
      return undefined;
    }
    const given: ImageGrant = { at: this.now(), rungs, left: IMAGE_GRANT_USES };
    const offer: WiderAllow = { button: ALLOW_IMAGES_BUTTON, tail: tailOf(body), chosen: false, keep: () => (offer.chosen ? this.keep(keyOf(grant, body), given) : undefined) };
    return offer;
  }

  private keep(key: string, given: ImageGrant): void {
    for (const [old, grant] of this.held) {
      if (!this.live(grant)) {
        this.held.delete(old);
      }
    }
    this.held.set(key, given);
  }

  /** Expired, used up, forgotten, or dated in a future this machine's clock no longer has: all of them cover nothing. */
  private live(grant: ImageGrant): boolean {
    const age = this.now() - grant.at;
    return grant.left > 0 && age >= 0 && age < ASK_WINDOW_MS && !this.forgotten(grant);
  }

  private forgotten(grant: ImageGrant): boolean {
    const at = this.forgottenAt();
    return at !== undefined && grant.at <= at;
  }
}

/** The sentence of the third button. The body was validated before the dialog, so these are a checked session name, the entry's own address and a number. */
function tailOf(body: Record<string, unknown>): string {
  return (
    `"${ALLOW_IMAGES_BUTTON}" also covers up to ${IMAGE_GRANT_USES} more images from any agent on this machine for the session name ` +
    `"${String(body.session)}" on ${String(body.destination)}, port ${String(body.port)}, for up to ${ASK_WINDOW_MS / 3_600_000} hours, until this window closes ` +
    'or you run "Forget Agent Consents on This Machine". It covers nothing else of this entry. '
  );
}
