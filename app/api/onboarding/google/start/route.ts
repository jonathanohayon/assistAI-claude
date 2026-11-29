import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";

import { requireSession } from "@/lib/api/auth-guards";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { getOAuthClient } from "@/lib/google";
import { GOOGLE_OAUTH_SCOPES, handleGoogleOAuthStart } from "@/lib/google-oauth-start";
import { accountSite } from "@/lib/site-url";

// Initiate Google OAuth for the currently logged-in tenant. We embed the
// user id in the OAuth `state` so the callback can attribute the resulting
// refresh token to the right account. `returnTo` (optionnel) = chemin où
// revenir après le callback (ex: depuis la tuile CRM → "/dashboard/crm").
//
// Redirect URI must point to /api/onboarding/google/callback and be
// whitelisted in the Google OAuth client config (Cloud Console). SITE4: the
// Calendar OAuth is reception-only (lib/google-oauth-start.ts): a vox / leads
// account gets 403 calendar_not_available before any redirect to Google.
export async function GET(req: NextRequest) {
  return handleGoogleOAuthStart(req.nextUrl.searchParams.get("returnTo"), {
    session: requireSession,
    siteOf: async (userId) => {
      const [u] = await db.select({ site: users.site }).from(users).where(eq(users.id, userId)).limit(1);
      return u ? accountSite(u.site) : null;
    },
    authUrl: (state) =>
      getOAuthClient().generateAuthUrl({
        access_type: "offline",
        prompt: "consent", // force refresh_token even if already authorized once
        scope: GOOGLE_OAUTH_SCOPES,
        state,
      }),
  });
}
