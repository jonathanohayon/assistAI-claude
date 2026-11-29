// Test double for next/headers (scripts/tests/site3-auth-db.test.ts): headers()
// is the request the test is driving (globalThis.__site3Headers); outside one
// it throws, like the real one outside a request scope.
const g = globalThis as { __site3Headers?: Headers };

export async function headers(): Promise<Headers> {
  if (!g.__site3Headers) throw new Error("headers() called outside a request (test double)");
  return g.__site3Headers;
}

export async function cookies() {
  const jar = new Map<string, string>();
  return {
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
  };
}
