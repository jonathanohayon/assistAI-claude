import { NextRequest } from "next/server";

import { siteOnlyRefusal } from "@/lib/api/site-guard";

import { recapEmailCodeDeps } from "@/lib/recap-email-code/deps";
import { handleConfirmRecapEmailCode } from "@/lib/recap-email-code/handler";

export const dynamic = "force-dynamic";

// Confirms the saved recap address with the code it received: body { code }.
// ?asUserId=<tenant> for admins. Contract: lib/recap-email-code/handler.ts.
export async function POST(req: NextRequest) {
  // Site guard (lib/api/site-guard.ts, reception + vox only): a leads account
  // → 404 right after the handler resolves its scope, before anything else
  // (no code, no e-mail sent). Every other answer is the handler's, as before.
  return handleConfirmRecapEmailCode(req, { ...recapEmailCodeDeps, siteRefusal: (userId) => siteOnlyRefusal(userId, ["reception", "vox"]) });
}
