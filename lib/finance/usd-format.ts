// The admin Finance box's precise USD format (app/admin/finance/format.ts
// fmtUsdPrecise): small amounts, 2 to 4 decimals. Shared so the admin engine
// picker formats its per-minute cost the same way, in the viewer's locale.
// No figure here: formatting options only (client-safe).

export const USD_PRECISE_FORMAT: Intl.NumberFormatOptions = {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
};
