import { NextRequest } from "next/server";

import { siteOnlyRefusal } from "@/lib/api/site-guard";

import { emailTestDeps } from "@/lib/email-test/deps";
import { handleEmailTest } from "@/lib/email-test/handler";

export const dynamic = "force-dynamic";

// Sends a branded test email to the account's OWN address only, rate-limited
// per account and globally; neutral error codes. Contract and codes:
// lib/email-test/handler.ts. Rules and limits: lib/email-test/policy.ts.
// ?asUserId=<tenant> for admins (sends to that tenant's own address).
// Locale: ?locale=fr|he|en, else Accept-Language, else fr.
export async function POST(req: NextRequest) {
  // Site guard (lib/api/site-guard.ts, reception + vox only): a leads account
  // → 404 right after the handler resolves its scope, before anything else
  // (no code, no e-mail sent). Every other answer is the handler's, as before.
  return handleEmailTest(req, { ...emailTestDeps, siteRefusal: (userId) => siteOnlyRefusal(userId, ["reception", "vox"]) });
}
