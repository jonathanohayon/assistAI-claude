"use client";

import { useTranslations } from "next-intl";
import { useCallback, useId, useRef, useState } from "react";

import { useModalDialog } from "@/lib/use-modal-dialog";

/**
 * Popup affiché quand un utilisateur tente de S'INSCRIRE via Google alors
 * qu'un compte existe déjà (callback signIn → redirect /login?notice=exists).
 * Le but : lui dire de se connecter au lieu de créer un doublon.
 * A modal dialog (lib/use-modal-dialog.ts): focus moves to its button on
 * open, Escape closes through the same `close` as the button and the
 * backdrop, Tab stays inside, the sign-in page behind is inert while open.
 */
export function AlreadyRegisteredModal() {
  const t = useTranslations("Login");
  const [open, setOpen] = useState(true);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const okRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();

  const close = useCallback(() => {
    setOpen(false);
    // Nettoie l'URL pour éviter de ré-afficher le popup à un refresh.
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("notice");
      window.history.replaceState({}, "", url.toString());
    }
  }, []);
  // Called on every render, before the `if (!open) return null`.
  useModalDialog(open, dialogRef, close, okRef);

  if (!open) return null;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      {/* The backdrop closes on click; NOT a Tab stop (a full-screen focus
          ring), the OK button is the keyboard's way out, Escape too. */}
      <div
        aria-hidden
        onClick={close}
        className="absolute inset-0 bg-black/40 backdrop-blur-sm"
      />
      <div className="relative w-full max-w-sm rounded-3xl border border-[var(--color-border)] bg-white p-6 shadow-xl">
        <h2 id={titleId} className="font-display text-lg tracking-tight text-[var(--color-foreground)]">
          {t("alreadyRegisteredTitle")}
        </h2>
        <p className="mt-2 text-sm text-[var(--color-muted-foreground)]">
          {t("alreadyRegisteredBody")}
        </p>
        <button
          ref={okRef}
          type="button"
          onClick={close}
          className="mt-5 inline-flex w-full items-center justify-center rounded-full bg-gradient-to-br from-[#be185d] to-[#db2777] px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-[#ec4899]/30 ring-2 ring-[#22d3ee]/40 transition-transform hover:scale-[1.01] active:scale-[0.99]"
        >
          {t("alreadyRegisteredOk")}
        </button>
      </div>
    </div>
  );
}
