"use client";

/**
 * Location editor (Knowledge brick): CentreEditDrawer, a dialog with the
 * name, address and the weekly hours grid (WeeklyHoursGrid: open/closed
 * toggle, times, "apply to the other days").
 *
 * A modal dialog through lib/use-modal-dialog.ts: focus on (and the text of)
 * its first field, every Tab trapped, Escape closes, focus back on the row
 * that opened it, the page behind inert. It closes by Escape, its X, Done, or
 * a click on the backdrop.
 *
 * Used by: components/bricks/knowledge/SheetCard.tsx.
 */

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { useModalDialog } from "@/lib/use-modal-dialog";

import { Switch } from "@/components/bricks/Switch";
import { trackBarHeights } from "@/lib/ui/bar-height-vars";

import { isHoursValid, weekdayLabel } from "./formatting";
import {
  WEEKDAY_ORDER,
  type BusinessCentre,
  type DayHours,
  type Translator,
  type WeekDay,
  type WeeklyHours,
} from "./types";

export function CentreEditDrawer({
  centre,
  onPatch,
  onDelete,
  onClose,
  t,
}: {
  centre: BusinessCentre;
  onPatch: (partial: Partial<BusinessCentre>) => void;
  onDelete: () => void;
  onClose: () => void;
  t: Translator;
}) {
  const firstInputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLElement>(null);
  const footRef = useRef<HTMLElement>(null);

  // The sticky header and footer cover the scroll area's edges: their REAL
  // heights go on the panel (--drawer-head-h / --drawer-foot-h), which its
  // scroll-padding reads, so a control reached by Tab (the last days' switches,
  // under the Done / Delete footer: run 2 of 92-switches) scrolls clear of them.
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    return trackBarHeights(panel, [
      { el: headRef.current, varName: "--drawer-head-h" },
      { el: footRef.current, varName: "--drawer-foot-h" },
    ]);
  }, []);
  const titleId = `centre-drawer-title-${centre.id}`;

  // Escape, the Tab trap, focus in on the first field and back on the opener, the page behind inert:
  // the shared hook. Mounted = open.
  useModalDialog(true, panelRef, onClose, firstInputRef);
  // The first field's text selected on open (the hook has focused it).
  useEffect(() => {
    firstInputRef.current?.select();
  }, []);

  const patchHours = (day: WeekDay, partial: Partial<DayHours>) => {
    onPatch({
      hours: { ...centre.hours, [day]: { ...centre.hours[day], ...partial } },
    });
  };

  const applyToOpenDays = (sourceDay: WeekDay) => {
    const src = centre.hours[sourceDay];
    if (!src.open) return;
    const next: WeeklyHours = { ...centre.hours };
    for (const d of WEEKDAY_ORDER) {
      if (d === sourceDay) continue;
      if (next[d].open) {
        next[d] = { ...next[d], openTime: src.openTime, closeTime: src.closeTime };
      }
    }
    onPatch({ hours: next });
  };

  // Portal: the settings panel has a transform and backdrop-filter, which
  // trap a `fixed` overlay inside it (below the header and the save dock).
  return createPortal(
    <div
      className="overlay-anim fixed inset-0 z-50 bg-black/40 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="presentation"
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-labelledby={titleId}
        data-drawer-scroll=""
        className="drawer-anim fixed right-0 top-0 flex h-full w-full max-w-[520px] scroll-pt-[var(--drawer-head-h,0px)] scroll-pb-[var(--drawer-foot-h,0px)] flex-col overflow-y-auto bg-white shadow-2xl"
      >
        <header ref={headRef} className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-[#e2e8f0] bg-white/95 px-5 py-4 backdrop-blur">
          <div className="min-w-0">
            <h3
              id={titleId}
              className="text-base font-extrabold tracking-tight text-[#18181b]"
            >
              {centre.name
                ? t("businessDrawerTitleEdit", { name: centre.name })
                : t("businessDrawerTitleNew")}
            </h3>
            <p className="text-[11px] text-[#94a3b8]">
              {t("businessDrawerSubtitle")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("businessDrawerCloseAria")}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white text-[#475569] transition-all hover:bg-[#fee2e2] hover:text-[#dc2626] focus-visible:focus-ring"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="h-4 w-4">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </header>

        <div className="flex-1 space-y-6 px-5 py-5">
          <div className="space-y-4">
            <div>
              <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-[#78350f]">
                {t("businessDrawerNameLabel")}
              </label>
              <input
                ref={firstInputRef}
                type="text"
                value={centre.name}
                onChange={(e) => onPatch({ name: e.target.value })}
                placeholder={t("businessDrawerNamePlaceholder")}
                className="w-full min-h-[44px] rounded-xl border border-[#e2e8f0] bg-white px-3.5 py-2.5 text-sm text-[#18181b] shadow-xs transition-colors placeholder:text-[#cbd5e1] focus:border-[#f59e0b] focus-visible:focus-ring"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-[#78350f]">
                {t("businessDrawerAddressLabel")}
              </label>
              <input
                type="text"
                value={centre.address}
                onChange={(e) => onPatch({ address: e.target.value })}
                placeholder={t("businessDrawerAddressPlaceholder")}
                className="w-full min-h-[44px] rounded-xl border border-[#e2e8f0] bg-white px-3.5 py-2.5 text-sm text-[#18181b] shadow-xs transition-colors placeholder:text-[#cbd5e1] focus:border-[#f59e0b] focus-visible:focus-ring"
              />
            </div>
          </div>

          <div>
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <h4 className="text-sm font-extrabold tracking-tight text-[#18181b]">
                {t("businessDrawerHoursTitle")}
              </h4>
              <p className="text-[10px] text-[#94a3b8]">
                {t("businessDrawerHoursHint")}
              </p>
            </div>
            <WeeklyHoursGrid
              hours={centre.hours}
              onPatch={patchHours}
              onApplyToOthers={applyToOpenDays}
              t={t}
            />
          </div>
        </div>

        <footer ref={footRef} data-drawer-foot="" className="sticky bottom-0 z-10 border-t border-[#e2e8f0] bg-white/95 px-5 py-4 backdrop-blur">
          <div className="flex flex-col gap-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-br from-[#b45309] to-[#b45309] px-4 py-2.5 text-sm font-semibold text-white shadow-md transition-all hover:scale-[1.02] hover:shadow-lg active:scale-[0.98]"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                <polyline points="20 6 9 17 4 12" />
              </svg>
              {t("businessDrawerDone")}
            </button>
            <button
              type="button"
              onClick={() => {
                if (
                  typeof window !== "undefined" &&
                  !window.confirm(
                    t("businessDrawerDeleteConfirm", {
                      name: centre.name || t("businessDrawerDeleteFallback"),
                    }),
                  )
                ) {
                  return;
                }
                onDelete();
                onClose();
              }}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5">
                <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
              </svg>
              {t("businessDrawerDelete")}
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

// ─── WeeklyHoursGrid ─────────────────────────────────────────────────────
//
// Fit at 390 (VP 15/12): each time input is at least 6.5rem (104 px) wide.
// Its content box (104 - px-2 16 - border 2 = 86 px) holds « 00:00 » in the
// 12 px mono font (5 × 0.6em = 36 px; Linux DejaVu Sans Mono 0.602em: 36.1 px)
// + Chromium's clock icon (~26 px: the old 55 px box showed 4 of the 5 glyphs)
// + 24 px headroom for wider fonts. Two of them do not fit beside the label,
// the switch, the arrow and the copy button below 640 px (a 390 drawer row has
// 324 px; that needs 2 × 104 + 177), so below `sm` the times wrap to their own
// row under the day label (order-last + basis-full) and the copy button stays
// on the first row, at its end (ms-auto: mirrored in RTL). From `sm` one row.
// The times are LTR in every locale (dir="ltr": the mono font in Hebrew too).

export function WeeklyHoursGrid({
  hours,
  onPatch,
  onApplyToOthers,
  t,
}: {
  hours: WeeklyHours;
  onPatch: (day: WeekDay, partial: Partial<DayHours>) => void;
  onApplyToOthers: (sourceDay: WeekDay) => void;
  t: Translator;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {WEEKDAY_ORDER.map((d) => {
        const day = hours[d];
        const valid = isHoursValid(day);
        const labels = weekdayLabel(t, d);
        return (
          <div
            key={d}
            className={`flex flex-col gap-2 rounded-xl border px-3 py-2.5 transition-colors ${
              day.open
                ? "border-[#e2e8f0] bg-white"
                : "border-[#f1f5f9] bg-[#f8fafc]"
            } ${!valid ? "border-[#dc2626] bg-[#fef2f2]" : ""}`}
          >
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
              <span className="w-9 shrink-0 text-[11px] font-bold uppercase tracking-wider text-[#475569]">
                {labels.short}
              </span>

              <Switch
                checked={day.open}
                onCheckedChange={() => onPatch(d, { open: !day.open })}
                aria-label={`${labels.long} ${day.open ? t("businessHoursOpen") : t("businessHoursClosed")}`}
                tone="green"
              />

              <div data-hours-times="" className="order-last flex basis-full items-center gap-2.5 sm:order-none sm:flex-1">
                <input
                  type="time"
                  dir="ltr"
                  value={day.openTime}
                  onChange={(e) => onPatch(d, { openTime: e.target.value })}
                  disabled={!day.open}
                  aria-label={t("businessHoursOpenTimeAria", { day: labels.long })}
                  className="min-h-[40px] min-w-[6.5rem] flex-1 rounded-lg border border-[#e2e8f0] bg-white px-2 py-1.5 text-xs font-mono text-[#18181b] shadow-xs transition-colors focus:border-[#f59e0b] focus-visible:focus-ring disabled:cursor-not-allowed disabled:bg-[#f1f5f9] disabled:opacity-50"
                />
                <span aria-hidden="true" className="inline-block text-[11px] text-[#94a3b8] rtl:rotate-180">→</span>
                <input
                  type="time"
                  dir="ltr"
                  value={day.closeTime}
                  onChange={(e) => onPatch(d, { closeTime: e.target.value })}
                  disabled={!day.open}
                  aria-label={t("businessHoursCloseTimeAria", { day: labels.long })}
                  className="min-h-[40px] min-w-[6.5rem] flex-1 rounded-lg border border-[#e2e8f0] bg-white px-2 py-1.5 text-xs font-mono text-[#18181b] shadow-xs transition-colors focus:border-[#f59e0b] focus-visible:focus-ring disabled:cursor-not-allowed disabled:bg-[#f1f5f9] disabled:opacity-50"
                />
              </div>

              <button
                type="button"
                onClick={() => onApplyToOthers(d)}
                disabled={!day.open}
                title={t("businessHoursApplyToOthersTitle")}
                aria-label={t("businessHoursApplyToOthersAria", { day: labels.long })}
                className="ms-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#e2e8f0] bg-white text-[#0e7490] transition-colors hover:border-[#0e7490] hover:bg-[#ecfeff] disabled:cursor-not-allowed disabled:opacity-30 sm:ms-0"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5">
                  <rect x="9" y="9" width="13" height="13" rx="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
              </button>
            </div>
            {!valid && (
              <p className="pl-11 text-[10px] font-medium text-[#dc2626]">
                {t("businessHoursInconsistent")}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
