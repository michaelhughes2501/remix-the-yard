// Sign-in through Neon Auth (Managed Better Auth) on the The_yard Neon project.
// The browser signs in with the @neon/auth client and sends the short-lived
// JWT it gets as `Authorization: Bearer <jwt>`. The server checks the JWT's
// signature against Neon Auth's public keys (JWKS) and its issuer, then uses
// the token's subject as the member's id in the users table.
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export type NeonAuthConfig = { baseUrl: string; jwksUrl: string };
export type NeonAuthClaims = { id: string; email: string | null; name: string | null };

/** Reads NEON_AUTH_BASE_URL (and optional NEON_AUTH_JWKS_URL). Returns null when sign-in isn't on Neon Auth. */
export function neonAuthConfig(env: NodeJS.ProcessEnv): NeonAuthConfig | null {
  // Plain name wins (Render / local); REMIXYARD_* is Vercel's prefixed Neon name.
  const baseUrl = (env.NEON_AUTH_BASE_URL || env.REMIXYARD_NEON_AUTH_BASE_URL || "").trim().replace(/\/+$/, "");
  if (!baseUrl) return null;
  const jwksUrl = (env.NEON_AUTH_JWKS_URL || "").trim() || `${baseUrl}/.well-known/jwks.json`;
  return { baseUrl, jwksUrl };
}

export function createTokenVerifier(config: NeonAuthConfig, keys?: JWTVerifyGetKey) {
  const jwks = keys ?? createRemoteJWKSet(new URL(config.jwksUrl));
  const issuer = new URL(config.baseUrl).origin;
  return async function verifyToken(token: string): Promise<NeonAuthClaims> {
    const { payload } = await jwtVerify(token, jwks, { issuer });
    if (!payload.sub) throw new Error("Token has no subject.");
    return {
      id: payload.sub,
      email: typeof payload.email === "string" ? payload.email : null,
      name: typeof payload.name === "string" ? payload.name : null,
    };
  };
}

/** A username for a new member: letters, digits and underscores from their name or email. */
export function baseUsername(claims: NeonAuthClaims): string {
  const source = claims.name || (claims.email ? claims.email.split("@")[0] : "") || "member";
  const clean = source.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 20);
  return clean || "member";
}
