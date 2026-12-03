// V7: the server side of "Appels". SERVER ONLY.
//
// Which calls: the signed-in vox account's, read with the SAME readers as
// GET /api/dashboard/calls and GET /api/dashboard/calls/[id] (lib/calls/
// query.ts: listCalls / getCallDetail, scoped to the account's user id,
// inbound only, test calls excluded). A vox account is its own user, so its
// calls are the calls on its connectors' numbers. Never the admin's extra
// field: the detail is read with admin = false.
//
// Paging is the API's: newest first, its default page size, its opaque
// cursor (?cursor=, carrying the period). The period is the API's
// since/until, offered as three spans (30 days by default, its own default).
import type { CallDetailResponse, CallListResponse } from "@/lib/calls/contract";
import { decodeCursor, isUuid, parsePeriod, type Cursor, type Period } from "@/lib/calls/core";

import type { VoxAccountDeps } from "../account-source";

export const PERIOD_DAYS = [30, 90, 365] as const;
export type PeriodDays = (typeof PERIOD_DAYS)[number];
export const DEFAULT_PERIOD_DAYS: PeriodDays = 30;
const DAY_MS = 86_400_000;

export type VoxCallsDeps = VoxAccountDeps & {
  listCalls: (q: { userId: string; period: Period; cursor: Cursor | null }) => Promise<CallListResponse>;
  getCall: (userId: string, id: string) => Promise<CallDetailResponse | null>;
};

/** The real readers, loaded on first use (tests inject their own). */
export async function defaultVoxCallsDeps(account: VoxAccountDeps): Promise<VoxCallsDeps> {
  const [{ listCalls, getCallDetail }, { DEFAULT_LIMIT }] = await Promise.all([
    import("@/lib/calls/query"),
    import("@/lib/calls/core"),
  ]);
  return {
    ...account,
    listCalls: ({ userId, period, cursor }) => listCalls({ userId, period, limit: DEFAULT_LIMIT, cursor, outcome: null }),
    getCall: (userId, id) => getCallDetail(userId, id, { admin: false }),
  };
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function periodDaysOf(v: string | string[] | undefined): PeriodDays {
  const n = Number(one(v));
  return (PERIOD_DAYS as readonly number[]).includes(n) ? (n as PeriodDays) : DEFAULT_PERIOD_DAYS;
}

/**
 * The query of the list page: ?jours= (30 | 90 | 365, else 30) and ?cursor=
 * (the API's; a bad one reads as the first page). A cursor carries its own
 * period, as in the API.
 */
export function listQuery(
  sp: Record<string, string | string[] | undefined>,
  now = new Date(),
): { days: PeriodDays; period: Period; cursor: Cursor | null } {
  const days = periodDaysOf(sp.jours);
  const raw = one(sp.cursor);
  const cursor = raw ? decodeCursor(raw) : null;
  // An unfiltered cursor only: the vox list has no outcome filter.
  const usable = cursor && !cursor.outcome ? cursor : null;
  const period = usable?.period ?? parsePeriod(new Date(now.getTime() - days * DAY_MS).toISOString(), now.toISOString(), now)!;
  return { days, period, cursor: usable };
}

export { isUuid };
