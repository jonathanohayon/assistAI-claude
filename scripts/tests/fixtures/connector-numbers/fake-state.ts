// Shared state of the fake Twilio / LiveKit modules (globalThis, so the test
// reads it without importing the fakes: importing them would mark them loaded).
export type FakeProviderState = {
  /** Set when a fake module is first loaded (dry / off must never load them). */
  loaded: string[];
  calls: string[];
  /** Search results the fake Twilio returns. */
  available: string[];
  fail: {
    search?: boolean;
    /** The search times out (the real module's abort signal: a TimeoutError). */
    searchTimeout?: boolean;
    purchase?: boolean;
    /** The purchase's outcome is unknown: "bought" (Twilio holds it) or "nothing" (it never landed). */
    purchaseUnknown?: "bought" | "nothing";
    release?: boolean;
    list?: boolean;
    addToTrunk?: boolean;
    removeFromTrunk?: boolean;
    /** The trunk add HANGS until finishTrunkAdd() is called (scripts/tests/number-purchase-hardening-db.test.ts). */
    hangAddToTrunk?: boolean;
    /** The trunk removal HANGS until finishTrunkRemove() is called (same suite). */
    hangRemoveFromTrunk?: boolean;
  };
  /** Set by a hung trunk add: completes it (late). */
  finishTrunkAdd?: () => void;
  /** Set by a hung trunk removal: completes it (late). */
  finishTrunkRemove?: () => void;
  /** The numbers the fake Twilio account holds (bought, not released). */
  owned?: Array<{ sid: string; phoneNumber: string; friendlyName: string }>;
  /** When set, the purchase answers this number instead of the requested one. */
  purchaseAnswers?: string;
  sidSeq: number;
};
export function fakeState(): FakeProviderState {
  const g = globalThis as { __fakeProvider?: FakeProviderState };
  return (g.__fakeProvider ??= { loaded: [], calls: [], available: [], fail: {}, sidSeq: 0 });
}
