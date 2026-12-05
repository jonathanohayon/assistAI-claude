// Test double for @/auth (scripts/tests/delete-account-numbers-db.test.ts):
// the session is whatever the test put in globalThis.__delacctSession (null =
// signed out); signOut RECORDS its call (the delete-account route signs the
// deleted account out) instead of touching a cookie.
type MockSession = { user: { id: string; email?: string } } | null;
const g = globalThis as { __delacctSession?: MockSession; __delacctSignOuts?: number };
export async function auth(): Promise<MockSession> {
  return g.__delacctSession ?? null;
}
export const handlers = {};
export async function signIn(): Promise<never> {
  throw new Error("signIn is not available in tests");
}
export async function signOut(): Promise<void> {
  g.__delacctSignOuts = (g.__delacctSignOuts ?? 0) + 1;
  g.__delacctSession = null;
}
export async function unstable_update(): Promise<null> {
  return null;
}
