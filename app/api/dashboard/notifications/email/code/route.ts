import { NextRequest } from "next/server";

import { siteOnlyRefusal } from "@/lib/api/site-guard";

import { recapEmailCodeDeps } from "@/lib/recap-email-code/deps";
import { handleSendRecapEmailCode } from "@/lib/recap-email-code/handler";

export const dynamic = "force-dynamic";

// Sends a 6-digit confirmation code to the account's SAVED recap address
// (never an address from the request), rate-limited; neutral error codes.
// ?asUserId=<tenant> for admins. Contract: lib/recap-email-code/handler.ts.
export async function POST(req: NextRequest) {
  // Site guard (lib/api/site-guard.ts, reception + vox only): a leads account
  // → 404 right after the handler resolves its scope, before anything else
  // (no code, no e-mail sent). Every other answer is the handler's, as before.
  return handleSendRecapEmailCode(req, { ...recapEmailCodeDeps, siteRefusal: (userId) => siteOnlyRefusal(userId, ["reception", "vox"]) });
}
