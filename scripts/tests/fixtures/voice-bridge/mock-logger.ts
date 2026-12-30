// Test double for @/lib/logger: the test decides what writing an event does.
type Write = (ev: unknown) => Promise<void>;
export const logEvent: Write = (ev) => (globalThis as unknown as { __log: Write }).__log(ev);
