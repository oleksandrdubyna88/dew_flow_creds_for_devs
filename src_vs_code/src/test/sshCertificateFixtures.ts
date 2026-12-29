/**
 * Real OpenSSH user certificates, made once by `ssh-keygen -s` (OpenSSH 10.2p1, 2026-12-06), for #279 — so the classifier is
 * proven on what `ssh-keygen` really writes, not only on the test builder's idea of a certificate (`sshCertificate.ts`).
 *
 * <p>PUBLIC material only, by the owner's decision (2026-12-06): each fixture is a throwaway key's public blob and the
 * certificate a throwaway CA signed for it. The private halves of the keys and of the CA were never committed and were
 * deleted after the run: nothing here can sign anything. Each certificate names the principal `git`, serial 1 and a
 * one-day validity of 2026-12-06 — the classifier reads none of those, so the fixture does not expire for it.</p>
 *
 * <p>Made with: `ssh-keygen -t <type> -f id` (RSA 2048, ECDSA P-256), `ssh-keygen -s ca -I "throwaway <type> certificate"
 * -n git -V 20261206:20261207 -z 1 id.pub`, the CA being an Ed25519 key. Only the base64 of each `.pub` line is kept.</p>
 */
export interface CertificateFixture {
  /** The plain public key blob the agent holds. */
  key: Buffer;
  /** The certificate blob a client names in the userauth request. */
  certificate: Buffer;
}

const fixture = (key: string, certificate: string): CertificateFixture => ({
  key: Buffer.from(key, 'base64'),
  certificate: Buffer.from(certificate, 'base64'),
});

export const ED25519_CERTIFICATE = fixture(
  'AAAAC3NzaC1lZDI1NTE5AAAAIE6CS1zJm5+1/fixcNh7dJ/Q1Fm1K5BUuIrvX1zlqs+x',
  'AAAAIHNzaC1lZDI1NTE5LWNlcnQtdjAxQG9wZW5zc2guY29tAAAAIHxNkWANwSfg58/Uz/tpxRqVkvshupXaBF8gO4IMi5p7AAAAIE6CS1zJm5+1/fixcNh7dJ/Q1Fm1K5BUuIrvX1zlqs+xAAAAAAAAAAEAAAABAAAAHXRocm93YXdheSBlZDI1NTE5IGNlcnRpZmljYXRlAAAABwAAAANnaXQAAAAAaxSXcAAAAABrFejwAAAAAAAAAIIAAAAVcGVybWl0LVgxMS1mb3J3YXJkaW5nAAAAAAAAABdwZXJtaXQtYWdlbnQtZm9yd2FyZGluZwAAAAAAAAAWcGVybWl0LXBvcnQtZm9yd2FyZGluZwAAAAAAAAAKcGVybWl0LXB0eQAAAAAAAAAOcGVybWl0LXVzZXItcmMAAAAAAAAAAAAAADMAAAALc3NoLWVkMjU1MTkAAAAgz+Cmj687+dg6sLJLbXorLWoFuUw3CbfQTug8cR7yKtQAAABTAAAAC3NzaC1lZDI1NTE5AAAAQGb8gygbYvQC4HTYPNmX6cDcGsNc8wcWAali+gHIIUPJH1g27x21Tz3DYRVmWcXZ69EmFocGzbVRAbDtRFYNlwI=',
);

