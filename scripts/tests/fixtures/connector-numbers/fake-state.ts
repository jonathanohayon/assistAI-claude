// Shared state of the fake Twilio / LiveKit modules (globalThis, so the test
// reads it without importing the fakes: importing them would mark them loaded).
export type FakeProviderState = {
  /** Set when a fake module is first loaded (dry / off must never load them). */
  loaded: string[];
  calls: string[];
  /** Search results the fake Twilio returns. */
  available: string[];
  fail: { search?: boolean; purchase?: boolean; release?: boolean; addToTrunk?: boolean; removeFromTrunk?: boolean };
  /** When set, the purchase answers this number instead of the requested one. */
  purchaseAnswers?: string;
  sidSeq: number;
};
export function fakeState(): FakeProviderState {
  const g = globalThis as { __fakeProvider?: FakeProviderState };
  return (g.__fakeProvider ??= { loaded: [], calls: [], available: [], fail: {}, sidSeq: 0 });
}
