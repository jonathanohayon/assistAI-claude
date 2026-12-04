// Fake "next/headers" for site-render-harness.ts: the request headers are the
// ones the test last set. Mock values only.
let current = new Headers();

export function setRequestHeaders(init: Record<string, string>) {
  current = new Headers(init);
}

export async function headers(): Promise<Headers> {
  return new Headers(current);
}

/** The request cookies, parsed from the `cookie` header the test set. */
export async function cookies() {
  const jar = new Map<string, string>();
  for (const part of (current.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) jar.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined) };
}
