// Test double for next/headers (./hooks.mjs).
type Ambient = { headers: Record<string, string>; reads: string[] };
const ambient = (globalThis as unknown as { __ccAmbient: Ambient }).__ccAmbient;

export async function headers() {
  ambient.reads.push("headers");
  return new Headers(ambient.headers);
}
export async function cookies() {
  ambient.reads.push("cookies");
  return { get: () => undefined, getAll: () => [], has: () => false };
}
