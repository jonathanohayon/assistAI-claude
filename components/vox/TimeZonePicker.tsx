"use client";

// F4: « Fuseau horaire » on "/compte/parametres". The current zone (the
// server's effective one, « (par défaut) » when the account has none of its
// own), then a SEARCHABLE list: a labelled combobox (WAI-ARIA 1.2 list
// autocomplete) over the browser's IANA zones (Intl.supportedValuesOf), with
// « Par défaut du site » first (= null, back to the vox default). Keyboard:
// ↓ / ↑ move, Enter picks, Escape closes; every option and the button are
// 44 px targets (--vx-hit). Saved by PATCH /api/account/time-zone
// (time-zone-client.ts); every refusal is one calm sentence.
// The site default arrives from the server as a prop: no zone is named here.
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState, type KeyboardEvent } from "react";

import { AuthNotice } from "./AuthPanel";
import { Button } from "./Button";
import { filterTimeZones, saveTimeZone, supportedTimeZones, type TimeZoneError } from "./time-zone-client";

/** The list shows at most this many matches; typing narrows it (the help line says so). */
export const TIME_ZONE_LIST_MAX = 60;

type Option = { value: string | null; label: string };

export function TimeZonePicker({
  stored,
  effective,
  siteDefault,
  zones,
  initialQuery = "",
}: {
  /** users.time_zone as stored (null = none: the site default applies). */
  stored: string | null;
  /** The zone the pages use now (the server's displayTimeZone). */
  effective: string;
  /** The vox site default (the server's SITE_DEFAULT_TIME_ZONE.vox). */
  siteDefault: string;
  /** The zones offered; omitted = this browser's (tests pass their own). */
  zones?: readonly string[];
  /** Tests only: a typed query, the list open. */
  initialQuery?: string;
}) {
  const t = useTranslations("Vox.account.settings.timeZone");
  const router = useRouter();
  const base = useId();
  const inputId = `${base}-tz`;
  const listId = `${base}-tz-list`;
  const helpId = `${base}-tz-help`;
  const errorId = `${base}-tz-error`;

  const [saved, setSaved] = useState<{ stored: string | null; effective: string }>({ stored, effective });
  const [query, setQuery] = useState(initialQuery);
  const [open, setOpen] = useState(initialQuery !== "");
  const [active, setActive] = useState(0);
  const [choice, setChoice] = useState<Option | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<TimeZoneError | null>(null);
  const [done, setDone] = useState(false);

  const all = useMemo(() => (zones ? [...zones] : supportedTimeZones()), [zones]);
  const defaultOption: Option = { value: null, label: t("siteDefault", { zone: siteDefault }) };
  const options: Option[] = useMemo(() => {
    const matches = filterTimeZones(all, query)
      .slice(0, TIME_ZONE_LIST_MAX)
      .map((z) => ({ value: z, label: z }));
    return [defaultOption, ...matches];
    // defaultOption is derived from siteDefault + the copy, both stable here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, query, siteDefault]);
  const optionId = (i: number) => `${listId}-${i}`;

  const pick = (o: Option) => {
    setChoice(o);
    setQuery(o.label);
    setOpen(false);
    setError(null);
    setDone(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      else setActive((i) => Math.min(options.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      if (open && options[active]) {
        e.preventDefault();
        pick(options[active]);
      }
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  const onSave = async () => {
    setDone(false);
    if (!choice) {
      setError("pick");
      return;
    }
    setPending(true);
    setError(null);
    const r = await saveTimeZone(choice.value, { fetch: (u, i) => fetch(u, i) });
    setPending(false);
    if (r.kind !== "ok") {
      setError(r.kind);
      return;
    }
    setSaved({ stored: r.timeZone, effective: r.effective });
    setChoice(null);
    setQuery("");
    setDone(true);
    // The server pages re-read the zone (the layout's provider, every date).
    router.refresh();
  };

  return (
    <div className="vx-acct-settings__stack vx-tz" data-tz-picker>
      <p className="vx-acct-settings__value" data-tz-current={saved.effective} data-tz-default={saved.stored === null ? "true" : "false"}>
        <bdi dir="ltr">{saved.effective}</bdi>
        {saved.stored === null ? <> {t("default")}</> : null}
      </p>
      {done ? <AuthNotice tone="info">{t("saved")}</AuthNotice> : null}
      <div className="vx-field">
        <label className="vx-field__label" htmlFor={inputId}>
          {t("search")}
        </label>
        <input
          id={inputId}
          className="vx-input vx-input--mono"
          dir="ltr"
          type="text"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && options[active] ? optionId(active) : undefined}
          aria-describedby={error ? `${helpId} ${errorId}` : helpId}
          aria-invalid={error ? true : undefined}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setChoice(null);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
        <p className="vx-field__help" id={helpId}>
          {t("searchHelp")}
        </p>
        {error ? (
          <p className="vx-field__error" id={errorId} data-tz-error={error}>
            {t(`errors.${error}`)}
          </p>
        ) : null}
        <ul id={listId} role="listbox" aria-label={t("search")} className="vx-tz__list" hidden={!open}>
          {open
            ? options.map((o, i) => (
                <li
                  key={o.value ?? ""}
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === active}
                  className="vx-tz__opt"
                  data-tz-option={o.value ?? "default"}
                  // mousedown, not click: the input's blur must not close the list first.
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(o);
                  }}
                >
                  <bdi dir="ltr">{o.label}</bdi>
                </li>
              ))
            : null}
          {open && options.length === 1 ? (
            <li role="presentation" className="vx-tz__none" data-tz-none>
              {t("noMatch")}
            </li>
          ) : null}
        </ul>
      </div>
      <div>
        <Button type="button" onClick={() => void onSave()} disabled={pending} aria-busy={pending || undefined}>
          {pending ? t("pending") : t("save")}
        </Button>
      </div>
    </div>
  );
}
