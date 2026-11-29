// Fake "next/headers" for site-render-harness.ts: the request headers are the
// ones the test last set. Mock values only.
let current = new Headers();

export function setRequestHeaders(init: Record<string, string>) {
  current = new Headers(init);
}

export async function headers(): Promise<Headers> {
  return new Headers(current);
}
