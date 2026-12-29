/**
 * What a call of `creds_put_image` may ask for (#515): one image, for a tmux session on the server the caller names. Pure and free of `vscode`.
 *
 * <p>Everything here is checked before the person is asked anything, and again on the entry that is handed to ssh. The caller gives no path and
 * no command. `destination` and `port` are not used to connect: they are compared with the entry's own, so an image never lands on a server
 * other than the one the caller believes it is on.</p>
 */

import { DEFAULT_SSH_PORT } from './sshCommand';
import { SESSION_BAD_NAME_SENTENCE, isSessionName } from './sshSessionCommand';
import type { EntityMetadata } from './types';

/** The action's name, in the route, the registry and the switch table. */
export const PUT_IMAGE_ACTION = 'putImage';

/** The formats that are stored, by the ending their file gets. */
export const IMAGE_FORMATS = ['png', 'jpg', 'gif', 'webp'] as const;
export type ImageFormat = (typeof IMAGE_FORMATS)[number];

/** The largest image: 3 MiB, which is 4 MiB of base64. */
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

/** The longest base64 of an image in the limit. */
const MAX_IMAGE_CHARS = 4 * Math.ceil(MAX_IMAGE_BYTES / 3);

/** The body limit of THIS route only: the longest base64, and 16 KiB for the entry, the session, the address and the caller's label. */
export const MAX_PUT_IMAGE_BODY_BYTES = MAX_IMAGE_CHARS + 16 * 1024;

/** A checked call. */
export interface PutImageRequest {
  readonly session: string;
  readonly destination: string;
  readonly port: number;
  readonly format: ImageFormat;
  readonly bytes: Buffer;
}

export type PutImageParse = { readonly ok: true; readonly request: PutImageRequest } | { readonly ok: false; readonly error: string };

export const IMAGE_BAD_ADDRESS_SENTENCE = 
  'destination must be "user@host" from the user and host creds_list gives (the host alone when the entry has no user), and port must be a number from 1 to 65535.';
export const IMAGE_BAD_FORMAT_SENTENCE = `format must be one of: ${IMAGE_FORMATS.join(', ')}.`;
export const IMAGE_BAD_DATA_SENTENCE = `data must be the plain base64 of an image of at most ${MAX_IMAGE_BYTES} bytes (3 MiB).`;
export const IMAGE_NOT_THAT_FORMAT_SENTENCE = 'data is not an image of that format: its first bytes say otherwise.';

const ascii = (bytes: Buffer, from: number, to: number): string => bytes.toString('latin1', from, to);

/** The signature of each format: the file's own first bytes decide, never what the caller calls it. */
const SIGNATURES: Readonly<Record<ImageFormat, (bytes: Buffer) => boolean>> = {
  png: (bytes) => ascii(bytes, 0, 8) === '\x89PNG\r\n\x1a\n',
  jpg: (bytes) => ascii(bytes, 0, 3) === '\xff\xd8\xff',
  gif: (bytes) => /^GIF8[79]a$/u.test(ascii(bytes, 0, 6)),
  webp: (bytes) => ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP',
};

export const isImageFormat = (value: unknown): value is ImageFormat => IMAGE_FORMATS.some((format) => format === value);

/** Whether these bytes may be stored under this format: they begin as it does, and are in the limit. */
export const isImageOf = (format: ImageFormat, bytes: Buffer): boolean => bytes.length <= MAX_IMAGE_BYTES && SIGNATURES[format](bytes);

const isPort = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 65_535;

/** The bytes of canonical base64, or nothing: text that does not encode back to itself carries something that is not the image. */
function decoded(data: unknown): Buffer | undefined {
  if (typeof data !== 'string' || data.length > MAX_IMAGE_CHARS) {
    return undefined;
  }
  const bytes = Buffer.from(data, 'base64');
  return bytes.toString('base64') === data ? bytes : undefined;
}

const fieldsOf = (body: unknown): Record<string, unknown> => (typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {});

/** The call in `body`, from any JSON the client sent, or the first thing wrong with it. No sentence repeats what the client sent. */
export function putImageOf(body: unknown): PutImageParse {
  const fields = fieldsOf(body);
  const place = placeOf(fields);
  if (!place.ok) {
    return place;
  }
  const image = imageOf(fields.format, fields.data);
  return image.ok ? { ok: true, request: { ...place.place, format: image.format, bytes: image.bytes } } : image;
}

type Place = Pick<PutImageRequest, 'session' | 'destination' | 'port'>;

function placeOf({ session, destination, port }: Record<string, unknown>): { ok: true; place: Place } | { ok: false; error: string } {
  if (!isSessionName(session)) {
    return { ok: false, error: SESSION_BAD_NAME_SENTENCE };
  }
  return typeof destination === 'string' && isPort(port) ? { ok: true, place: { session, destination, port } } : { ok: false, error: IMAGE_BAD_ADDRESS_SENTENCE };
}

function imageOf(format: unknown, data: unknown): { ok: true; format: ImageFormat; bytes: Buffer } | { ok: false; error: string } {
  if (!isImageFormat(format)) {
    return { ok: false, error: IMAGE_BAD_FORMAT_SENTENCE };
  }
  const bytes = decoded(data);
  if (bytes === undefined) {
    return { ok: false, error: IMAGE_BAD_DATA_SENTENCE };
  }
  return isImageOf(format, bytes) ? { ok: true, format, bytes } : { ok: false, error: IMAGE_NOT_THAT_FORMAT_SENTENCE };
}

export const IMAGE_BEHIND_JUMP_SENTENCE =
  'This entry connects through a jump host, and creds_put_image cannot check which server that reaches. Nothing was sent.';
export const IMAGE_OTHER_SERVER_SENTENCE = 'This entry connects to another server than the destination and port you gave. Nothing was sent.';

/**
 * Why this entry is not the server the caller named, or nothing when it is.
 *
 * <p>An entry behind a jump host is refused: the caller has no way to name one, and the same address behind another jump host is another server.</p>
 */
export function wrongServer(entity: EntityMetadata, request: Pick<PutImageRequest, 'destination' | 'port'>): string | undefined {
  if (entity.jumpHostEntityId) {
    return IMAGE_BEHIND_JUMP_SENTENCE;
  }
  return addressOf(entity) === request.destination && portOf(entity) === request.port ? undefined : IMAGE_OTHER_SERVER_SENTENCE;
}

const addressOf = ({ user, host }: EntityMetadata): string | undefined => (user ? `${user}@${host}` : host);
const portOf = ({ port }: EntityMetadata): number => port ?? DEFAULT_SSH_PORT;

/** The one line of the dialog and of the journal: what is stored, for which session and where. Never the bytes. */
export function putImageSummary(request: PutImageRequest): string {
  const { session, destination, port, format, bytes } = request;
  return `store one ${format} image (${Math.ceil(bytes.length / 1024)} KB) in ~/.coai-images on ${destination}, port ${port}, for the tmux session "${session}"; nothing else is run there`;
}
