// Test double for the `ws` package: counts every connection attempt in
// globalThis.__wsAttempts and throws (nothing leaves the process).
const g = globalThis as { __wsAttempts?: number };
export default class MockWebSocket {
  constructor(url: string) {
    g.__wsAttempts = (g.__wsAttempts ?? 0) + 1;
    throw new Error(`test: no WebSocket (${url})`);
  }
}
export { MockWebSocket as WebSocket };
