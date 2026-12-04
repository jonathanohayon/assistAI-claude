import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { auth, signIn } from "@/auth";
import { currentSite } from "@/lib/auth/account-lookup";
import { emailSignupAction } from "@/lib/auth/email-signup-action";
import { siteAuthAvailable } from "@/lib/auth/site-auth";
import { parseDoor } from "@/lib/door";
import { TRIAL_PLAN_KEY } from "@/lib/plans";
import { publicOffer } from "@/lib/public-offer";
import { clientIp } from "@/lib/rate-limit";
import { signupDoorCopy } from "@/lib/signup-door-copy";
import { signupDeps } from "@/lib/verification-limits/deps";
import { signupWithEmail } from "@/lib/verification-limits/signup";
import { movedDoorSignupUrl } from "@/lib/sites-live";

import { SignupContent } from "./signup-content";

// Page localisée /<fr|he|en>/signup — la version racine /signup à été
// déplacée ici pour bénéficier du NextIntlClientProvider de [locale]/layout.
// Une page de compatibilité reste à /signup pour rediriger les anciens
// liens (bookmarks, emails) vers la version localisée.
export default async function SignupPage(props: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ error?: string; plan?: string; billing?: string; door?: string }>;
}) {
  const { locale } = await props.params;
  const { error, plan: planParam, billing, door: doorParam } = await props.searchParams;

  const session = await auth();
  if (session?.user?.id) {
    // Logged-in users hitting signup with ?plan are forwarded to the upgrade
    // page so they can change subscription instead of creating a duplicate.
    if (planParam) {
      redirect(`/dashboard/billing?plan=${planParam}&billing=${billing ?? ""}`);
    }
    redirect("/dashboard");
  }

  // The account's door (lib/door.ts): which landing page sent the visitor.
  // Presentation only, stored at account creation. Unknown/absent = reception.
  const door = parseDoor(doorParam);
  // SITE11 (VP): the proxy 308s this request first; this is the page's own
  // guard (same rule): a door whose site is live never renders here.
  {
    const moved = (await currentSite()) === "reception" ? movedDoorSignupUrl(door, locale, `?door=${door}`) : null;
    if (moved) redirect(moved);
  }
  // Title, subtitle and trial line per door. "Usable" is the public offer's
  // `available` (lib/public-offer.ts), the same function behind the pricing
  // cards' GET /api/public/plan-pricing: never a second rule.
  const copy = signupDoorCopy(door, publicOffer().available);
  // Google only where its round trip can run for THIS request's site (the
  // /login rule, lib/auth/site-auth.ts siteAuthAvailable: reception always,
  // leads only per host). Computed on the server.
  const googleOnThisSite = siteAuthAvailable(await currentSite());

  async function handleSignup(formData: FormData) {
    "use server";

    // Client IP for the per-IP signup cap: lib/rate-limit.ts clientIp
    // (X-Real-IP, else the first X-Forwarded-For entry). BEST-EFFORT: it
    // relies on Railway's edge overwriting those headers (see the sources on
    // clientIp). If a client could set them, it could rotate this value; the
    // route-wide hourly ceiling still bounds the total.
    const ip = clientIp(await headers());
    // The door arrives in the form's hidden "door" field and is re-parsed
    // server-side; every bounce back to /signup keeps it
    // (lib/auth/email-signup-action.ts).
    // Neutral sign-up (VP): nobody is signed in here. Every address lands
    // on the same check-inbox page (lib/auth/check-inbox.ts), no cookie set.
    await emailSignupAction(formData, { locale, ip }, {
      // SEAM(tamaraVlad): signupWithEmail still reads a password today; the
      // agreed API takes { email } only. Drop this `password` key with his BE.
      signup: (input) => signupWithEmail({ ...input, password: undefined }, signupDeps),
      redirect,
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async function startGoogleSignup(_formData: FormData) {
    "use server";
    // La locale et le plan (essai = toutes fonctionnalités, TRIAL_PLAN_KEY) sont
    // transmis au callback signIn Google via des cookies courts (httpOnly,
    // 10 min). auth.ts → callbacks.signIn s'en sert pour distinguer signup vs
    // login. Voir auth.ts → callbacks.signIn.
    // SITE11 (VP): a door whose site is live signs up on that site, never here.
    const movedDoor = (await currentSite()) === "reception" ? movedDoorSignupUrl(door, locale, `?door=${door}`) : null;
    if (movedDoor) redirect(movedDoor);
    const cookieStore = await cookies();
    const opts = {
      httpOnly: true,
      sameSite: "lax" as const,
      path: "/",
      maxAge: 600,
    };
    cookieStore.set("signup_plan", TRIAL_PLAN_KEY, opts);
    cookieStore.set("signup_locale", locale, opts);
    // Applied by the signIn callback to a NEW account only (never on login).
    cookieStore.set("signup_door", door, opts);
    // Nouveau tenant Google → wizard onboarding (choix pays + numéro + langue).
    // Si le compte existe déjà, le callback signIn redirige vers /login (popup).
    await signIn("google", { redirectTo: "/onboarding" });
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center px-4 py-12">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 gradient-mesh"
      />
      <SignupContent
        error={error}
        door={door}
        copy={copy}
        googleOnThisSite={googleOnThisSite}
        handleSignup={handleSignup}
        startGoogleSignup={startGoogleSignup}
      />
    </main>
  );
}
