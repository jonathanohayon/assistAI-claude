// Stands in for auth.ts under scripts/tests/verified-gate-routes.test.ts: the
// session is whatever the test put in globalThis.__vgSession (null = signed out).
type MockSession = { user: { id: string; email?: string; name?: string }; expires: string } | null;
const g = globalThis as { __vgSession?: MockSession };

export const auth = async (): Promise<MockSession> => g.__vgSession ?? null;
export const signIn = async () => undefined;
export const signOut = async () => undefined;
export const unstable_update = async () => null;
const refuse = async () => new Response(null, { status: 404 });
export const handlers = { GET: refuse, POST: refuse };
