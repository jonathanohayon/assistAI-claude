// The admin users table's number removal (app/admin/admin-table.tsx NumbersCell).
// Import-free: the client component and its test share it.
//
// DELETE /api/admin/numbers refuses (409 number_claimed_by_agent, with a
// French `message`) a number an agent holds: the row stays, and the admin
// reads why. Any other failure shows one calm generic line, never silence.

export type AdminNumberRow = { id: string; phoneNumber: string; label: string };

/** Shown when the DELETE fails without a readable message (5xx, network, odd body). */
export const REMOVE_NUMBER_GENERIC = "Le numéro n'a pas pu être retiré. Réessayez dans un instant.";

export type RemoveNumberResult = { numbers: AdminNumberRow[]; notice: string | null };

type FetchLike = (url: string, init: { method: "DELETE" }) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;

/** DELETE the number; on success the row goes, on any failure it stays with a notice. */
export async function removeAdminNumber(fetchImpl: FetchLike, id: string, numbers: AdminNumberRow[]): Promise<RemoveNumberResult> {
  let res: Awaited<ReturnType<FetchLike>>;
  try {
    res = await fetchImpl(`/api/admin/numbers?id=${encodeURIComponent(id)}`, { method: "DELETE" });
  } catch {
    return { numbers, notice: REMOVE_NUMBER_GENERIC };
  }
  if (res.ok) return { numbers: numbers.filter((n) => n.id !== id), notice: null };
  const body = await res.json().catch(() => null);
  const message = body && typeof body === "object" ? (body as { message?: unknown }).message : undefined;
  return { numbers, notice: typeof message === "string" && message.trim() ? message : REMOVE_NUMBER_GENERIC };
}
