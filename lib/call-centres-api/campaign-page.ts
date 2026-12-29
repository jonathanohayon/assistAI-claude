// The page of campaigns asked for. Pure.

import { isUuid } from "@/lib/uuid";

import { isCampaignState } from "./campaign-row";
import type { CampaignPage } from "./campaigns";

const MAX_PAGE = 200;
const MAX_FROM = 1_000_000;

/** A whole number written plainly, or null. */
const wholeOf = (v: string, min: number, max: number) => (/^\d{1,7}$/.test(v) && Number(v) >= min && Number(v) <= max ? Number(v) : null);

/** null = not a page that can be asked for: a value out of its limits or given twice, or a cursor with a position. */
export function campaignPageOf(query: URLSearchParams): CampaignPage | null {
  const given: Record<string, string | null> = {};
  for (const name of ["limit", "cursor", "from", "state"]) {
    const values = query.getAll(name);
    if (values.length > 1) return null;
    given[name] = values[0] ?? null;
  }
  const { cursor, state } = given;
  if (cursor !== null && given.from !== null) return null;
  const limit = wholeOf(given.limit ?? "", 1, MAX_PAGE);
  const from = wholeOf(given.from ?? "0", 0, MAX_FROM);
  if (limit === null || from === null) return null;
  if (cursor !== null && !isUuid(cursor)) return null;
  if (state !== null && !isCampaignState(state)) return null;
  return { limit, from, cursor, state };
}
