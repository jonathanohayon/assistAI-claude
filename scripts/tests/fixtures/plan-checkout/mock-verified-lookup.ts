// Test double for @/lib/api/verified-lookup: the mock accounts are verified
// (the verified gate itself is scripts/tests/verified-gate-routes.test.ts's).
export async function loadEmailVerified(): Promise<boolean> {
  return true;
}
