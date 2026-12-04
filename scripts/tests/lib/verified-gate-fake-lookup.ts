// Stands in for lib/api/verified-lookup.ts under
// scripts/tests/verified-gate-routes.test.ts: verified = the id is in
// globalThis.__vgVerified; every id asked is recorded in __vgAsked.
const g = globalThis as { __vgVerified?: Set<string>; __vgAsked?: string[] };

export async function loadEmailVerified(userId: string): Promise<boolean> {
  (g.__vgAsked ??= []).push(userId);
  return g.__vgVerified?.has(userId) ?? false;
}
