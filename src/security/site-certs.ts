// Certificate details for Site information. Each web session's certificate verifier passes
// Chromium's own verdict straight through (callback(-3): "use the result Chromium computed") and
// only notes what it saw, in memory, so the padlock can show who issued a site's certificate.
// Jape never accepts a certificate Chromium rejected, or the other way round.

import type { SiteCertificate } from './permissions-kinds';

const MAX_ENTRIES = 500;
/** Chromium's verdict: keep it. */
export const USE_CHROMIUM_VERDICT = -3;

export interface CertLike {
  subjectName?: string;
  issuerName?: string;
  validStart?: number;
  validExpiry?: number;
  fingerprint?: string;
}
export interface VerifyRequestLike {
  hostname?: string;
  certificate?: CertLike;
  verificationResult?: string;
  errorCode?: number;
}

const HOST_RE = /^[a-z0-9.\-:[\]]{1,255}$/;
export const cleanHost = (host: unknown): string | null => {
  if (typeof host !== 'string') return null;
  const h = host.trim().toLowerCase();
  return HOST_RE.test(h) ? h : null;
};
const text = (v: unknown, max = 500) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function createCertCache(now: () => number = Date.now) {
  const entries = new Map<string, SiteCertificate>(); // `${partition}\n${host}`, oldest first

  function record(partition: string, req: VerifyRequestLike): void {
    const host = cleanHost(req.hostname);
    if (!host || !req.certificate) return;
    const cert = req.certificate;
    const key = `${partition}\n${host}`;
    entries.delete(key);
    entries.set(key, {
      host,
      subjectName: text(cert.subjectName),
      issuerName: text(cert.issuerName),
      validStart: num(cert.validStart),
      validExpiry: num(cert.validExpiry),
      fingerprint: text(cert.fingerprint, 200),
      verified: req.errorCode === 0,
      verificationResult: text(req.verificationResult, 100),
      seenAt: now(),
    });
    while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
}

  return {
    record,
    get(partition: string, host: unknown): SiteCertificate | null {
      const h = cleanHost(host);
      return h ? (entries.get(`${partition}\n${h}`) ?? null) : null;
    },
    dropPartition(partition: string): void {
      for (const key of [...entries.keys()]) if (key.startsWith(`${partition}\n`)) entries.delete(key);
    },
    /** A verifier for one session that records and keeps Chromium's verdict, even if recording fails. */
    verifier(partition: string) {
      return (req: VerifyRequestLike, callback: (result: number) => void): void => {
        try {
          record(partition, req);
        } catch {
          // never let bookkeeping change the outcome
        }
        callback(USE_CHROMIUM_VERDICT);
      };
    },
  };
}
export type CertCache = ReturnType<typeof createCertCache>;
