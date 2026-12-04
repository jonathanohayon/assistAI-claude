import Link from "next/link";

import { Logo } from "@/components/ui/Logo";

// The card of reception's password-reset pages: the same shell as the
// /<locale>/login page (gradient mesh, logo, white card, display title).
// Server-safe (no hook): the forms inside are the client parts.

export const NOTICE_CLASS = {
  error: "rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700",
  info: "rounded-lg border border-[#22d3ee]/40 bg-[#ecfeff] px-3 py-2 text-xs text-[#0e7490]",
  calm: "rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800",
} as const;

export const INPUT_CLASS =
  "rounded-lg border border-[var(--color-border)] bg-white px-3 py-2.5 text-sm text-[var(--color-foreground)] shadow-xs transition-colors hover:border-[var(--color-primary)]/40 focus:border-[var(--color-primary)] focus:outline-none focus:ring-4 focus:ring-[var(--color-primary)]/15 aria-[invalid=true]:border-red-300";

export const SUBMIT_CLASS =
  "mt-1 inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-br from-[#be185d] to-[#db2777] px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-[#ec4899]/30 ring-2 ring-[#22d3ee]/40 transition-transform hover:scale-[1.01] active:scale-[0.99] disabled:opacity-60";

export const LINK_CLASS = "text-[var(--color-primary)] hover:underline";

/** A notice: "error" is an alert; "info" and "calm" are a status (never red). */
export function Notice({ tone, children }: { tone: keyof typeof NOTICE_CLASS; children: React.ReactNode }) {
  return (
    <p role={tone === "error" ? "alert" : "status"} className={NOTICE_CLASS[tone]}>
      {children}
    </p>
  );
}

export function AuthCard({
  homeHref,
  title,
  lede,
  children,
}: {
  homeHref: string;
  title: string;
  lede: string;
  children: React.ReactNode;
}) {
  return (
    <main className="relative flex min-h-screen items-center justify-center px-4 py-12">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 gradient-mesh" />
      <div className="w-full max-w-sm">
        <div className="mb-8 flex justify-center">
          <Link href={homeHref}>
            <Logo />
          </Link>
        </div>
        <div className="relative flex flex-col gap-4 rounded-3xl border border-[var(--color-border)] bg-white/85 p-7 shadow-lg backdrop-blur">
          <div className="space-y-1">
            <h1 className="font-display text-2xl tracking-tight text-[var(--color-foreground)]">{title}</h1>
            <p className="text-sm text-[var(--color-muted-foreground)]">{lede}</p>
          </div>
          {children}
        </div>
      </div>
    </main>
  );
}
