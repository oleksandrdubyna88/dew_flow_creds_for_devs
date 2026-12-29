/**
 * The one script that stores an image on a host, and what its end means (#515). Pure and free of `vscode`.
 *
 * <p>The remote command is the constant {@link PUT_IMAGE_COMMAND}. The script goes WHOLE over ssh's stdin, image included, so no byte of the image
 * is in an argv, which other accounts of a machine can read. Four values are put into it, each made or checked here: a random name, a format of
 * four, a number and base64. No text of a caller's reaches the shell.</p>
 *
 * <p>The folder is `~/.coai-images`: a symlink, or a folder of somebody else, is refused, and the script works inside it by relative names. An
 * image is written under a `.part` name that must not exist, its size is compared, and only then it gets its name. Before each new image, regular
 * files of OUR names that are a day old go; nothing else in the folder is touched.</p>
 *
 * <p>The answer is a checked path or a fixed sentence. Nothing the host or ssh wrote is passed on.</p>
 */

import { randomBytes } from 'node:crypto';
import type { ExecResponseBody, PutImageResponseBody } from './brokerProtocol';
import { IMAGE_FORMATS, ImageFormat, PutImageRequest, isImageFormat, isImageOf } from './putImageRequest';

export const PUT_IMAGE_COMMAND = '/bin/sh';

/** The longest one transfer may take: 4 MiB of base64 on a slow line. */
export const PUT_IMAGE_TIMEOUT_MS = 120_000;

export const IMAGE_FOLDER = '.coai-images';

const NAME = /^[0-9a-f]{32}$/u;

/** A new random name: 32 hex digits. */
export const imageName = (): string => randomBytes(16).toString('hex');

const OURS = [...IMAGE_FORMATS, 'part'].map((ending) => `-name '${'[0-9a-f]'.repeat(32)}.${ending}'`).join(' -o ');

const STORED = 'coai-image-stored ';
const FAILED = 'coai-image-failed ';

/** The whole script. Throws for a name, a format or bytes that are not the checked kind: no hand-built request reaches a shell. */
export function storeScript(image: Pick<PutImageRequest, 'format' | 'bytes'>, name: string): string {
  const { format, bytes } = image;
  if (!NAME.test(name) || !isImageFormat(format) || !isImageOf(format, bytes)) {
    throw new Error('An image is stored only under a random name and a known format.');
  }
  return `umask 077
LC_ALL=C; export LC_ALL
part=${name}.part; file=${name}.${format}
no() { echo "${FAILED}$1"; exit 1; }
cd -P -- "\${HOME:?}" || no home
[ ! -L ${IMAGE_FOLDER} ] || no folder
[ -d ${IMAGE_FOLDER} ] || mkdir -m 700 ${IMAGE_FOLDER} || no folder
home=$(pwd -P)
cd -P ./${IMAGE_FOLDER} || no folder
here=$(pwd -P)
[ "$here" = "\${home%/}/${IMAGE_FOLDER}" ] || no folder
me=$(id -u)
[ -n "$(find . ! -name . -prune -o -user "$me" -print)" ] || no owner
case $here in *[!A-Za-z0-9/._@+-]*) no path;; esac
chmod 700 . || no folder
find . ! -name . -prune -type f -user "$me" -links 1 -mtime +0 \\( ${OURS} \\) -exec rm -f -- {} +
trap 'rm -f -- "$part"' EXIT
trap 'exit 1' HUP INT TERM
set -C
base64 -d > "$part" <<'COAI_IMAGE_END' || no decode
${bytes.toString('base64').replace(/.{76}/gu, '$&\n')}
COAI_IMAGE_END
[ "$(($(wc -c < "$part")))" -eq ${bytes.length} ] || no size
chmod 600 "$part" || no folder
[ ! -e "$file" ] && mv -- "$part" "$file" || no name
echo "${STORED}$here/$file"
`;
}

/** The class of a path that is answered: absolute, letters, digits and `/ . _ @ + -` only, so no control character and no space. */
const PATH = /^\/[A-Za-z0-9/._@+-]{1,1023}$/u;

/** Whether `path` is the file that was asked for, in the folder it belongs in. */
const isOurFile = (path: string, name: string, format: ImageFormat): boolean =>
  PATH.test(path) && !path.split('/').includes('..') && path.endsWith(`/${IMAGE_FOLDER}/${name}.${format}`);

/** What follows `word` on the lines that start with it: a startup file of the host may print lines of its own before and after. */
const linesAfter = (stdout: string, word: string): string[] =>
  stdout.split('\n').filter((line) => line.startsWith(word)).map((line) => line.slice(word.length).trimEnd());

const FOLDER = `The folder ~/${IMAGE_FOLDER} on the host is not a private folder of that user (a link, a file or somebody else's), so nothing was stored.`;

/** What the script itself said stopped it. A word it does not have reads as "not confirmed". */
const REASONS: ReadonlyMap<string, string> = new Map([
  ['home', 'The home folder on the host could not be opened, so nothing was stored.'],
  ['folder', FOLDER],
  ['owner', FOLDER],
  ['path', 'The home folder on the host has a character in its path that cannot be pasted safely, so nothing was stored.'],
  ['decode', 'The host could not write the image (no space, or no base64 program), so nothing was stored.'],
  ['size', 'The image did not arrive whole, so it was not kept.'],
]);

/** The script can end after the file has its name and before it says so. */
const NOT_CONFIRMED = 'The host did not confirm that it stored the image; the image may or may not be stored.';
export const IMAGE_NO_ANSWER_SENTENCE = 'No answer in time; the image may or may not be stored.';
export const IMAGE_NO_CONNECTION_SENTENCE = 'ssh could not connect or authenticate, or the connection was lost; the image was not confirmed as stored.';

export type StoreOutcome = { readonly stored: true; readonly path: string } | { readonly stored: false; readonly error: string };

/** What became of the image `name`, from how the one ssh ended. */
export function storeOutcome(run: ExecResponseBody, name: string, format: ImageFormat): StoreOutcome {
  if (run.timedOut) {
    return { stored: false, error: IMAGE_NO_ANSWER_SENTENCE };
  }
  const path = run.exitCode === 0 ? linesAfter(run.stdout, STORED).find((one) => isOurFile(one, name, format)) : undefined;
  return path === undefined ? { stored: false, error: whyNot(run) } : { stored: true, path };
}

const whyNot = ({ exitCode, stdout }: ExecResponseBody): string => (exitCode === 255 ? IMAGE_NO_CONNECTION_SENTENCE : saidWhy(stdout));

const saidWhy = (stdout: string): string => linesAfter(stdout, FAILED).map((word) => REASONS.get(word)).find((said) => said !== undefined) ?? NOT_CONFIRMED;

/** The answer of a stored image: what the caller sent about the place, and the file. */
export function putImageAnswer(request: PutImageRequest, path: string): PutImageResponseBody {
  const { session, destination, port, bytes } = request;
  return { stored: true, session, destination, port, path, bytes: bytes.length };
}
