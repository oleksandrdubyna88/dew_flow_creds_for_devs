import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/** Throwaway certificates made by the `openssl` program at test time: Node cannot make one, and no private key belongs in the repository. */

export interface MadeCertificate {
  readonly key: string;
  readonly cert: string;
  readonly der: Buffer;
}

const keyless = (): string | undefined => {
  try {
    execFileSync('openssl', ['version'], { stdio: 'pipe' });
    return undefined;
  } catch {
    return 'the openssl program is not here';
  }
};

/** Why the tests that need a certificate are skipped, or false. On CI a missing `openssl` fails them instead. */
export const NO_OPENSSL: string | false = process.env.CI === undefined ? keyless() ?? false : false;

export type Certificates = (name: string, subject: string, extension: string, issuer?: string) => MadeCertificate;

/** Makes certificates in one owned folder. `issuer` is the `name` of an earlier one; without it the certificate signs itself. */
export function certificatesIn(scope: ReturnType<typeof cleanupScope>): Certificates {
  const dir = ownedDir(scope, 'certs');
  const file = (name: string): string => path.join(dir, name);
  return (name, subject, extension, issuer = name) => {
    const openssl = (...args: string[]): void => void execFileSync('openssl', args, { stdio: 'pipe' });
    fs.writeFileSync(file(`${name}.cnf`), `[req]\ndistinguished_name=dn\n[dn]\n[ext]\n${extension}\n`);
    openssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-config', file(`${name}.cnf`), '-subj', subject, '-keyout', file(`${name}.key`), '-out', file(`${name}.csr`));
    const signer = issuer === name ? ['-signkey', file(`${name}.key`)] : ['-CA', file(`${issuer}.crt`), '-CAkey', file(`${issuer}.key`), '-CAcreateserial'];
    openssl('x509', '-req', '-sha256', '-days', '2', '-in', file(`${name}.csr`), ...signer, '-extfile', file(`${name}.cnf`), '-extensions', 'ext', '-out', file(`${name}.crt`));
    const cert = fs.readFileSync(file(`${name}.crt`), 'utf8');
    return { key: fs.readFileSync(file(`${name}.key`), 'utf8'), cert, der: new X509Certificate(cert).raw };
  };
}

export const CA = 'basicConstraints=critical,CA:TRUE';
export const SERVER = (names: string): string => `basicConstraints=CA:FALSE\nsubjectAltName=${names}`;
