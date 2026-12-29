import type { ExecResponseBody } from './brokerProtocol';
import { PUT_IMAGE_ACTION, PutImageParse, PutImageRequest, putImageOf, putImageSummary, wrongServer } from './putImageRequest';
import { PUT_IMAGE_COMMAND, PUT_IMAGE_TIMEOUT_MS, imageName, putImageAnswer, storeOutcome, storeScript } from './sshPutImage';
import { SshUseDeps, entityFor, execOverSsh, fail, inExecSlot } from './sshUseActions';
import type { EntityMetadata } from './types';
import type { CallTarget, UseAction, UseActionContext, UseActionResult } from './useActions';

/**
 * `creds_put_image` (#515): one image stored in `~/.coai-images` on the host of an SSH entry, over the ssh road every other action uses.
 *
 * <p>Its own action, so an older window refuses it. The address the caller named is compared with the LIVE entry before the dialog, and again
 * with the very object that is handed to ssh: the dialog can stand for minutes, and the entry may be edited meanwhile.</p>
 */
export function sshPutImageAction(deps: SshUseDeps): UseAction {
  /** The call in `body`, for an entry that is the server it names. An entry that is gone is `run`'s to say. */
  const checked = (body: unknown, entity: EntityMetadata | undefined): PutImageParse => {
    const parsed = putImageOf(body);
    const wrong = parsed.ok && entity !== undefined ? wrongServer(entity, parsed.request) : undefined;
    return wrong === undefined ? parsed : { ok: false, error: wrong };
  };
  return {
    kind: 'ssh',
    action: PUT_IMAGE_ACTION,
    mutatesSecrets: false,
    asksAfterConsent: false,
    verb: 'store an image on',
    describeOutcome: () => 'stored',
    validate(body, target: CallTarget) {
      const call = checked(body, entityFor(deps, target));
      return call.ok ? { ok: true } : { ok: false, message: call.error };
    },
    summarize(body) {
      const call = putImageOf(body);
      return call.ok ? putImageSummary(call.request) : '';
    },
    async run(ctx, body): Promise<UseActionResult> {
      const entity = entityFor(deps, ctx);
      if (entity === undefined) {
        return fail('not_found', `"${ctx.entityName}" no longer exists in the vault.`);
      }
      const call = checked(body, entity);
      return call.ok ? inExecSlot(deps, ctx, entity, () => storeOverSsh(deps, ctx, entity, call.request)) : fail('invalid_request', call.error);
    },
  };
}

/** The one transfer, and its answer. A road that never ran ssh answers its own refusal. */
async function storeOverSsh(deps: SshUseDeps, ctx: UseActionContext, entity: EntityMetadata, request: PutImageRequest): Promise<UseActionResult> {
  const name = imageName();
  const ran = await execOverSsh(deps)(ctx, {
    ssh: entity,
    // `wrongServer` refused an entry with a jump host: this call never has one.
    jump: () => ({ ok: true, value: undefined }),
    remoteCommand: PUT_IMAGE_COMMAND,
    stdin: storeScript(request, name),
    timeoutMs: PUT_IMAGE_TIMEOUT_MS,
    ownAgentOnly: false,
    noTty: true,
    noForwarding: true,
  });
  if (ran.status !== 200) {
    return ran;
  }
  const outcome = storeOutcome(ran.body as ExecResponseBody, name, request.format);
  return outcome.stored ? { status: 200, body: putImageAnswer(request, outcome.path) } : fail('internal', outcome.error);
}
