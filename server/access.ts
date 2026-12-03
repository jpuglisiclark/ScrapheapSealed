/**
 * Cloudflare Access sign-in.
 *
 * When the site sits behind a Cloudflare Access application, every request that
 * reaches us carries a JWT signed by Cloudflare (in the `Cf-Access-Jwt-Assertion`
 * header, and the `CF_Authorization` cookie). We verify that signature against the
 * team's published keys and check its audience, issuer and expiry before trusting
 * the email inside. Requests without a valid token are treated as signed out, so a
 * device that reaches the server directly (not through Cloudflare) can't pose as
 * anyone.
 */
import crypto from 'node:crypto';
import type { Request } from 'express';

/** Returns the verified email of whoever made the request, or null. */
export type Authenticator = (req: Request) => Promise<string | null>;

interface Jwk {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
}

export interface AccessOptions {
  /** e.g. "yourteam.cloudflareaccess.com" */
  teamDomain: string;
  /** The application's "Application Audience (AUD) Tag" */
  audience: string;
  /** For tests: where the signing keys come from. */
  fetchKeys?: () => Promise<Jwk[]>;
  /** For tests: the current time in seconds. */
  now?: () => number;
}

const b64json = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

function tokenFrom(req: Request): string | null {
  const header = req.header('cf-access-jwt-assertion');
  if (header) return header;
  const cookie = req.header('cookie') ?? '';
  const m = cookie.match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

export function cloudflareAccess({ teamDomain, audience, fetchKeys, now = () => Date.now() / 1000 }: AccessOptions): Authenticator {
  const domain = teamDomain.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const issuer = `https://${domain}`;
  const loadKeys =
    fetchKeys ??
    (async () => {
      const res = await fetch(`${issuer}/cdn-cgi/access/certs`);
      if (!res.ok) throw new Error(`Couldn't load Cloudflare Access keys (${res.status})`);
      return ((await res.json()) as { keys: Jwk[] }).keys;
    });

  let keys: { at: number; byKid: Map<string, crypto.KeyObject> } | null = null;
  async function keyFor(kid: string): Promise<crypto.KeyObject | null> {
    const age = keys ? now() - keys.at : Infinity;
    // Refetch hourly, and early when an unknown key id shows up (keys rotate) — but at
    // most once a minute, so made-up key ids can't make us hammer Cloudflare.
    if (age > 3600 || (!keys!.byKid.has(kid) && age > 60)) {
      const list = await loadKeys();
      keys = { at: now(), byKid: new Map(list.map((k) => [k.kid, crypto.createPublicKey({ key: k as unknown as crypto.JsonWebKey, format: "jwk" })])) };
    }
    return keys!.byKid.get(kid) ?? null;
  }

  return async (req) => {
    const token = tokenFrom(req);
    if (!token) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    try {
      const header = b64json(parts[0]);
      const claims = b64json(parts[1]);
      if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
      const key = await keyFor(header.kid);
      if (!key) return null;
      const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
      if (!ok) return null;
      const aud: string[] = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      const t = now();
      const skew = 60;
      if (!aud.includes(audience)) return null;
      if (claims.iss !== issuer) return null;
      if (typeof claims.exp !== 'number' || claims.exp < t - skew) return null;
      if (typeof claims.nbf === 'number' && claims.nbf > t + skew) return null;
      if (typeof claims.email !== 'string' || !claims.email.includes('@')) return null;
      return claims.email.trim().toLowerCase();
    } catch {
      return null;
    }
  };
}
