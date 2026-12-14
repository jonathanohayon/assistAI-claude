"use client";

// Dialog: the native <dialog> opened with showModal(). The browser gives the
// modal behaviour: the rest of the page is inert, Tab stays inside, Escape
// closes (→ the "close" event → onClose), and focus goes back to the element
// that opened it. Direction C (13/12): the kit's card, rounded on a soft shadow.
import { useEffect, useId, useRef, type ReactNode } from "react";
import { useTranslations } from "next-intl";

export function CloseGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M2 2l12 12M14 2L2 14" stroke="currentColor" strokeWidth="2" fill="none" />
    </svg>
  );
}

export function Dialog({
  open,
  onClose,
  title,
  children,
  actions,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const t = useTranslations("Vox.kit");
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog ref={ref} className="vx-dialog" aria-labelledby={titleId} onClose={onClose}>
      <div className="vx-dialog__head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="vx-close" aria-label={t("close")} onClick={onClose}>
          <CloseGlyph />
        </button>
      </div>
      <div className="vx-dialog__body">{children}</div>
      {actions ? <div className="vx-dialog__actions">{actions}</div> : null}
    </dialog>
  );
}
