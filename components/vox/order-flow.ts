// B1: the order button's steps, without React (scripts/tests/vox-order-page.test.ts
// runs them with a fake fetch):
//   start() asks the route for a PREVIEW (nothing created) and opens the dialog;
//   pay()   creates the order and leaves for the payment page, only if the amount
//           is still the one shown; otherwise the new one is shown first.
// One request at a time: a double click sends one.
import { voxOrderError, voxOrderQuote, voxPaymentUrl, type VoxOrderError, type VoxOrderQuote } from "./billing-order";
import type { VoxLocale } from "./locales";

export const VOX_ORDER_URL = "/api/dashboard/hyp/create-payment";

export type VoxOrderState = {
  quote: VoxOrderQuote | null;
  open: boolean;
  busy: boolean;
  /** The amount changed between the preview and « Payer »: shown, not paid. */
  updated: boolean;
  error: VoxOrderError | null;
};

const IDLE: VoxOrderState = { quote: null, open: false, busy: false, updated: false, error: null };

export function createOrderFlow({ locale, fetchImpl, leave, onChange }: { locale: VoxLocale; fetchImpl: typeof fetch; leave: (url: string) => void; onChange: (s: VoxOrderState) => void }) {
  let state = IDLE;
  const set = (next: Partial<VoxOrderState>) => {
    state = { ...state, ...next };
    onChange(state);
  };
  const refuse = (error: VoxOrderError) => set({ busy: false, open: false, error });

  async function ask(preview: boolean) {
    if (state.busy) return;
    set({ busy: true, error: null });
    try {
      // The page's locale sets the currency; « monthly » is the only price the page shows.
      const res = await fetchImpl(VOX_ORDER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ products: { base: "connect", addons: [] }, period: "monthly", locale, ...(preview ? { preview: true } : {}) }),
      });
      const body: unknown = await res.json().catch(() => null);
      const next = res.ok ? voxOrderQuote(body) : null;
      if (!next) return refuse(voxOrderError(res.status, body));
      if (preview) return set({ busy: false, open: true, quote: next, updated: false });
      const shown = state.quote;
      if (!shown || next.amount !== shown.amount || next.currency !== shown.currency) return set({ busy: false, open: true, quote: next, updated: true });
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
    /** Back from the payment page through the browser's cache. */
    reset: () => set(IDLE),
  };
}
