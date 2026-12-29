// Test double for @/auth (./hooks.mjs).
type Ambient = { session: { user: { id: string } } | null; reads: string[] };
const ambient = (globalThis as unknown as { __ccAmbient: Ambient }).__ccAmbient;

export async function auth() {
  ambient.reads.push("auth");
  return ambient.session;
}
async function refused(): Promise<never> {
  throw new Error("not available in this test");
}
export const signIn = refused;
export const signOut = refused;
export const unstable_update = refused;
export const handlers = {};
