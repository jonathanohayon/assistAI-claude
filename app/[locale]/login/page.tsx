import { AuthError } from "next-auth";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import { auth, signIn } from "@/auth";
import { Logo } from "@/components/ui/Logo";
import { currentSite, siteEmailMatch } from "@/lib/auth/account-lookup";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { Link } from "@/i18n/navigation";
import { withDoorParam } from "@/lib/doors-ui";

import { AlreadyRegisteredModal } from "./already-registered-modal";
import { LoginGoogleBlock } from "./google-block";

// Page localisée /<fr|he|en>/login — la version racine /login a été
// déplacée ici pour bénéficier du NextIntlClientProvider de [locale]/layout
// et exposer la copy via useTranslations/getTranslations. Une page racine
// /login reste comme back-compat redirect pour les anciens redirects
// server-side (auth middleware, page guards, etc.).
export default async function LoginPage(props: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    error?: string;
    callbackUrl?: string;
    reason?: string;
    notice?: string;
    door?: string;
  }>;
}) {
  const { locale } = await props.params;
  const session = await auth();
  if (session?.user?.id) redirect("/dashboard");

  const {
    error,
    callbackUrl = "/dashboard",
    reason,
    notice,
    door,
  } = await props.searchParams;
  const t = await getTranslations({ locale, namespace: "Login" });

  async function handleLogin(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "").trim().toLowerCase();
    try {
      await signIn("credentials", {
        email,
        password: formData.get("password"),
        redirectTo: "/dashboard",
      });
    } catch (e) {
      if (e instanceof AuthError) {
        // Si l'email correspond à un compte Google sans mot de passe défini
        // (passwordHash sentinelle ""), on oriente vers la connexion Google
        // au lieu d'un "identifiants incorrects" trompeur.
        // SITE2: only this site's account gives the hint.
        if (email) {
          const [u] = await db
            .select({ passwordHash: users.passwordHash })
            .from(users)
            .where(siteEmailMatch(await currentSite(), email))
            .limit(1);
          if (u && u.passwordHash === "") {
            redirect(`/${locale}/login?notice=use_google`);
          }
        }
        redirect(`/${locale}/login?error=${e.type}`);
      }
      throw e;
    }
  }

  async function signInWithGoogle() {
    "use server";
    // Pas de cookie plan ici : un nouveau compte cree depuis le login prend le
    // plan par defaut (cf. auth.ts → callbacks.signIn). Un compte existant est
    // simplement relié par email.
    await signIn("google", { redirectTo: "/dashboard" });
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center px-4 py-12">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 gradient-mesh"
      />

      {notice === "exists" && <AlreadyRegisteredModal />}

      <div className="w-full max-w-sm">
        <div className="mb-8 flex justify-center">
          <Link href="/">
            <Logo />
          </Link>
        </div>

        {/* Same order as signup: Google first, then the email form. The card
            is a div because the two forms cannot nest. */}
        <div className="relative flex flex-col gap-4 rounded-3xl border border-[var(--color-border)] bg-white/85 p-7 shadow-lg backdrop-blur">
          <div className="space-y-1">
            <h1 className="font-display text-2xl tracking-tight text-[var(--color-foreground)]">
              {t("title")}
            </h1>
            <p className="text-sm text-[var(--color-muted-foreground)]">
              {t("subtitle")}
            </p>
          </div>

          {notice === "use_google" && (
            <p
              role="status"
              className="rounded-lg border border-[#22d3ee]/40 bg-[#ecfeff] px-3 py-2 text-xs text-[#0e7490]"
            >
              {t("useGoogleNotice")}
            </p>
          )}
          {error && notice !== "use_google" && (
            <p
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
            >
              {t("errBadCredentials")}
            </p>
          )}
          {reason === "idle" && !error && (
            <p
              role="status"
              className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
            >
              {t("idleNotice")}
            </p>
          )}

          {/* Reception (and leads, which uses this page) always offers Google:
              lib/auth/site-auth.ts siteAuthAvailable("reception") is always
              true. The block keeps the button, its static line and the
              separator together (google-block.tsx). */}
          <LoginGoogleBlock
            show
            action={signInWithGoogle}
            buttonLabel={t("continueWithGoogle")}
            hint={t("googleHint")}
            orLabel={t("orDivider")}
          />

          <form action={handleLogin} className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-[var(--color-foreground)]">{t("emailLabel")}</span>
              <input
                name="email"
                type="email"
                required
                autoFocus
                autoComplete="email"
                className="rounded-lg border border-[var(--color-border)] bg-white px-3 py-2.5 text-sm text-[var(--color-foreground)] shadow-xs transition-colors hover:border-[var(--color-primary)]/40 focus:border-[var(--color-primary)] focus:outline-none focus:ring-4 focus:ring-[var(--color-primary)]/15"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-[var(--color-foreground)]">{t("passwordLabel")}</span>
              <input
                name="password"
                type="password"
                required
                autoComplete="current-password"
                className="rounded-lg border border-[var(--color-border)] bg-white px-3 py-2.5 text-sm text-[var(--color-foreground)] shadow-xs transition-colors hover:border-[var(--color-primary)]/40 focus:border-[var(--color-primary)] focus:outline-none focus:ring-4 focus:ring-[var(--color-primary)]/15"
              />
            </label>

            <input type="hidden" name="callbackUrl" value={callbackUrl} />

            <button
              type="submit"
              className="mt-1 inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-br from-[#be185d] to-[#db2777] px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-[#ec4899]/30 ring-2 ring-[#22d3ee]/40 transition-transform hover:scale-[1.01] active:scale-[0.99]"
            >
              {t("submitButton")}
              <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4 rtl:-scale-x-100">
                <path d="M5 12h14M13 5l7 7-7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </form>

          <p className="text-center text-xs text-[var(--color-muted-foreground)]">
            {t("noAccount")}{" "}
            <Link
              href={withDoorParam("/signup", door)}
              className="text-[var(--color-primary)] hover:underline"
            >
              {t("signupLink")}
            </Link>
          </p>
        </div>


        <p className="mt-6 text-center text-xs text-[var(--color-muted-foreground)]">
          <Link href="/" className="hover:text-[var(--color-foreground)]">
            {t("backHome")}
          </Link>
        </p>
      </div>
    </main>
  );
}
