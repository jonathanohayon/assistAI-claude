// B1: the order button's steps, without React (scripts/tests/vox-order-page.test.ts
// runs them with a fake fetch):
//   start() asks the route for a PREVIEW (nothing created) and opens the dialog;
//   pay()   sends what the dialog shows (total, currency, minutes): the route creates
//           the order only if it is still that, else 409 amount_changed and the new
//           quote is shown, nothing created. The page checks the answer again itself.
// One request at a time: a double click sends one.
import { orderDifference, type OrderDifference } from "@/lib/order-expected";

import { voxOrderChanged, voxOrderError, voxOrderQuote, voxPaymentUrl, type VoxOrderError, type VoxOrderQuote } from "./billing-order";
import type { VoxLocale } from "./locales";

export const VOX_ORDER_URL = "/api/dashboard/hyp/create-payment";

export type VoxOrderState = {
  quote: VoxOrderQuote | null;
  open: boolean;
  busy: boolean;
  /** What changed between the preview and « Payer »: shown, not paid. */
  updated: OrderDifference | null;
  error: VoxOrderError | null;
};

const IDLE: VoxOrderState = { quote: null, open: false, busy: false, updated: null, error: null };

export function createOrderFlow({ locale, fetchImpl, leave, onChange }: { locale: VoxLocale; fetchImpl: typeof fetch; leave: (url: string) => void; onChange: (s: VoxOrderState) => void }) {
  let state = IDLE;
  const set = (next: Partial<VoxOrderState>) => {
    state = { ...state, ...next };
    onChange(state);
  };
  const refuse = (error: VoxOrderError) => set({ busy: false, open: false, error });

  async function ask(preview: boolean) {
    if (state.busy) return;
    const shown = preview ? null : state.quote;
    set({ busy: true, error: null });
    try {
      // The page's locale sets the currency; « monthly » is the only price the page shows.
      const res = await fetchImpl(VOX_ORDER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ products: { base: "connect", addons: [] }, period: "monthly", locale, ...(shown ? { expected: { amount: shown.amount, currency: shown.currency, minutes: shown.plan.minutes } } : { preview: true }) }),
      });
      const body: unknown = await res.json().catch(() => null);
      const next = res.ok || voxOrderChanged(res.status, body) ? voxOrderQuote(body) : null;
      if (!next) return refuse(voxOrderError(res.status, body));
      if (!shown) return set({ busy: false, open: true, quote: next, updated: null });
      const { minutes } = shown.plan;
      const changed = minutes === null ? "terms" : orderDifference({ ...shown, minutes }, { ...next, minutes: next.plan.minutes });
      // Closed meanwhile: the new quote waits for the next click on the page's button, the dialog does not come back.
      if (changed) return set({ busy: false, quote: next, updated: changed });
      const url = voxPaymentUrl(body);
      if (!url) return refuse({ kind: "general" });
      // Closed meanwhile (Escape, « Annuler »): the owner changed their mind, nothing opens.
      if (!state.open) return set({ busy: false });
      // Still busy: the page is leaving.
      leave(url);
    } catch {
      refuse({ kind: "general" });
    }
  }

  return {
    get: () => state,
    start: () => ask(true),
    pay: () => (state.open ? ask(false) : Promise.resolve()),
    close: () => set({ open: false }),
  };
}
