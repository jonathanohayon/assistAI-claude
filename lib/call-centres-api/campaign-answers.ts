// A write to a campaign, as the internal API answers it.

import type { NextResponse } from "next/server";

import { answer, nothingThere, signedOut } from "./answers";
import type { Campaign } from "./campaign-row";

/** Refused because of what was sent; anything else, because of what the campaign now is. */
const SENT_WRONG: readonly string[] = ["invalid_request", "invalid_campaign", "invalid_time_zone", "outside_legal_hours", "too_many_fields"];

export function writtenAnswer(result: { ok: true; campaign: Campaign } | { ok: false; code: string }): NextResponse {
  if (result.ok) return answer({ campaign: result.campaign });
  if (result.code === "signed_out") return signedOut();
  if (result.code === "not_found") return nothingThere();
  return answer({ error: result.code }, SENT_WRONG.includes(result.code) ? 400 : 409);
}
