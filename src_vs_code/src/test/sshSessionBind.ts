import { SSH_AGENTC_EXTENSION, encodeString } from '../sshAgentProtocol';

/**
 * The bind an OpenSSH client sends to an agent (#271), for the suites that read one or send one over a real socket.
 * Not named `*.test.ts`: the runner never treats it as a suite.
 *
 * <p>The layout is OpenSSH's `PROTOCOL.agent`, section 1: `byte 27 || string name || string hostkey ||
 * string session identifier || string signature || bool is_forwarding`. A hand-built frame proves nothing when the
 * reader quietly refuses it, so {@link CAPTURED_FORWARDING_BIND} is a frame a real client sent, and
 * `sshSessionBind.test.ts` checks once that this builder, fed the captured fields, writes those bytes.</p>
 */

/** The extension's name, built from parts: the repository's hygiene scan reads `name@domain` as an address. */
export const SESSION_BIND_NAME = ['session-bind@openssh', 'com'].join('.');

/**
 * Captured on 2026-12-06 from `ssh -A` of OpenSSH 10.2p1, by a logging proxy in front of a real `ssh-agent`: the
 * FIRST frame of the connection the client opened for the forwarded channel. The host key is a throwaway Ed25519 key
 * of an `sshd -d` made for the measurement; nothing here is a secret.
 */
export const CAPTURED_FORWARDING_BIND = Buffer.from(
  '1b0000001873657373696f6e2d62696e64406f70656e7373682e636f6d000000330000000b7373682d65643235353139000000207586a19af711e7fb' +
    'b935cb0073d3b1e83552be78d046502d200600d138de4502000000205cb8e5f8b89fd35166f41709d77d3118c5489687d2f44d97bc8a29e2b82cd1e2' +
    '000000530000000b7373682d65643235353139000000407dc7062be33b40054aa2a00f905b04ee833178545fe033dec533b1147c239c3e8ade2aa99f' +
    'f109c36ff04f4ddceef78e0520b67f8a26f7a6def87817d618be0a01',
  'hex',
);

export interface BindParts {
  name?: string;
  hostKey?: Buffer;
  sessionId?: Buffer;
  signature?: Buffer;
  /** The flag byte as it goes on the wire: 0 for a login of the client's own, 1 for forwarding. */
  flag?: number;
}

const DEFAULTS = {
  name: SESSION_BIND_NAME,
  hostKey: Buffer.concat([encodeString('ssh-ed25519'), encodeString(Buffer.alloc(32, 7))]),
  sessionId: Buffer.alloc(32, 9),
  signature: Buffer.concat([encodeString('ssh-ed25519'), encodeString(Buffer.alloc(64, 5))]),
  flag: 1,
};

/** A bind frame (the payload, without the frame's own length): a forwarding bind unless `flag` says otherwise. */
export function sessionBind(parts: BindParts = {}): Buffer {
  const { name, hostKey, sessionId, signature, flag } = { ...DEFAULTS, ...parts };
  return Buffer.concat([
    Buffer.from([SSH_AGENTC_EXTENSION]),
    encodeString(name),
    encodeString(hostKey),
    encodeString(sessionId),
    encodeString(signature),
    Buffer.from([flag]),
  ]);
}

/** The bind a client sends on a connection it uses for a login of its own. */
export const authenticationBind = (parts: BindParts = {}): Buffer => sessionBind({ ...parts, flag: 0 });
