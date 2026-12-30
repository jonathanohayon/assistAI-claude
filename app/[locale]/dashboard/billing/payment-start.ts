// Opening a payment, without React (scripts/tests/payment-start.test.ts runs it with a fake fetch).
//   pay()    asks the route for a payment page: the ONLY place of the window that creates an order.
//            One at a time: a second click while the first is on its way sends nothing.
//   reset()  back to the price (the window opens or closes, the period changes): an answer still on its way is ignored.
import { paymentStartError, type PaymentStartError } from "@/lib/payment-start-error";

export type PaymentStart = { url: string | null; loading: boolean; error: PaymentStartError | null };
export type PaymentOrder = { plan: string; period: "monthly" | "annual"; locale: string };
export const NO_PAYMENT: PaymentStart = { url: null, loading: false, error: null };

export function createPaymentStart({ fetchImpl, onChange }: { fetchImpl: typeof fetch; onChange: (s: PaymentStart) => void }) {
  let loading = false;
  let turn = 0;
  const set = (s: PaymentStart) => {
    loading = s.loading;
    onChange(s);
  };
  async function ask(order: PaymentOrder) {
    const mine = ++turn;
    set({ ...NO_PAYMENT, loading: true });
    let next: PaymentStart = { ...NO_PAYMENT, error: "failed" };
    try {
      const res = await fetchImpl("/api/dashboard/hyp/create-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(order),
      });
      const data = (await res.json()) as { url?: string };
      next = data.url ? { ...NO_PAYMENT, url: data.url } : { ...NO_PAYMENT, error: paymentStartError(res.status, data) };
    } catch {
      // The usual sentence.
    }
    if (mine === turn) set(next);
  }
  return {
    reset() {
      turn++;
      set(NO_PAYMENT);
    },
    /** Whether this click was taken: false when a request is already on its way. `done` settles with the answer. */
    pay(order: PaymentOrder): { taken: boolean; done: Promise<void> } {
      return loading ? { taken: false, done: Promise.resolve() } : { taken: true, done: ask(order) };
    },
  };
}