export const ECDSA_P256_CERTIFICATE = fixture(
  'AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBLPkoPpW0sGtYWdlSGcTnIma8Txgk06d/FcG3sxBGIiAAHFX98PbI2FMjHmmp81U+I/GYNpd2jTwFQrPyJLgIdA=',
  'AAAAKGVjZHNhLXNoYTItbmlzdHAyNTYtY2VydC12MDFAb3BlbnNzaC5jb20AAAAg6KqMIhVgUXdr95Y1F1dw75/zdWoVgWmyTb1M6+yQEPAAAAAIbmlzdHAyNTYAAABBBLPkoPpW0sGtYWdlSGcTnIma8Txgk06d/FcG3sxBGIiAAHFX98PbI2FMjHmmp81U+I/GYNpd2jTwFQrPyJLgIdAAAAAAAAAAAQAAAAEAAAAbdGhyb3dhd2F5IGVjZHNhIGNlcnRpZmljYXRlAAAABwAAAANnaXQAAAAAaxSXcAAAAABrFejwAAAAAAAAAIIAAAAVcGVybWl0LVgxMS1mb3J3YXJkaW5nAAAAAAAAABdwZXJtaXQtYWdlbnQtZm9yd2FyZGluZwAAAAAAAAAWcGVybWl0LXBvcnQtZm9yd2FyZGluZwAAAAAAAAAKcGVybWl0LXB0eQAAAAAAAAAOcGVybWl0LXVzZXItcmMAAAAAAAAAAAAAADMAAAALc3NoLWVkMjU1MTkAAAAgz+Cmj687+dg6sLJLbXorLWoFuUw3CbfQTug8cR7yKtQAAABTAAAAC3NzaC1lZDI1NTE5AAAAQLuJ6rkIpuw7E593e6+wLbF7d4KAOiSpRA8Ei8jfbUPbZV1Ct2v7x7BEwausy+urArVq4YlZk9bTRlEaJpu3rAo=',
);

export const RSA_CERTIFICATE = fixture(
  'AAAAB3NzaC1yc2EAAAADAQABAAABAQDhOtqaEHqUlN+fWuuLdYNtSt/Q3ubfgVokU27Sz+4MvuOcyVkEju0U2JwPeHCjl+cDHu8+/YOQaFPJudRXAA866OLTMfbnLSKQ5C0pv4VQDsgC46LSbN1tu6vKa338m7Z6vRu2FMt09TB4lE0/6ppcxBQWFaFd58VqKRJ/LC4t4tifFFdSa6aZhe+v/rw5ZnTp6EtpJkPxcRW91NlLUjvJaenP4D+jz8IIAdSUFlrghJ1olUVeS/dpWSkEy6y+4otXam3eR8JQXGgz0c6dy8Af4HXIFzlWdikpzsoBENglm4x9bTdii00jG416cDQVkVijtGkkmY9c7IrXW/Va9VNF',
  'AAAAHHNzaC1yc2EtY2VydC12MDFAb3BlbnNzaC5jb20AAAAgJAiNP2La+lP3TeWSuzB8eMxSY1wgK28+GtaDStIryyIAAAADAQABAAABAQDhOtqaEHqUlN+fWuuLdYNtSt/Q3ubfgVokU27Sz+4MvuOcyVkEju0U2JwPeHCjl+cDHu8+/YOQaFPJudRXAA866OLTMfbnLSKQ5C0pv4VQDsgC46LSbN1tu6vKa338m7Z6vRu2FMt09TB4lE0/6ppcxBQWFaFd58VqKRJ/LC4t4tifFFdSa6aZhe+v/rw5ZnTp6EtpJkPxcRW91NlLUjvJaenP4D+jz8IIAdSUFlrghJ1olUVeS/dpWSkEy6y+4otXam3eR8JQXGgz0c6dy8Af4HXIFzlWdikpzsoBENglm4x9bTdii00jG416cDQVkVijtGkkmY9c7IrXW/Va9VNFAAAAAAAAAAEAAAABAAAAGXRocm93YXdheSByc2EgY2VydGlmaWNhdGUAAAAHAAAAA2dpdAAAAABrFJdwAAAAAGsV6PAAAAAAAAAAggAAABVwZXJtaXQtWDExLWZvcndhcmRpbmcAAAAAAAAAF3Blcm1pdC1hZ2VudC1mb3J3YXJkaW5nAAAAAAAAABZwZXJtaXQtcG9ydC1mb3J3YXJkaW5nAAAAAAAAAApwZXJtaXQtcHR5AAAAAAAAAA5wZXJtaXQtdXNlci1yYwAAAAAAAAAAAAAAMwAAAAtzc2gtZWQyNTUxOQAAACDP4KaPrzv52DqwsktteistagW5TDcJt9BO6DxxHvIq1AAAAFMAAAALc3NoLWVkMjU1MTkAAABAm7I9NdCQ2L5o7Hj1Jr4iCfyM0BcweBpnP3nZLeoUPcTqANut6QSW85qvXwxbbA2i/UB9XvQEg4Zn+RW6pS/KCA==',
);
