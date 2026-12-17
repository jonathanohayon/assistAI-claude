// Stands in for auth.ts under scripts/tests/lib/owner-readers-harness.ts: the
// session is the harness state's (owner or admin; null = signed out).
import { state } from "./owner-readers-harness";

export const auth = async () => {
  const s = state().session;
  return s ? { user: { id: s.id, email: "owner@example.com" }, expires: "2099-01-01T00:00:00.000Z" } : null;
};
export const signIn = async () => undefined;
export const signOut = async () => undefined;
export const unstable_update = async () => null;
const refuse = async () => new Response(null, { status: 404 });
export const handlers = { GET: refuse, POST: refuse };
