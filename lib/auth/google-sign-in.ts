// The Google branch of auth.ts → callbacks.signIn: find-or-create the tenant.
// JWT strategy without a DB adapter, so creation/linking happens here. Linking
// is by VERIFIED email (Google's email_verified). The cookie store is injected
// so the DB suite drives it without a request scope (Google is never called).


import { currentSite, siteEmailMatch } from "@/lib/auth/account-lookup";
import { signInPath, signUpPath } from "@/lib/auth/sign-in-path";
import { verifyAccount } from "@/lib/auth/signup-setup";
import { siteAuthAvailable } from "@/lib/auth/site-auth";
import { provisionTenant } from "@/lib/auth/provision-tenant";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { parseDoor } from "@/lib/door";
import { logEvent } from "@/lib/logger";
import { DEFAULT_PLAN_KEY, isValidPlanKey } from "@/lib/plans";
import { alertSignupSenderMissing, siteSignupSenderReady } from "@/lib/site-email";
import type { Site } from "@/lib/sites";
import { movedDoorSignupUrl, siteOpen } from "@/lib/sites-live";

const SUPPORTED_LOCALES = ["fr", "he", "en"];

/** The short sign-up cookies set by startGoogleSignup (app/[locale]/signup/page.tsx). */
export const SIGNUP_COOKIES = ["signup_plan", "signup_locale", "signup_door"] as const;

export interface SignupCookieStore {
  get(name: string): { value: string } | undefined;
  delete(name: string): unknown;
}

export async function googleSignIn(
  { account, profile }: { account?: { provider?: string } | null; profile?: { email?: string | null; name?: string | null } | null },
  cookieStore: SignupCookieStore,
  /** Test seam: the site of this sign-in (default currentSite). */
  opts: { site?: () => Promise<Site>; senderReady?: (site: Site) => boolean; env?: Parameters<typeof siteAuthAvailable>[1] } = {},
): Promise<boolean | string> {
  if (account?.provider !== "google") return true;

  const email = String(profile?.email ?? "")
    .trim()
    .toLowerCase();
  if (!email) return false;
  // Refuse an unverified Google email (rare, but no pre-verified account is
  // created on a doubtful email).
  if ((profile as { email_verified?: boolean })?.email_verified === false) {
    return false;
  }

  // Cookies set by the sign-up page's "Continue with Google" button (absent
  // from the login page). Consumed one-shot: signup_plan's presence alone
  // marks a SIGN-UP INTENT, which tells a sign-up-on-an-existing-account
  // (→ popup) from a plain login. signup_door is applied to a NEW account
  // only; a login never changes the door.
  const planCookie = cookieStore.get("signup_plan")?.value;
  const localeCookie = cookieStore.get("signup_locale")?.value;
  const doorCookie = cookieStore.get("signup_door")?.value;
  const isSignupIntent = planCookie !== undefined;
  const locale =
    localeCookie && SUPPORTED_LOCALES.includes(localeCookie)
      ? localeCookie
      : "fr";
  for (const name of SIGNUP_COOKIES) cookieStore.delete(name);

  // SITE2: linking stays within the site. Another site's account with the
  // same e-mail is not found here, so it is never linked nor verified, and a
  // new account is created on THIS site (SITE9 dropped the global
  // users_email_unique; users_site_email_unique refuses a same-site duplicate).
  const site = await (opts.site ?? currentSite)();
  // SITE10: a closed site (leads until SITES_LIVE names it) signs nobody in
  // and creates no account: refused before any lookup or write.
  if (!siteOpen(site)) return false;
  // A second line behind the start gate (lib/auth/site-auth.ts): a site whose
  // auth is pinned to reception (AUTH_URL set) signs nobody in with Google and
  // creates no account, before any lookup or write.
  if (!siteAuthAvailable(site, opts.env)) return false;
  const [existing] = await db
    .select({ id: users.id, emailVerified: users.emailVerified, passwordHash: users.passwordHash })
    .from(users)
    .where(siteEmailMatch(site, email))
    .limit(1);

  if (existing) {
    if (isSignupIntent) {
      // "Sign up with Google" on an existing account → NOT signed in, sent to
      // this site's sign-in page with an "already registered" popup. Returning a string =
      // redirect without a session (cf. @auth/core handleAuthorized).
      await logEvent({
        source: "auth",
        event: "signup_google_exists",
        message: "Signup Google refusé — compte déjà existant",
        userId: existing.id,
      });
      // The sign-in page of THIS site (vox: /<locale>/connexion).
      return `${signInPath(site, locale)}?notice=exists`;
    }
    // Login intent → link by verified email and sign in.
    if (!existing.emailVerified) {
      // An UNVERIFIED account: whoever set its password never proved they own
      // this inbox (anyone can sign up with someone else's email). Google now
      // proves it, so the account is verified AND the pre-verification
      // password is cleared in the same update (the "" sentinel = no
      // password, refused by credentials sign-in). The owner can set a new one
      // from settings (/api/dashboard/set-password). A VERIFIED account keeps
      // its password: it was set by the party who proved the inbox.
      // #536 (VP): a Google link IS a verification, and the account's real
      // life starts there: the SAME code path as the password step
      // (lib/auth/signup-setup.ts verifyAccount), in one transaction: verified,
      // the password cleared, the row / agent_configs / per-product trials
      // back to the sign-up seed with the trial clock from now; then the one
      // "New trial signup" alert. A VERIFIED account is never reset.
      const hadPassword = existing.passwordHash !== "";
      await verifyAccount(existing.id, site, "");
      if (hadPassword) {
        await logEvent({
          source: "auth",
          event: "google_link_cleared_password",
          message: "Google link verified the account and cleared the password set before verification",
          userId: existing.id,
        });
      }
    }
    await logEvent({
      source: "auth",
      event: "login_success",
      message: "Login Google",
      userId: existing.id,
    });
    return true;
  }

  // A site that cannot send its account e-mails (vox with EMAIL_FROM_VOX
  // unset, leads with EMAIL_FROM_LEADS unset) creates no account: no session,
  // sent back to THIS site's sign-up page with a notice (a relative path, as
  // the "exists" notice). An existing account above still signs in.
  if (site !== "reception" && !(opts.senderReady ?? siteSignupSenderReady)(site)) {
    await alertSignupSenderMissing(site, "sign-up");
    return `${signUpPath(site, locale)}?notice=signup_unavailable`;
  }

  // SITE11 (VP): a NEW account through a door whose site is live is never
  // created on reception: no session, sent to that site's sign-up.
  const movedDoor = site === "reception" ? movedDoorSignupUrl(doorCookie, locale, doorCookie ? `?door=${doorCookie}` : "") : null;
  if (movedDoor) return movedDoor;

  // New tenant. Email already verified → no /verify-email gate; it is routed
  // to /onboarding (redirectTo) to pick its number.
  const plan = isValidPlanKey(planCookie) ? planCookie : DEFAULT_PLAN_KEY;
  const created = await provisionTenant({
    email,
    displayName: String(profile?.name ?? "").trim(),
    plan,
    locale,
    emailVerified: true,
    door: parseDoor(doorCookie),
    site,
  });
  await logEvent({
    source: "auth",
    event: "signup_google",
    message: "signup_google",
    userId: created.id,
    // Audit row (lib/events/audit-events.ts): the account's creation = its trial start.
    metadata: { plan },
  });
  return true;
}
