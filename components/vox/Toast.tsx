"use client";

// Toast: a short message at the block end / inline end of the viewport.
// Tones (v1 decision 7: no green): success = ultramarine block + check glyph,
// error = C3's .known (3 px red inline-start, red mono title, ink text),
// info = white with a 1 px ultramarine border. Toasts stay until dismissed
// (nothing times out under the reader). success/info are announced politely
// (the region is a live region); an error is role="alert".
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { CloseGlyph } from "./Dialog";

export type ToastTone = "info" | "success" | "error";

export function Toast({ tone, children, onDismiss }: { tone: ToastTone; children: ReactNode; onDismiss?: () => void }) {
  const t = useTranslations("Vox.kit");
  return (
    <div className={`vx-toast vx-toast--${tone}`} role={tone === "error" ? "alert" : undefined}>
      {tone === "success" ? (
        <span className="vx-toast__glyph" aria-hidden="true">
          ✓
        </span>
      ) : null}
      <p className="vx-toast__text">
        {tone === "error" ? <span className="vx-toast__title">{t("errorTitle")}</span> : null}
        {children}
      </p>
      {onDismiss ? (
        <button type="button" className="vx-close" aria-label={t("dismiss")} onClick={onDismiss}>
          <CloseGlyph />
        </button>
      ) : null}
    </div>
  );
}

type Item = { id: number; tone: ToastTone; message: string };
const Ctx = createContext<((tone: ToastTone, message: string) => void) | null>(null);

/** Renders the toast region once and gives useToast() to its subtree. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("Vox.kit");
  const [items, setItems] = useState<Item[]>([]);
  const show = useCallback((tone: ToastTone, message: string) => {
    setItems((xs) => [...xs, { id: Date.now() + Math.random(), tone, message }]);
  }, []);
  const value = useMemo(() => show, [show]);
  return (
    <Ctx.Provider value={value}>
      {children}
      <section aria-label={t("notifications")} aria-live="polite" className="vx-toasts">
        {items.map((it) => (
          <Toast key={it.id} tone={it.tone} onDismiss={() => setItems((xs) => xs.filter((x) => x.id !== it.id))}>
            {it.message}
          </Toast>
        ))}
      </section>
    </Ctx.Provider>
  );
}

export function useToast() {
  const show = useContext(Ctx);
  if (!show) throw new Error("useToast() needs a <ToastProvider> above it");
  return show;
}
