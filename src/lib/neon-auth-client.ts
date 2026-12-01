// Browser side of Neon Auth (Managed Better Auth) for The Yard.
// Set VITE_NEON_AUTH_URL to the project's Neon Auth URL to turn it on. Without
// it, the app keeps the older username and password sign-in (local runs, tests).
import { createAuthClient } from '@neon/auth';
import { SupabaseAuthAdapter } from '@neon/auth/vanilla/adapters';

const authUrl = (import.meta.env.VITE_NEON_AUTH_URL || '').trim();

export const NEON_AUTH_ENABLED = Boolean(authUrl);

export const neonAuth = NEON_AUTH_ENABLED ? createAuthClient(authUrl, { adapter: SupabaseAuthAdapter() }) : null;

function unwrap(result: { data?: unknown; error?: any }): void {
  if (result?.error) throw new Error(result.error.message || 'Sign-in failed. Please try again.');
}

/** The current short-lived sign-in token (a JWT), refreshed by the client as needed. */
export async function currentToken(): Promise<string | null> {
  if (!neonAuth) return null;
  const { data } = await neonAuth.getSession();
  return data?.session?.access_token || null;
}

export async function signIn(email: string, password: string): Promise<string> {
  unwrap(await neonAuth!.signInWithPassword({ email, password }));
  const token = await currentToken();
  if (!token) throw new Error('Signed in, but no session came back. Please try again.');
  return token;
}

export async function signUp(email: string, password: string, name: string): Promise<string> {
  unwrap(await neonAuth!.signUp({ email, password, options: { data: { name } } }));
  return (await currentToken()) || signIn(email, password);
}

export async function signOut(): Promise<void> {
  await neonAuth?.signOut();
}

export async function requestPasswordReset(email: string): Promise<void> {
  unwrap(await neonAuth!.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/?reset=1` }));
}

export async function resetPassword(token: string, newPassword: string): Promise<void> {
  const client: any = neonAuth?.getBetterAuthInstance?.();
  if (!client?.resetPassword) throw new Error('Password reset is not available right now.');
  const result = await client.resetPassword({ newPassword, token });
  if (result?.error) throw new Error(result.error.message || 'Could not reset the password.');
}
