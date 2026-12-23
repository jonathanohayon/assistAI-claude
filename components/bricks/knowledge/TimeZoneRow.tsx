"use client";

// « Fuseau horaire » in the company sheet, under the locations: the hours are
// each location's, the zone is the account's, so it shows once. It saves on
// its own, never with the page's save bar. Absent until the server says the
// account may change it. Logic: time-zone-ui.ts.
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { HINT, LABEL } from "@/components/bricks/controls";
import { saveTimeZone, supportedTimeZones, type TimeZoneError } from "@/components/vox/time-zone-client";
import { useSearchList } from "@/components/vox/use-search-list";

import { BUTTON, GHOST, INPUT } from "./styles";
import { clocksDiffer, dismissKey, loadBookings, loadZone, searchZones, within, zoneOptions, zoneText, zoneToPropose } from "./time-zone-ui";

/** The list shows at most this many matches; typing narrows it. */
const LIST_MAX = 60;
/** How long a save waits for the number of booked appointments. */
const BOOKINGS_WAIT_MS = 1500;

const browserFetch = (u: string, i?: RequestInit) => fetch(u, i);

const stored = (key: string) => {
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
};

export function TimeZoneRow() {
  const t = useTranslations("KnowledgeBrick.timeZone");
  const locale = useLocale();
  const base = useId();
  const [zone, setZone] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [proposed, setProposed] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [choice, setChoice] = useState<string | null>(null);
  const [warning, setWarning] = useState<{ zone: string; count: number | null } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<TimeZoneError | null>(null);
  const [done, setDone] = useState(false);
  const bookings = useRef<Promise<number | null> | null>(null);
  const row = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let gone = false;
    void loadZone(browserFetch).then((z) => {
      if (gone || !z) return;
      const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
      setNow(Date.now());
      setZone(z);
      setProposed(zoneToPropose(device, z, stored(dismissKey(device, z))));
    });
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      gone = true;
      clearInterval(tick);
    };
  }, []);

  const options = useMemo(() => (open ? zoneOptions(supportedTimeZones(), locale) : []), [open, locale]);
  const shown = useMemo(() => searchZones(options, choice ? "" : query).slice(0, LIST_MAX), [options, query, choice]);
  const pick = (i: number) => {
    setChoice(shown[i].zone);
    setQuery(`${shown[i].city}, ${shown[i].name}`);
    setError(null);
  };
  const listId = `${base}-list`;
  const { open: listOpen, active, show, choose, listRef, optionId, inputProps } = useSearchList({ listId, count: shown.length, pick });

  if (!zone) return null;

  const close = () => {
    setOpen(false);
    setChoice(null);
    setQuery("");
    setWarning(null);
    setError(null);
    requestAnimationFrame(() => row.current?.focus());
  };
  const readBookings = () => (bookings.current ??= loadBookings(browserFetch));
  const edit = () => {
    setDone(false);
    setOpen(true);
    void readBookings();
  };

  const save = async (next: string) => {
    setPending(true);
    const r = await saveTimeZone(next, { fetch: browserFetch });
    setPending(false);
    setWarning(null);
    if (r.kind !== "ok") return setError(r.kind);
    bookings.current = null;
    setZone(r.effective);
    setNow(Date.now());
    setProposed(null);
    setDone(true);
    close();
  };
  /** Every save goes through here: booked appointments are announced first. */
  const ask = async (next: string | null) => {
    setDone(false);
    if (!next) return setError("pick");
    setError(null);
    if (!clocksDiffer(zone, next)) return save(next);
    setPending(true);
    const count = await within(readBookings(), BOOKINGS_WAIT_MS);
    setPending(false);
    if (count === 0) return save(next);
    setWarning({ zone: next, count });
  };
  const keep = () => {
    try {
      localStorage.setItem(dismissKey(Intl.DateTimeFormat().resolvedOptions().timeZone, zone), "1");
    } catch {
      // Storage refused: hidden for this visit only.
    }
    setProposed(null);
  };

  const name = zoneText(zone, locale);
  const time = new Intl.DateTimeFormat(locale, { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(now);
  const inputId = `${base}-input`;
  const errorId = `${base}-error`;
  const primary = `${BUTTON} max-sm:w-full`;
  const ghost = `${GHOST} max-sm:w-full disabled:cursor-not-allowed disabled:opacity-60`;

  const current = (
    <span className="block min-w-0 flex-1" data-time-zone={zone}>
      <span className="block text-[#475569]">
        <span className="font-semibold text-[#18181b]">{t("title")}</span>
        <span className="text-[#94a3b8]"> · </span>
        {t("now", { time })}
      </span>
      <bdi className="block text-[#475569]">{name}</bdi>
    </span>
  );

  return (
    <li data-time-zone-row className="border-t border-[#f1f5f9] px-4 py-2">
      {open ? (
        <p className="flex min-h-11 items-center text-sm">{current}</p>
      ) : (
        <button
          ref={row}
          type="button"
          onClick={edit}
          disabled={pending}
          className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg text-start text-sm hover:bg-[#f8fafc] focus-visible:focus-ring"
        >
          {current}
          <span className="shrink-0 font-semibold text-[#0e7490]">{t("change")}</span>
        </button>
      )}

      {done && (
        <p role="status" className="mt-1 text-sm font-semibold text-[#047857]">
          {t("saved")}
        </p>
      )}

      {proposed && !open && !warning && (
        <div data-time-zone-proposal className="mt-2 rounded-xl bg-[#ecfeff] px-3 py-2.5 text-sm text-[#18181b]">
          <p>{t("deviceZone", { zone: zoneText(proposed, locale) })}</p>
          <p>{t("accountZone", { zone: name })}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={ghost} disabled={pending} onClick={() => void ask(proposed)}>
              {pending ? t("pending") : t("useDevice")}
            </button>
            <button type="button" className={ghost} disabled={pending} onClick={keep}>
              {t("keep")}
            </button>
          </div>
        </div>
      )}

      {open && (
      <div className="pt-1">
        <label htmlFor={inputId} className={LABEL}>
          {t("search")}
        </label>
        <p id={`${base}-help`} className={HINT}>
          {t("searchHelp")}
        </p>
        <input
          id={inputId}
          autoFocus
          type="text"
          dir="auto"
          className={`${INPUT} mt-1 min-h-11`}
          {...inputProps}
          onKeyDown={(e) => {
            // Never the page's own save.
            if (e.key === "Enter") e.preventDefault();
            inputProps.onKeyDown(e);
          }}
          aria-describedby={`${base}-help${error ? ` ${errorId}` : ""}`}
          aria-invalid={error ? true : undefined}
          value={query}
          disabled={pending || !!warning}
          onFocus={() => show()}
          onChange={(e) => {
            setQuery(e.target.value);
            setChoice(null);
            show();
          }}
        />
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={t("search")}
          hidden={!listOpen}
          className="mt-1 max-h-60 overflow-y-auto rounded-xl border border-[#e2e8f0] bg-white py-1"
        >
          {listOpen &&
            shown.map((o, i) => (
              <li
                key={o.zone}
                id={optionId(i)}
                role="option"
                aria-selected={i === active}
                data-zone-option={o.zone}
                // One highlight: the mouse moves the keyboard's own.
                onMouseMove={() => i !== active && show(i)}
                // mousedown: the input's blur must not close the list first.
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(i);
                }}
                className={`flex min-h-11 cursor-pointer flex-col justify-center px-3 py-1 text-sm ${i === active ? "bg-[#f1f5f9]" : ""}`}
              >
                <span className="font-semibold text-[#18181b]">
                  <bdi>{o.city}</bdi>
                </span>
                <span className="text-xs text-[#475569]">
                  <bdi>{o.name}</bdi>
                </span>
              </li>
            ))}
          {listOpen && shown.length === 0 && (
            <li role="presentation" className="px-3 py-2 text-sm text-[#475569]">
              {t("noMatch")}
            </li>
          )}
        </ul>
        <p className={HINT}>{t("hint")}</p>
        {!warning && (
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={primary} disabled={pending} onClick={() => void ask(choice)}>
              {pending ? t("pending") : t("save")}
            </button>
            <button type="button" className={ghost} disabled={pending} onClick={close}>
              {t("cancel")}
            </button>
          </div>
        )}
      </div>
      )}

      {warning && (
        <div role="alert" data-time-zone-warning className="mt-2 rounded-xl border border-[#fde68a] bg-[#fffbeb] px-3 py-2.5 text-sm text-[#78350f]">
          <p className="font-semibold">{t("newZone", { zone: zoneText(warning.zone, locale) })}</p>
          <p>{warning.count === null ? t("bookedUnknown") : t("booked", { n: warning.count })}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={primary} disabled={pending} onClick={() => void save(warning.zone)}>
              {pending ? t("pending") : t("save")}
            </button>
            <button type="button" className={ghost} disabled={pending} onClick={() => setWarning(null)}>
              {t("cancel")}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p id={errorId} role="alert" data-time-zone-error={error} className="mt-2 text-sm text-[#b91c1c]">
          {t(`errors.${error}`)}
        </p>
      )}
    </li>
  );
}
