"use client";

/**
 * CrmClient — switcher de tuiles pour l'onglet CRM fusionné (Agenda ·
 * Clients · Commandes). Reproduit le pattern de config-form.tsx :
 * une grille de cartes cliquables (Tile) qui ouvre un workspace sous la
 * grille via un state `activeTile`.
 *
 * 3 tuiles : "calendar" (réutilise CalendarSettings + CalendarTable),
 * "customers" (SheetPicker + ContactsTable) et "orders" (SheetPicker +
 * OrdersTable). Gating par feature de plan (hasCalendar / hasCrm) avec
 * bypass admin.
 */

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";

import { Switch } from "@/components/bricks/Switch";
import { ConnectGoogleLink } from "@/components/ConnectGoogleLink";

import { CalendarSettings } from "../calendar/calendar-settings";
import { CalendarTable } from "../calendar/calendar-table";
import { SyncNowButton } from "../calendar/sync-button";
import { ContactsTable } from "../contacts/contacts-table";
import { Tile, type TileDef } from "../config/shared-ui";

import { OrdersTable } from "./orders-table";
import { SheetPicker } from "./sheet-picker";

interface CalendarEvent {
  id: string;
  summary: string;
  start: string;
  end: string;
  description: string;
  link: string;
}

interface Contact {
  rowIndex: number;
  timestamp: string;
  name: string;
  phone: string;
  email: string;
  notes: string;
}

type TileId = "calendar" | "customers" | "orders";

type Toggles = { calendar: boolean; customers: boolean; orders: boolean };

