"use client";

// Toast: a short message at the block end / inline end of the viewport.
// Tones (v1 decision 7: no green): success = ultramarine block + check glyph,
// error = C3's .known (3 px red inline-start, red mono title, ink text),
// info = white with a 1 px ultramarine border. success/info are announced
// politely (the region is a live region); an error is role="alert".
//
// Lifetime (dismiss-timer.ts): an ERROR toast never times out, nor does an
// INFO one; both stay until dismissed. A SUCCESS toast from the provider
// leaves by itself after SUCCESS_TOAST_MS, and that timer PAUSES while the
// pointer is over the toast or focus is inside it, then resumes with the time
// left. It just disappears: no exit animation, so nothing to reduce for
// prefers-reduced-motion.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from "react";
import { useTranslations } from "next-intl";

import { CloseGlyph } from "./Dialog";
import { autoDismissMs, startDismissTimer, type DismissTimer } from "./dismiss-timer";

export type ToastTone = "info" | "success" | "error";

export function Toast({
  tone,
  children,
  onDismiss,
  timeoutMs = null,
}: {
  tone: ToastTone;
  children: ReactNode;
  onDismiss?: () => void;
  /** Leaves by itself (calls onDismiss) after this many ms of un-paused time; null = never. */
  timeoutMs?: number | null;
}) {
  const t = useTranslations("Vox.kit");
  const timer = useRef<DismissTimer | null>(null);
  const expire = useRef(onDismiss);
  useEffect(() => {
    expire.current = onDismiss;
  });
  useEffect(() => {
    if (timeoutMs === null) return;
    const tm = startDismissTimer(timeoutMs, () => expire.current?.());
    timer.current = tm;
    return () => {
      tm.cancel();
      timer.current = null;
    };
  }, [timeoutMs]);
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    // Focus moving between two elements of the same toast keeps it paused.
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) timer.current?.resume("focus");
  };
  return (
    <div
      className={`vx-toast vx-toast--${tone}`}
      role={tone === "error" ? "alert" : undefined}
      onMouseEnter={() => timer.current?.pause("hover")}
      onMouseLeave={() => timer.current?.resume("hover")}
      onFocus={() => timer.current?.pause("focus")}
      onBlur={onBlur}
    >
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
          <Toast
            key={it.id}
            tone={it.tone}
            timeoutMs={autoDismissMs(it.tone)}
            onDismiss={() => setItems((xs) => xs.filter((x) => x.id !== it.id))}
          >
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
