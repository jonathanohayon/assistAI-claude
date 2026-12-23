// The orders page's « Exporter vers votre tableau Google »: when it is offered, and what a refusal says.
// The export writes the calendar's bookings into the customer's own spreadsheet; the server never writes over
// orders that are already there (409 sheet_not_empty).

export type OrdersSource = "sheet" | "calendar" | null;
export type ExportOutcome = "synced" | "noSheet" | "sheetNotEmpty" | "error";

/** Orders read from the spreadsheet: there is nothing to export to it. */
export const exportOffered = (source: OrdersSource): boolean => source !== "sheet";

export function exportOutcome(status: number, error: unknown): ExportOutcome {
  if (status >= 200 && status < 300) return "synced";
  if (status === 400 && error === "no_orders_sheet") return "noSheet";
  if (status === 409 && error === "sheet_not_empty") return "sheetNotEmpty";
  return "error";
}
