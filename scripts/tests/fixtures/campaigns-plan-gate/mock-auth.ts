// Test double for @/auth: the session is whatever the test put in
// globalThis.__campgateSession (null = signed out).
type MockSession = { user: { id: string; email?: string } } | null;
const g = globalThis as { __campgateSession?: MockSession };
export async function auth(): Promise<MockSession> {
  return g.__campgateSession ?? null;
}
export const handlers = {};
export async function signIn(): Promise<never> {
  throw new Error("signIn is not available in tests");
}
// A test that signs out on purpose gives its handler (globalThis.__campgateSignOut); without one it stays an error.
const o = globalThis as { __campgateSignOut?: () => void };
export async function signOut(): Promise<void> {
  if (o.__campgateSignOut) return o.__campgateSignOut();
  throw new Error("signOut is not available in tests");
}
// Auth.js's server-side session update: hands the payload to the test's
// handler (globalThis.__campgateUpdate), which drives the real jwt callback
// on the token it holds. No handler = no session to update (null).
const u = globalThis as { __campgateUpdate?: (data: unknown) => Promise<unknown> };
export async function unstable_update(data: unknown): Promise<unknown> {
  return u.__campgateUpdate ? u.__campgateUpdate(data) : null;
}