/** Switch on/off d'une capacité agent (style aligné sur les toggles notifs). `error`: the last change was not saved. */
function AgentToggle({
  id,
  on,
  busy,
  error,
  onChange,
  label,
  aria,
}: {
  id: string;
  on: boolean;
  busy: boolean;
  error: string | null;
  onChange: (v: boolean) => void;
  label: string;
  aria: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-white px-3 py-2">
        <span
          className={`text-[11px] font-medium ${
            on ? "text-[#0e7490]" : "text-[var(--color-muted-foreground)]"
          }`}
        >
          {label}
        </span>
        {/* Never disabled while it saves: a disabled button would lose the keyboard. */}
        <Switch
          checked={on}
          onCheckedChange={(next) => onChange(next)}
          aria-label={aria}
          aria-describedby={error ? `${id}-error` : undefined}
          busy={busy}
        />
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="px-1 text-xs text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

// Keyframes consommées par <Tile> (anim-bounce-in) et le workspace
// (anim-fade-up). Elles vivent normalement dans CONFIG_FORM_CSS, injecté
// par config-form.tsx — la page CRM ne montant pas ce form, on réinjecte
// ici le strict nécessaire (+ garde prefers-reduced-motion).
const CRM_ANIM_CSS = `
        @keyframes crm-fade-up {
          from { opacity: 0; transform: translateY(16px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes crm-bounce-in {
          0% { opacity: 0; transform: scale(0.92); }
          60% { transform: scale(1.02); }
          100% { opacity: 1; transform: scale(1); }
        }
        .anim-fade-up { animation: crm-fade-up 0.6s ease-out backwards; }
        .anim-bounce-in { animation: crm-bounce-in 0.5s cubic-bezier(0.34, 1.56, 0.64, 1) backwards; }
        @media (prefers-reduced-motion: reduce) {
          .anim-fade-up, .anim-bounce-in { animation: none !important; }
        }
`;

export function CrmClient({
  events,
  timeZone,
  contacts,
  googleConnected,
  tokenExpired,
  selectedCalendarId,
  hasCalendar,
  hasCrm,
  isAdmin,
}: {
  events: CalendarEvent[];
  /** The account's zone, for the calendar's hours. */
  timeZone: string;
  contacts: Contact[];
  googleConnected: boolean;
  tokenExpired: boolean;
  selectedCalendarId: string;
  hasCalendar: boolean;
  hasCrm: boolean;
  isAdmin: boolean;
}) {
  const t = useTranslations("DashboardCrm");
  const tSave = useTranslations("Bricks");

  const showCalendar = hasCalendar || isAdmin;
  const showCrm = hasCrm || isAdmin;

  // Toggles "capacité agent" par tuile (calendar/customers/orders). Pilotent
  // les tools + le prompt côté worker via /api/agent/config.
  const [toggles, setToggles] = useState<Toggles | null>(null);
  // The switch shows what was saved: `saving` while the server answers, `unsaved` when it did not take the change.
  const inFlight = useRef(new Set<keyof Toggles>());
  const [saving, setSaving] = useState<Partial<Toggles>>({});
  const [unsaved, setUnsaved] = useState<Partial<Toggles>>({});
  useEffect(() => {
    fetch("/api/dashboard/tile-toggles", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.toggles && setToggles(d.toggles))
      .catch(() => {});
  }, []);

  const setToggle = async (key: keyof Toggles, value: boolean) => {
    // One save at a time per switch: a press during the save does nothing.
    if (inFlight.current.has(key)) return;
    inFlight.current.add(key);
    const show = (on: boolean) => setToggles((prev) => (prev ? { ...prev, [key]: on } : prev));
    show(value);
    setSaving((s) => ({ ...s, [key]: true }));
    setUnsaved((s) => ({ ...s, [key]: false }));
    // The value the server says it holds; null: no 200, or an answer that does not say.
    const saved = await fetch("/api/dashboard/tile-toggles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [key]: value }),
    })
      .then(async (r) => (r.status === 200 ? ((await r.json()) as { toggles?: Partial<Toggles> })?.toggles?.[key] : null))
      .catch(() => null);
    const known = typeof saved === "boolean";
    // This switch only: another one's save may still be on its way.
    show(known ? saved : !value);
    setUnsaved((s) => ({ ...s, [key]: !known }));
    setSaving((s) => ({ ...s, [key]: false }));
    inFlight.current.delete(key);
  };

  const toggleKeyFor = (id: TileId): keyof Toggles =>
    id === "calendar" ? "calendar" : id === "customers" ? "customers" : "orders";

  // ── Métadata des tuiles (même structure que config-form.tsx) ─────────
  const TILES = useMemo<(TileDef & { id: TileId })[]>(() => {
    const all: (TileDef & { id: TileId; gated: boolean })[] = [
      {
        id: "calendar",
        label: t("tileCalendarLabel"),
        tagline: t("tileCalendarTagline"),
        summary: t("tileCalendarSummary", { count: events.length }),
        accent: "from-[#06b6d4] to-[#0e7490]",
        gated: showCalendar,
        icon: (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
            <rect x="3" y="4" width="18" height="18" rx="2" />
            <path d="M16 2v4M8 2v4M3 10h18" />
          </svg>
        ),
      },
      {
        id: "customers",
        label: t("tileCustomersLabel"),
        tagline: t("tileCustomersTagline"),
        summary: t("tileCustomersSummary", {
          count: contacts.filter((c) => c.name || c.phone || c.email).length,
        }),
        accent: "from-[#be185d] to-[#ec4899]",
        gated: showCrm,
        icon: (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
            <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
          </svg>
        ),
      },
      {
        id: "orders",
        label: t("tileOrdersLabel"),
        tagline: t("tileOrdersTagline"),
        summary: t("tileOrdersSummary"),
        accent: "from-[#f59e0b] to-[#b45309]",
        gated: showCrm,
        icon: (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
            <path d="M9 2h6a1 1 0 0 1 1 1v1h2a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2V3a1 1 0 0 1 1-1z" />
            <path d="M9 12h6M9 16h6M9 8h.01" />
          </svg>
        ),
      },
    ];
    return all
      .filter((tile) => tile.gated)
      .map((tile): TileDef & { id: TileId } => ({
        id: tile.id,
        label: tile.label,
        tagline: tile.tagline,
        summary: tile.summary,
        accent: tile.accent,
        icon: tile.icon,
      }));
  }, [t, events.length, contacts, showCalendar, showCrm]);

  // Tuile active par défaut : la 1re visible (calendar quand dispo, sinon
  // la 1re tuile CRM). null si aucune tuile n'est accessible.
  const [activeTile, setActiveTile] = useState<TileId | null>(
    TILES[0]?.id ?? null,
  );

  const active = TILES.find((tile) => tile.id === activeTile) ?? null;

  // Aucune tuile visible (ni calendar ni CRM, et pas admin) → message.
  if (TILES.length === 0) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        {t("noFeatureAvailable")}
      </div>
    );
  }

  return (
    <div>
      <style>{CRM_ANIM_CSS}</style>

      {/* Intro : explique les 3 options au-dessus des tuiles. */}
      <div className="mb-5 rounded-2xl border border-[var(--color-border)] bg-[var(--color-muted)]/30 p-4 sm:p-5">
        <p className="text-sm text-[var(--color-muted-foreground)]">
          {t("introLead")}
        </p>
        <ul className="mt-2 space-y-1 text-sm">
          {TILES.map((tile) => {
            const introKey =
              tile.id === "calendar"
                ? "introCalendar"
                : tile.id === "customers"
                  ? "introCustomers"
                  : "introOrders";
            return (
              <li key={tile.id} className="flex flex-wrap gap-x-1.5">
                <span className="font-semibold text-[var(--color-foreground)]">
                  {tile.label}
                </span>
                <span className="text-[var(--color-muted-foreground)]">
                  — {t(introKey)}
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      {/* ── Grille de tuiles (style config-form) + toggle agent ──────── */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {TILES.map((tile, i) => {
          const key = toggleKeyFor(tile.id);
          const on = toggles ? toggles[key] : false;
          return (
            <div key={tile.id} className="flex flex-col gap-2">
              <Tile
                tile={tile}
                active={activeTile === tile.id}
                onClick={() =>
                  setActiveTile((curr) => (curr === tile.id ? null : tile.id))
                }
                delay={120 + i * 60}
              />
              {toggles && (
                <AgentToggle
                  id={`crm-${key}`}
                  on={on}
                  busy={saving[key] === true}
                  error={unsaved[key] ? tSave("developerModeSaveError") : null}
                  onChange={(v) => void setToggle(key, v)}
                  label={on ? t("agentEnabledLabel") : t("agentDisabledLabel")}
                  aria={t("agentToggleAria")}
                />
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] text-[var(--color-muted-foreground)]">
        {t("agentToggleHint")}
      </p>

      {/* ── Workspace de la tuile active ─────────────────────────────── */}
      {active && (
        <div
          key={active.id}
          className="anim-fade-up mt-5 overflow-hidden rounded-[2rem] border border-[var(--color-border)] bg-white shadow-sm"
        >
          <header className="flex items-center justify-between gap-3 border-b border-[var(--color-border)] bg-[var(--color-muted)]/30 px-6 py-4 sm:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${active.accent} text-white shadow-md`}
              >
                {active.icon}
              </span>
              <div className="min-w-0">
                <h2 className="font-display text-lg tracking-tight text-[var(--color-foreground)] sm:text-xl">
                  {active.label}
                </h2>
                <p className="truncate text-xs text-[var(--color-muted-foreground)]">
                  {active.summary}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveTile(null)}
              aria-label={t("closeAria")}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-[var(--color-muted-foreground)] shadow-sm transition-all hover:bg-red-50 hover:text-[var(--color-destructive)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="h-4 w-4" aria-hidden>
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </header>

          <div className="px-6 py-6 sm:px-8 sm:py-7">
            {!googleConnected ? (
              <div className="flex flex-col items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
                <p>{t("googleNotConnected")}</p>
                <ConnectGoogleLink returnTo="/dashboard/clients" className="rounded-full bg-[var(--color-foreground)] px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-[var(--color-primary)]">
                  {t("connectButton")}
                </ConnectGoogleLink>
              </div>
            ) : active.id === "calendar" ? (
              <>
              {/* Manual Calendar → Sheet sync, as on the old /dashboard/calendar
                  page: shown whenever Google is connected (expired token included). */}
              <div className="mb-4 flex justify-end">
                <SyncNowButton />
              </div>
              {tokenExpired ? (
                <div className="flex flex-col items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
                  <p>{t("tokenExpired")}</p>
                  <ConnectGoogleLink returnTo="/dashboard/clients" className="rounded-full bg-[var(--color-foreground)] px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-[var(--color-primary)]">
                    {t("reconnectButton")}
                  </ConnectGoogleLink>
                </div>
              ) : (
                <>
                  <CalendarSettings initialSelectedId={selectedCalendarId} />
                  <CalendarTable initialEvents={events} timeZone={timeZone} />
                </>
              )}
              </>
            ) : active.id === "customers" ? (
              <div className="space-y-5">
                <SheetPicker type="customers" />
                {tokenExpired ? (
                  <div className="flex flex-col items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
                    <p>{t("tokenExpired")}</p>
                    <ConnectGoogleLink returnTo="/dashboard/clients" className="rounded-full bg-[var(--color-foreground)] px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-[var(--color-primary)]">
                      {t("reconnectButton")}
                    </ConnectGoogleLink>
                  </div>
                ) : (
                  <ContactsTable initial={contacts} />
                )}
              </div>
            ) : (
              <div className="space-y-5">
                <SheetPicker type="orders" />
                <OrdersTable />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
