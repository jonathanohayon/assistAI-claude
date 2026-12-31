"use client";

// « Pays » above the numbers: the chosen country (flag, name, dialling code),
// then a searchable list (use-search-list.ts, as TimeZonePicker). Every
// country is listed: the ones that can be chosen, then the others under
// « Bientôt », each with its reason (they can't be chosen). A flag is loaded
// only once its row is in sight.
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { flagPath } from "@/lib/connectors/flags";

import { dialText, filterCountries, type CountryRow } from "./country-search";
import { useSearchList } from "./use-search-list";

/** Decorative (the name is beside it). `inList`: asked for once in sight; loading="lazy" would ask for ~45 rows ahead. */
function Flag({ code, inList = false }: { code: string; inList?: boolean }) {
  const [seen, setSeen] = useState(!inList);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (seen || !box.current) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true));
    io.observe(box.current);
    return () => io.disconnect();
  }, [seen]);
  const src = seen ? flagPath(code) : null;
  return (
    <span ref={box} className="vx-country__flag">
      {src ? <img src={src} width={24} height={16} alt="" decoding="async" /> : null}
    </span>
  );
}

const label = (r: CountryRow) => `${r.name} (${dialText(r.dialCode)})`;

export function CountryPicker({ id, rows, value, disabled, ownMissing = false, onChange, initialQuery = null }: {
  /** The field's id (its label is the caller's). */
  id: string;
  rows: readonly CountryRow[];
  /** The chosen country's code. */
  value: string;
  disabled: boolean;
  /** The customer's own country is known and has no number to take: said under the field. */
  ownMissing?: boolean;
  onChange: (code: string) => void;
  /** Tests only: a typed query, the list open. */
  initialQuery?: string | null;
}) {
  const t = useTranslations("Vox.account.wizard.number.countryPick");
  const base = useId();
  const listId = `${base}-list`;
  const helpId = `${base}-help`;
  const missingId = `${base}-own`;
  /** null = nothing typed: the field shows the chosen country, the list every one. */
  const [query, setQuery] = useState<string | null>(initialQuery);
  const chosen = rows.find((r) => r.code === value);
  const shown = filterCountries(rows, query ?? "");
  /** Where the chosen country sits in the whole list AS SHOWN (not in `rows`). */
  const at = Math.max(0, filterCountries(rows, "").findIndex((r) => r.code === value));
  const { open, active, show, choose, listRef, optionId, inputProps } = useSearchList({
    listId,
    count: shown.length,
    initialOpen: initialQuery !== null,
    initialActive: initialQuery === "" ? at : 0,
    onClose: () => setQuery(null),
    pick: (i) => {
      const r = shown[i];
      if (r.reason !== null) return false;
      setQuery(null);
      if (r.code !== value) onChange(r.code);
    },
  });

  const row = (r: CountryRow, i: number) => (
    <li
      key={r.code}
      id={optionId(i)}
      role="option"
      aria-selected={i === active}
      aria-disabled={r.reason === null ? undefined : true}
      className="vx-country__opt"
      data-country-option={r.code}
      data-chosen={r.code === value ? "" : undefined}
      onMouseDown={() => choose(i)}
    >
      <Flag code={r.code} inList />
      <span className="vx-country__name">{r.name}</span>
      <span className="vx-country__dial">{dialText(r.dialCode)}</span>
      {r.reason === null ? null : (
        <span className="vx-country__why">
          <span aria-hidden="true">{t(`reasons.${r.reason}`)}</span>
          <span className="vx-sr">{t(`reasonsFull.${r.reason}`)}</span>
        </span>
      )}
    </li>
  );
  /** filterCountries puts the ones that can be chosen first. */
  const openCount = shown.filter((r) => r.reason === null).length;

  return (
    <div className="vx-country" data-country={value}>
      <div className="vx-country__field">
        {query === null && chosen ? <Flag code={chosen.code} /> : null}
        <input
          id={id}
          className="vx-input"
          type="text"
          {...inputProps}
          aria-describedby={ownMissing ? `${missingId} ${helpId}` : helpId}
          disabled={disabled}
          data-typing={query === null ? undefined : ""}
          value={query ?? (chosen ? label(chosen) : "")}
          onChange={(e) => {
            setQuery(e.target.value);
            show();
          }}
          // The chosen country is selected: the first key typed replaces it.
          onFocus={(e) => e.currentTarget.select()}
          onClick={(e) => {
            if (open) return;
            e.currentTarget.select();
            show(at);
          }}
          onKeyDown={(e) => inputProps.onKeyDown(e, at)}
        />
        <div className="vx-country__pop" hidden={!open}>
          {/* mousedown on the box (its scrollbar): the field keeps the focus, the list stays open. */}
          <ul ref={listRef} id={listId} role="listbox" aria-label={t("label")} className="vx-country__list" onMouseDown={(e) => e.preventDefault()}>
            {open ? shown.slice(0, openCount).map(row) : null}
            {open && openCount < shown.length ? (
              <li role="group" aria-labelledby={`${base}-soon`} data-country-soon="">
                <p className="vx-country__head" id={`${base}-soon`}>
                  {t("soon")}
                </p>
                <ul role="none">{shown.slice(openCount).map((r, i) => row(r, openCount + i))}</ul>
              </li>
            ) : null}
          </ul>
          {open && !shown.length ? (
            <p className="vx-country__none" role="status" data-country-none>
              {t("noMatch")}
            </p>
          ) : null}
        </div>
      </div>
      {ownMissing ? (
        <p className="vx-country__own" id={missingId} data-country-own="missing">
          {t("ownMissing")}
        </p>
      ) : null}
      <p className="vx-field__help" id={helpId}>
        {t("help")}
      </p>
    </div>
  );
}
