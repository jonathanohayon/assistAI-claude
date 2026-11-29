// Site switch for the LEGACY single-plan checkout (create-payment with a
// `{ plan, period, locale }` body, the billing page's pay buttons and the
// trial-expired gate). Production has the REAL HYP terminal configured, and
// the order is only confirmed through the browser return (a closed tab loses
// it), so this checkout stays closed until a reconcile job exists. Env
// PLAN_CHECKOUT =
//   unset / anything else = "off" (default): the legacy body is refused
//     (403 plan_checkout_off) before any DB read, order row or HYP call; the
//     screens show "online payment opens soon" + a support link instead of
//     the pay buttons;
//   "admin": only accounts with role admin may start one (a tenant gets the
//     same 403);
//   "on": every account, per the purchasable rules (lib/plans.ts).
// Same shape as PRODUCT_ORDERS (lib/product-orders-switch.ts). The switch
// gates CREATION only: the HYP callback still activates a paid order
// whatever the current mode (never strand a paying customer).
// Server only: the screens receive a boolean, never this env name.
export type PlanCheckoutMode = "off" | "admin" | "on";

export function planCheckoutMode(env: Record<string, string | undefined> = process.env): PlanCheckoutMode {
  const v = (env.PLAN_CHECKOUT ?? "").trim().toLowerCase();
  return v === "admin" || v === "on" ? v : "off";
}

/** Whether THIS account may start a legacy plan checkout. */
export function planCheckoutAllowed(mode: PlanCheckoutMode, accountIsAdmin: boolean): boolean {
  return mode === "on" || (mode === "admin" && accountIsAdmin);
}
