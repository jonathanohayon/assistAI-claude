"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";

import { AdminBadge } from "@/app/[locale]/dashboard/config/shared-ui";
import { adminInstant, freshTrialConfirmText, freshTrialOutcomeText } from "@/lib/admin/fresh-trial-copy";
import { useModalDialog } from "@/lib/use-modal-dialog";

/**
 * Admin-only: restarts a FULL trial for the account (trial minutes included,
 * plus one more number) after a confirmation dialog, through the existing
 * POST /api/admin/users/[userId]/fresh-trial (its behaviour unchanged). SITE8:
 * the route restarts the trial with the ACCOUNT's site length, never the
 * admin host's; the dialog names that site. Rendered only where the route
 * would accept (lib/admin/number-standing-view.ts freshTrial).
 */
export function FreshTrialControl({ userId, siteName }: { userId: string; siteName: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const close = () => {
    if (!busy) setConfirming(false);
  };
  useModalDialog(confirming, dialogRef, close);

  const restart = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/users/${userId}/fresh-trial`, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      setMessage(freshTrialOutcomeText(res.status, body, (iso) => adminInstant(new Date(iso))));
      if (res.ok) router.refresh();
    } catch {
      setMessage(freshTrialOutcomeText(null, null, (iso) => iso));
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2" data-fresh-trial="">
      <AdminBadge size="xs" />
      <button
        type="button"
        onClick={() => setConfirming(true)}
        disabled={busy}
        className="rounded-full border border-[var(--color-border)] bg-white px-3 py-1 text-xs font-semibold text-[var(--color-foreground)] hover:bg-[var(--color-muted)] disabled:opacity-50"
      >
        Relancer un essai complet
      </button>
      {message && (
        <span role="status" className="text-xs">
          {message}
        </span>
      )}

      {confirming && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="fresh-trial-title"
            tabIndex={-1}
            className="w-full max-w-md rounded-2xl bg-white p-5 text-sm text-[var(--color-foreground)] shadow-xl"
          >
            <h2 id="fresh-trial-title" className="mb-2 flex items-center gap-2 text-base font-semibold">
              Relancer un essai complet ? <AdminBadge size="xs" />
            </h2>
            <p>{freshTrialConfirmText(siteName)}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={close}
                disabled={busy}
                className="rounded-full border border-[var(--color-border)] px-3 py-1.5 text-xs font-semibold"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void restart()}
                className="rounded-full bg-[#be185d] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                Confirmer
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
