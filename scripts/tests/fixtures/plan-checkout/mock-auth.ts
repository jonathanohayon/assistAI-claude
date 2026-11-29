// Test double for @/auth: the session is whatever the test put in the shared state.
import { state } from "./state";
export async function auth() {
  return state().session;
}
export const handlers = {};
export async function signIn(): Promise<never> {
  throw new Error("signIn is not available in tests");
}
export async function signOut(): Promise<never> {
  throw new Error("signOut is not available in tests");
}
