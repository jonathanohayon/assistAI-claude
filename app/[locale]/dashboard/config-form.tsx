"use client";

/**
 * ConfigForm — orchestrateur du dashboard de configuration du tenant.
 *
 * Ce fichier ne contient plus que :
 * - l'état global du formulaire (FormState) + le PUT de sauvegarde
 *   (/api/dashboard/config, ou /api/admin/configs/{asUserId} en mode admin)
 * - la grille de tuiles (métadata TILES, ordre persisté en localStorage,
 *   drag & drop) et l'ouverture du workspace de la tuile active
 * - le dock de sauvegarde flottant + la modal d'upsell campagnes
 *
 * Tout le reste est découpé dans app/[locale]/dashboard/config/ :
 * types.ts, formatting.ts, personality-constants.tsx, config-form-css.ts,
 * hero-section.tsx, shared-ui.tsx, les 5 panels (voice/persona/notifs/
 * business/channels) et les sections business (centres, services, modal).
 *
 * Les exports historiques (DEFAULT_BUSINESS, types Business*, AdminBadge…)
 * sont ré-exportés en bas de fichier pour les importeurs externes.
 */

import { useLocale, useTranslations } from "next-intl";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";

import { LiveTestPanelLK } from "@/components/LiveTestPanelLK";
import { WHATSAPP_VOICE_AVAILABLE } from "@/lib/channels/contract";
import type { PromptBlock } from "@/lib/agent-prompt-preview";

import { PromptPreview } from "./prompt-preview";
import { UpsellModal } from "./campaigns/upsell-modal";
// Client-safe module: importing a VALUE from lib/plan-features would bundle
// its tool-name descriptions into the tenant's dashboard chunks.
import { canUseOutboundCampaigns } from "@/lib/outbound-access";
import type { PlanFeatures } from "@/lib/plan-features";
import type { Door } from "@/lib/door-values";
import { TILE_ORDER_KEY } from "@/lib/doors-ui";
import { outboundPlanName } from "@/lib/outbound-plan";
import { gridTiles } from "./config/tile-grid";
import {
  mergeSectionOrder,
  sectionGridClass,
  sectionTileSize,
  sectionShowsHero,
  sectionShowsSaveDock,
  sectionShowsTiles,
  liveTestColumn,
  OPEN_PANEL_SPAN,
  tileInSection,
  type ConfigSection,
} from "./config/sections";

import { InheritAdminField } from "./config/inherit-admin-field";
import { ChannelsPanel } from "./config/channels-panel";
import { CONFIG_FORM_CSS } from "./config/config-form-css";
import { HeroSection } from "./config/hero-section";
import { NotifsPanel } from "./config/notifs-panel";
import {
  ownerEmailClientIssue,
  ownerEmailSaveBody,
  ownerEmailSaveError,
  ownerEmailCardMode,
  ownerEmailUrl,
  type OwnerEmailErrorKey,
  type OwnerEmailSettings,
} from "./config/owner-email";
import { parseRecapEmailConfirmation, type RecapEmailConfirmation } from "./config/owner-email-confirm";
import { PersonaPanel } from "./config/persona-panel";
import { personaTileSummary } from "./config/persona-tile-summary";
import { INTENT_EVENTS, STICKY_HEADER_ATTR, TILE_HEADING_ATTR, TILE_PANEL_ATTR, holdStep, liveRevealTarget, planTileReveal, revealDurationMs, revealFinalFrame, revealScrollAt, shouldReveal, yieldsToIntent } from "./config/tile-reveal";
import { AdminBadge, Tile, type TileDef } from "./config/shared-ui";
import type {
  ChannelNumber,
  DashboardStats,
  FormState,
} from "./config/types";
import { moduleLocale, ReceptionVoiceModule } from "@/components/bricks/voice/ReceptionVoiceModule";
import { receptionSummaryText, receptionVoiceFieldErrors } from "@/components/voice-module-adapters/reception";
import { useVoiceName } from "@/lib/use-voice-label";
import {
  LEGACY_INBOUND_PERSONA_FIELDS,
  personaPatch,
  personaSaveIssue,
  personaToInboundColumns,
  withPersonaConfig,
} from "@/components/bricks/persona/persona-ui";
import { personaFromInbound } from "@/lib/persona/adapters";
import { GREETING_VARIABLES, type Persona } from "@/lib/persona/contract";
import { hydrateVoice, voicePatch, type ServedVoiceChoice } from "@/components/bricks/voice/voice-ui";
import { receptionVoiceDirty } from "@/components/voice-module-adapters/reception-test";
import { withVoiceConfig } from "@/components/bricks/voice/legacy-fields";
import type { ClientVoice } from "@/components/bricks/voice/voice-client";
import { KnowledgeBrick } from "@/components/bricks/knowledge/KnowledgeBrick";
import { ToolsBrick } from "@/components/bricks/tools/ToolsBrick";
import {
  activeCount,
  toolsSaveBody,
  type ScreenTools as Tools,
  type ToolsResponse,
} from "@/components/bricks/tools/tools-ui";
import { SessionPreview } from "@/components/bricks/knowledge/SessionPreview";
import { businessFromSheet, sheetEmailInvalid, sheetFromBusiness, sheetPatch, sheetSaveIssues, type SheetIssue } from "@/components/bricks/knowledge/knowledge-ui";
import type { CompanySheet } from "@/lib/knowledge/contract";
import { PERSONA_LANGUAGES } from "@/lib/persona/contract";

// ─── Ordre des tuiles (préférence de layout perso, par navigateur) ───────
// L'ordre des tuiles est purement cosmétique → localStorage suffit (pas de
// DB ni d'API). Chaque opérateur réorganise sa propre vue ; sans ordre
// mémorisé, l'ordre est celui de la porte du compte (config/tile-grid.ts).
// The saved order is per browser; a drag inside a menu page reorders that
// page's tiles only (config/sections.ts, mergeSectionOrder).

/** The tiles a ?tile= link opens (campaigns has its own effect: the upsell). */
const TILE_LINK_OPENABLE: readonly string[] = ["voice", "business", "tools", "persona", "notifs", "channels"];

// ─── Component ──────────────────────────────────────────────────────────

export function ConfigForm({
  initial,
  isAdmin = false,
  features,
  adminInheritablePreview = "",
  planLabel = "",
  primaryPhone = null,
  lastUpdatedLabel = "",
  accountName = "",
  stats,
  asUserId,
  promptBlocks,
  fullPromptConcat,
  door,
  section,
  gridHeading = true,
  supportUrl = null,
  hasOwnVoiceAgents = false,
}: {
  /** Admin tenant view only (lib/connectors/pinned-engines.ts, server):
   *  the account has a live agent with its own voice. Forwarded to the
   *  voice brick, which shows a line only for an admin acting on a tenant. */
  hasOwnVoiceAgents?: boolean;
  initial: FormState;
  /** The support WhatsApp link, built on the server (lib/support-contact.ts)
   *  for the hero's "contact the team" link. Omitted/null = no link (the admin
   *  and preview views never show it). */
  supportUrl?: string | null;
  /** The "Configuration / click a tile" heading above the tiles. Off on a
   *  product page the account doesn't own: its preview header says it. */
  gridHeading?: boolean;
  /** The menu page this form is on (config/sections.ts): its tiles and
   *  whether the home overview shows. Omitted = every tile (as before). */
  section?: ConfigSection;
  /** The account's door: the default tile order. */
  door?: Door | null;
  isAdmin?: boolean;
  /** Features actives pour le plan du tenant (gating tuile campagnes).
   *  Absent en mode admin-sur-tenant : le gating retombe alors sur isAdmin. */
  features?: PlanFeatures;
  adminInheritablePreview?: string;
  planLabel?: string;
  primaryPhone?: string | null;
  lastUpdatedLabel?: string;
  /** The name callers hear while the company sheet has none (lib/spoken-company-name.ts); empty = none. */
  accountName?: string;
  stats?: DashboardStats;
  /** Si fourni : mode "admin agissant sur un tenant cible".
   *  - PUT /api/admin/configs/{asUserId} (au lieu de /api/dashboard/config)
   *  - LiveTestPanelLK et autres sous-composants propagent ce userId
   *    pour scoper leurs appels API sur ce tenant. */
  asUserId?: string;
  /** Blocs assemblés du system prompt (admin-only). Quand fournis ET
   *  isAdmin && asUserId, la tuile "Prompt système" est affichée et
   *  permet de voir/éditer chaque bloc per-tenant ou per-plan. */
  promptBlocks?: PromptBlock[];
  fullPromptConcat?: string;
}) {
  const t = useTranslations("DashboardConfig");
  const tPersona = useTranslations("PersonaBrick");
  const tKnowledge = useTranslations("KnowledgeBrick");
  const tTools = useTranslations("ToolsBrick");
  const voiceNameOf = useVoiceName();
  const tPlans = useTranslations("Plans");
  const locale = useLocale();

  const [form, setForm] = useState<FormState>(initial);
  // Voice brick: full Voice for the screen; `voiceBase` = last loaded/saved,
  // the save sends only voicePatch(voiceBase, voice).
  const [voice, setVoice] = useState<ClientVoice>(() => hydrateVoice(initial.voiceConfig));
  // Persona brick: a full Persona on screen, saved as a partial
  // personaConfig (P3 stores mode and text independently). The legacy
  // persona fields in `form` are kept in sync for the rest of the screen
  // but never sent (persona_config_conflict).
  const [persona, setPersona] = useState<Persona>(() => initial.personaConfig ?? personaFromInbound(initial));
  const [personaBase, setPersonaBase] = useState<Persona>(() => initial.personaConfig ?? personaFromInbound(initial));
  const [voiceBase, setVoiceBase] = useState<ClientVoice>(() => hydrateVoice(initial.voiceConfig));
  // V8c: the server's voice choice (our ids); refreshed by every save.
  const [voiceChoice, setVoiceChoice] = useState<ServedVoiceChoice | null>(initial.voiceChoice ?? null);
  // As saved, like the calls: a voice change counts once it is saved.
  const [recordedGreeting, setRecordedGreeting] = useState(initial.recordedGreeting === true);
  // Knowledge brick: the ACCOUNT's company sheet, saved through its own
  // endpoint (sheetPatch vs the last loaded/saved). `form.business` mirrors
  // it for the rest of the screen and is no longer sent with the config.
  const [sheet, setSheet] = useState<CompanySheet>(() => initial.companySheet ?? sheetFromBusiness(initial.business));
  const [sheetBase, setSheetBase] = useState<CompanySheet>(() => initial.companySheet ?? sheetFromBusiness(initial.business));
  const [issues, setIssues] = useState<SheetIssue[]>([]);
  // Tools brick: the server's answer (capabilities = what the call gets),
  // the switches on screen, and the last saved switches.
  const [toolsServed, setToolsServed] = useState<ToolsResponse | null>(null);
  const [tools, setTools] = useState<Tools | null>(null);
  const [toolsBase, setToolsBase] = useState<Tools | null>(null);
  // The owner WhatsApp number as last loaded/saved: the WhatsApp test only
  // goes to the saved number, so its Test button compares against this.
  const [ownerWhatsappBase, setOwnerWhatsappBase] = useState(initial.ownerWhatsapp);
  // The server alone judges the number: the stored one can't receive
  // messages (as loaded/saved), and a new one it has just refused.
  const [ownerWhatsappInvalid, setOwnerWhatsappInvalid] = useState(initial.ownerWhatsappInvalid === true);
  const [ownerWhatsappRefused, setOwnerWhatsappRefused] = useState(false);
  // The transfer number is written by the tools PUT too (switching transfer
  // off clears the served number): the config only sends it when edited.
  const [transferBase, setTransferBase] = useState(initial.transferNumber);
  // Owner recap by email: its own route (?asUserId for the admin view),
  // saved by this form's save bar with only the changed fields.
  const [ownerEmail, setOwnerEmail] = useState<OwnerEmailSettings | null>(null);
  const [ownerEmailBase, setOwnerEmailBase] = useState<OwnerEmailSettings | null>(null);
  const [ownerEmailError, setOwnerEmailError] = useState<OwnerEmailErrorKey | null>(null);
  // The server's "a verified sender is configured" flag (GET .../notifications/email).
  // Missing = not configured: a tenant never sees the card in that state.
  const [ownerEmailSenderConfigured, setOwnerEmailSenderConfigured] = useState(false);
  // N2 (#348): the SAVED address's confirmation state, always as the last GET says.
  const [ownerEmailConfirmation, setOwnerEmailConfirmation] = useState<RecapEmailConfirmation>(null);
  const reloadOwnerEmailConfirmation = useCallback(() => {
    fetch(ownerEmailUrl(asUserId), { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => setOwnerEmailConfirmation(parseRecapEmailConfirmation((d as { recapEmailConfirmation?: unknown }).recapEmailConfirmation)))
      .catch(() => {
        /* keep the last known state */
      });
  }, [asUserId]);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Q2 (VP): the last refused voice save's neutral field ids, shown ON their controls by the voice module.
  const [voiceFieldErrors, setVoiceFieldErrors] = useState<readonly string[]>([]);
  const [dirty, setDirty] = useState(false);

  // Unsaved settings are lost on a reload, tab close or full navigation:
  // ask first. (On 2026-11-04 a voice profile change was lost that way.)
  // The idle auto-logout sets __idleLogout and is never blocked.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if ((window as Window & { __idleLogout?: boolean }).__idleLogout) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);
  const [isPending, startTransition] = useTransition();
  const [activeTile, setActiveTile] = useState<string | null>(null);

  // A refused save brings its field into view: after the render that opens
  // its tile and marks it, the first aria-invalid field under the form is
  // scrolled to the middle of the screen (clear of the sticky header and the
  // save dock) and focused. The form is noValidate: the browser never blocks
  // a save on its own (an invalid field used to stop Save silently).
  const formRef = useRef<HTMLFormElement | null>(null);
  const [focusInvalidTick, setFocusInvalidTick] = useState(0);
  useEffect(() => {
    if (focusInvalidTick === 0) return;
    // A tile that just opened may mount its field a frame later: retry briefly.
    let frame = 0;
    let tries = 0;
    const attempt = () => {
      const el = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      if (!el) {
        if (++tries < 10) frame = requestAnimationFrame(attempt);
        return;
      }
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
      el.focus({ preventScroll: true });
    };
    // From the next frame: the panel's own scroll-into-view (below) runs first.
    frame = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(frame);
  }, [focusInvalidTick]);
  // Opening a tile brings its panel's heading just under the sticky header,
  // at the same place on every open (config/tile-reveal.ts: the 09/12
  // off-heading open was two scroll writers racing). ONE writer: this layout
  // effect, after the commit that mounts the panel and before paint, so the
  // scroll is computed against the committed layout. Only an explicit open
  // (a tile click, a ?tile= link) reveals: a refused save's own effect above
  // brings its field into view instead. A ?tile= link's open (a cold load,
  // the page still settling) then holds the heading on target until it stays
  // put (config/tile-reveal.ts holdStep, #693); a click's open does not.
  const panelRoomRef = useRef<HTMLDivElement | null>(null);
  const [revealRequest, setRevealRequest] = useState<{ seq: number; tile: string; link: boolean } | null>(null);
  const lastRevealedSeq = useRef(0);
  const revealAnim = useRef<(() => void) | null>(null);
  // The persona tile's « Ajoutez le nom de votre entreprise » opens the
  // knowledge tile on that field, which brings itself into view (no reveal).
  const [onCompanyName, setOnCompanyName] = useState(false);
  const openTile = useCallback((id: string, link = false) => {
    setOnCompanyName(false);
    setActiveTile(id);
    setRevealRequest((r) => ({ seq: (r?.seq ?? 0) + 1, tile: id, link }));
  }, []);
  useLayoutEffect(() => {
    const room = panelRoomRef.current;
    const heading = room?.querySelector<HTMLElement>(`[${TILE_HEADING_ATTR}]`);
    if (!shouldReveal(revealRequest, activeTile, lastRevealedSeq.current) || !room || !heading) return;
    lastRevealedSeq.current = revealRequest?.seq ?? 0;
    const header = document.querySelector(`[${STICKY_HEADER_ATTR}]`);
    const headerBottom = header ? header.getBoundingClientRect().bottom : null;
    // The heading's top from LAYOUT (wrapper rect + the offsetTop chain up to
    // it): the panel's fade-up transform would skew a rect while it plays, and
    // the card (backdrop-filter) can be the heading's offsetParent itself.
    const headingOffset = () => {
      let y = 0;
      for (let n: Element | null = heading; n && n !== room; n = (n as HTMLElement).offsetParent) {
        if (!(n instanceof HTMLElement)) return heading.getBoundingClientRect().top - room.getBoundingClientRect().top;
        y += n.offsetTop;
      }
      return y;
    };
    const headingTop = () => room.getBoundingClientRect().top + headingOffset();
    const box = room.getBoundingClientRect();
    const plan = planTileReveal({
      headingOffset: headingOffset(),
      wrapperTop: box.top,
      wrapperBottom: box.bottom,
      scrollY: window.scrollY,
      scrollHeight: document.documentElement.scrollHeight,
      viewportHeight: window.innerHeight,
      headerBottom,
    });
    revealAnim.current?.();
    revealAnim.current = null;
    // Already in place: the page does not move at all.
    if (!plan.scroll) return;
    // Room first (a short panel near the page end), then the one scroll.
    room.style.minHeight = `${plan.wrapperMinHeight}px`;
    const duration = revealDurationMs(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    const link = revealRequest?.link === true;
    if (duration === 0 && !link) {
      // Reduced motion, a click's open: one instant write, nothing left running or listening.
      window.scrollTo({ top: plan.scrollTo, behavior: "instant" });
      return;
    }
    // A bounded smooth scroll (the browser's own has no bounded duration),
    // then, for a ?tile= link's open only, the hold (config/tile-reveal.ts
    // holdStep). The first sign of the user's intent stops both for good;
    // their listeners live only while they run (removed on stop).
    let frame = 0;
    let stopped = false;
    const onIntent = (e: Event) => {
      const t = e.target;
      const field = t instanceof HTMLElement && (t.matches("input, textarea, select") || t.isContentEditable);
      if (yieldsToIntent({ type: e.type, key: (e as KeyboardEvent).key, targetIsField: field })) stop();
    };
    const stop = () => {
      if (stopped) return;
      stopped = true;
      cancelAnimationFrame(frame);
      for (const ev of INTENT_EVENTS) window.removeEventListener(ev, onIntent, true);
      if (revealAnim.current === stop) revealAnim.current = null;
    };
    for (const ev of INTENT_EVENTS) window.addEventListener(ev, onIntent, { capture: true, passive: true });
    revealAnim.current = stop;
    // The link open's hold: every frame, re-aim if the page's layout moved the
    // heading (instant, only for a drift), until it held its place.
    const hold = () => {
      const start = performance.now();
      let stillSince = start;
      let lastScrollTo = Math.round(window.scrollY);
      let prevScrollY = window.scrollY;
      let prevDocTop = headingTop() + prevScrollY;
      const step = () => {
        if (stopped || !heading.isConnected) return stop();
        const top = headingTop();
        const scrollY = window.scrollY;
        const next = holdStep({ nowMs: performance.now(), startMs: start, stillSinceMs: stillSince, headingTop: top, targetTop: plan.targetTop, scrollY, prevScrollY, prevDocTop, lastScrollTo });
        if (next.kind === "stop") return stop();
        prevDocTop = top + scrollY;
        prevScrollY = scrollY;
        if (next.kind === "correct") {
          window.scrollTo({ top: next.scrollTo, behavior: "instant" });
          lastScrollTo = next.scrollTo;
          prevScrollY = window.scrollY;
        }
        stillSince = next.stillSinceMs;
        frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    };
    if (duration === 0) {
      // Reduced motion, a link's open: the one instant write, then the hold.
      window.scrollTo({ top: plan.scrollTo, behavior: "instant" });
      hold();
      return;
    }
    const from = window.scrollY;
    const t0 = performance.now();
    let expected = from;
    let prevNow = 0;
    const animate = () => {
      if (stopped || !heading.isConnected) return stop();
      // Someone else scrolled during the animation: a click's open yields; a
      // link's open hands over to the hold (on a cold page that is the
      // browser's scroll anchoring reacting to the layout still settling).
      if (Math.abs(window.scrollY - expected) > 0.5) return link ? hold() : stop();
      const now = performance.now();
      const elapsed = now - t0;
      const dt = prevNow ? now - prevNow : 0;
      prevNow = now;
      // The target from the LIVE layout each frame: a 1 px shift mid-animation still ends on target.
      const target = liveRevealTarget(window.scrollY, headingTop(), plan.targetTop);
      // The last frame lands exactly on target, by the bound even at a slow frame cadence.
      const last = revealFinalFrame(elapsed, dt, duration);
      window.scrollTo({ top: last ? target : revealScrollAt(from, target, elapsed, duration), behavior: "instant" });
      expected = window.scrollY;
      if (!last) frame = requestAnimationFrame(animate);
      else if (link) hold();
      else stop();
    };
    frame = requestAnimationFrame(animate);
  }, [revealRequest, activeTile]);
  useEffect(() => () => revealAnim.current?.(), []);

  // The floating save dock covers the page bottom. While it is shown, its
  // REAL height (it wraps to two lines with a long message, in he / at 390)
  // is written to <html> as --save-dock-h, and <html data-save-dock> turns on
  // scroll-padding-bottom (app/globals.css): a control reached by Tab scrolls
  // clear of the dock instead of under it. Removed when the dock goes.
  const dockRef = useRef<HTMLDivElement | null>(null);
  const dockShown = sectionShowsSaveDock(section);
  useEffect(() => {
    const el = dockRef.current;
    if (!dockShown || !el) return;
    const root = document.documentElement;
    const write = () => root.style.setProperty("--save-dock-h", `${Math.ceil(el.getBoundingClientRect().height)}px`);
    write();
    root.setAttribute("data-save-dock", "");
    const ro = new ResizeObserver(write);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.removeAttribute("data-save-dock");
      root.style.removeProperty("--save-dock-h");
    };
  }, [dockShown]);

  // Deep-link vers une tuile : la checklist de setup (dashboard) renvoie ici
  // avec ?tile=business|notifs|… → on ouvre la tuile correspondante et on
  // scrolle dessus. Soft-nav friendly (l'effet réagit au changement de param).
  const searchParams = useSearchParams();
  const router = useRouter();
  const tilesRef = useRef<HTMLDivElement | null>(null);
  const tileParam = searchParams.get("tile");
  // The tile a ?tile= link opens, known at the FIRST render (the server's
  // too: the page is dynamic, so useSearchParams has the query there).
  const linkTile = tileParam && TILE_LINK_OPENABLE.includes(tileParam) && tileInSection(tileParam, section) ? tileParam : null;
  // Until the effect below has opened it, the grid's hint already reads as
  // "a tile is open": the active hint can wrap to one more line than the
  // idle one (fr at 390 px), and switching it after mount pushed the tile
  // grid down 20 px (suite 91, "the grid holds still").
  const [linkOpened, setLinkOpened] = useState(false);
  const hintActive = activeTile !== null || (linkTile !== null && !linkOpened);
  useEffect(() => {
    if (linkTile) {
      // The panel's reveal (above) is the only scroll of this open: the grid
      // is no longer scrolled a frame later (that second writer raced it).
      // eslint-disable-next-line react-hooks/set-state-in-effect -- ouverture pilotée par l'URL (deep-link), pattern voulu
      openTile(linkTile, true);
      setLinkOpened(true);
    }
  }, [linkTile, openTile]);

  // Centre d'appels sortant : visible sur tous les plans, mais workspace
  // ouvrable seulement si la feature est active (plan premium) OU admin.
  // Sinon clic → modal d'upsell.
  const campaignsEnabled = canUseOutboundCampaigns(isAdmin, features);
  const [upsellOpen, setUpsellOpen] = useState(false);
  // ?tile=campaigns (setup checklist, "import contacts"): same as a click on
  // the locked tile, i.e. today's upsell. Usable accounts go to the menu tab.
  useEffect(() => {
    if (tileParam !== "campaigns" || !tileInSection("campaigns", section)) return;
    if (campaignsEnabled) {
      if (!asUserId) router.push(`/${locale}/dashboard/sales`);
      return;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- ouverture pilotée par l'URL (deep-link), pattern voulu
    setUpsellOpen(true);
    requestAnimationFrame(() => {
      tilesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, [tileParam, campaignsEnabled, router, locale, asUserId, section]);

  // Ordre des tuiles : null tant que pas hydraté depuis localStorage (évite
  // un flash d'ordre par défaut → réordonné côté client au 1er paint).
  const [tileOrder, setTileOrder] = useState<string[] | null>(null);
  const [dragTileId, setDragTileId] = useState<string | null>(null);
  const [dragOverTileId, setDragOverTileId] = useState<string | null>(null);

  // Re-read on a door change too: the selector clears the saved order, so
  // the new door's order shows without a reload.
  useEffect(() => {
    let saved: string[] | null = null;
    try {
      const raw = localStorage.getItem(TILE_ORDER_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.every((x) => typeof x === "string")) saved = parsed;
      }
    } catch {
      /* localStorage indispo / JSON corrompu → ordre par défaut */
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydratation localStorage post-mount (SSR-safe), pattern voulu
    setTileOrder(saved);
  }, [door]);

  const persistTileOrder = (sectionIds: string[]) => {
    // A section shows part of the tiles: the drag reorders those, in their
    // slots of the full order; the other pages' tiles keep their place.
    const full = gridTiles(ALL_TILES, tileOrder, door, false).tiles.map((tile) => tile.id);
    const ids = section ? mergeSectionOrder(full, sectionIds) : sectionIds;
    setTileOrder(ids);
    try {
      localStorage.setItem(TILE_ORDER_KEY, JSON.stringify(ids));
    } catch {
      /* quota / mode privé → l'ordre reste valable pour la session */
    }
  };

  // Compteurs canaux (PSTN / WhatsApp) pour le résumé de la tuile "Canaux".
  // Chargés une fois au montage depuis /api/dashboard/channels (scope via
  // asUserId en mode admin). channelsLoaded gate l'affichage du summary
  // chiffré vs le tagline statique tant que le fetch n'a pas répondu.
  const [channelCounts, setChannelCounts] = useState<{
    pstn: number;
    whatsapp: number;
  }>({ pstn: 0, whatsapp: 0 });
  const [channelsLoaded, setChannelsLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const url = asUserId
      ? `/api/dashboard/channels?asUserId=${encodeURIComponent(asUserId)}`
      : "/api/dashboard/channels";
    fetch(url)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("fetch failed"))))
      .then((data: { numbers?: ChannelNumber[] }) => {
        if (cancelled) return;
        const nums = data.numbers ?? [];
        setChannelCounts({
          pstn: nums.filter((n) => n.channel === "pstn").length,
          whatsapp: nums.filter((n) => n.channel === "whatsapp").length,
        });
        setChannelsLoaded(true);
      })
      .catch(() => {
        /* silencieux : la tuile retombe sur le tagline statique */
      });
    return () => {
      cancelled = true;
    };
  }, [asUserId]);


  // Labels langues traduits stables (refs).
  const primaryLanguages = useMemo(
    () => [
      { value: "fr", label: t("langFr") },
      { value: "he", label: t("langHe") },
      { value: "en", label: t("langEn") },
    ],
    [t],
  );
  const currentLangLabel =
    primaryLanguages.find((l) => l.value === form.primaryLanguage)?.label ??
    form.primaryLanguage;

  useEffect(() => {
    const ctrl = new AbortController();
    const qs = asUserId ? `?asUserId=${encodeURIComponent(asUserId)}` : "";
    fetch(`/api/dashboard/tools${qs}`, { signal: ctrl.signal, cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<ToolsResponse>) : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        setToolsServed(d);
        setTools(d.tools);
        setToolsBase(d.tools);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [asUserId]);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch(ownerEmailUrl(asUserId), { signal: ctrl.signal, cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<OwnerEmailSettings>) : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        const loaded = { ownerRecapEmail: d.ownerRecapEmail ?? "", ownerRecapEmailEnabled: d.ownerRecapEmailEnabled === true };
        setOwnerEmailSenderConfigured((d as { senderConfigured?: unknown }).senderConfigured === true);
        setOwnerEmailConfirmation(parseRecapEmailConfirmation((d as { recapEmailConfirmation?: unknown }).recapEmailConfirmation));
        setOwnerEmail(loaded);
        setOwnerEmailBase(loaded);
      })
      .catch(() => {
        /* not loaded: the card stays hidden rather than showing a guess */
      });
    return () => ctrl.abort();
  }, [asUserId]);

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setDirty(true);
    if (key === "ownerWhatsapp" && ownerWhatsappRefused) {
      setOwnerWhatsappRefused(false);
      setError(null);
    }
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      return next;
    });
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setVoiceFieldErrors([]);
    // Never save a first sentence with braces that would be read aloud.
    if (personaSaveIssue(persona, GREETING_VARIABLES.inbound)) {
      setError(tPersona("saveBlocked"));
      return;
    }
    // A sheet contact address the server would refuse stops the save before
    // anything is sent (the sheet is saved first and gates the rest anyway):
    // the dock says why, the sheet's company row opens with the field marked,
    // and it gets the focus.
    if (Object.keys(sheetPatch(sheetBase, sheet)).length > 0 && sheetEmailInvalid(sheet)) {
      setIssues([{ key: "invalidEmail", params: {} }]);
      if (tileInSection("business", section)) setActiveTile("business");
      setError(t("saveStoppedSheetEmail"));
      setFocusInvalidTick((n) => n + 1);
      return;
    }
    // A changed recap address the server would refuse stops the save before
    // anything is sent: nothing is half-saved, the dock says why, the field
    // says what, and it gets the focus.
    if (ownerEmail && ownerEmailBase && ownerEmailClientIssue(ownerEmailBase, ownerEmail)) {
      setOwnerEmailError("ownerEmailErrInvalid");
      setActiveTile("notifs");
      setError(t("saveStoppedOwnerEmail"));
      setFocusInvalidTick((n) => n + 1);
      return;
    }
    const save = async () => {
      // 1. The company sheet (account-level), when it changed. A refused
      //    sheet stops the save: nothing else is sent, issues shown inline.
      const changes = sheetPatch(sheetBase, sheet);
      if (Object.keys(changes).length > 0) {
        const qs = asUserId ? `?asUserId=${encodeURIComponent(asUserId)}` : "";
        const sres = await fetch(`/api/dashboard/company-sheet${qs}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ companySheet: changes }),
        });
        const sdata = (await sres.json().catch(() => null)) as { companySheet?: CompanySheet; fields?: string[]; error?: string; cap?: number } | null;
        if (!sres.ok || !sdata?.companySheet) {
          // The title ends on a colon: only with a list under it.
          const found = sheetSaveIssues(sdata, sheet);
          setIssues(found);
          setError(found.length > 0 ? tKnowledge("issuesTitle") : t("errSaveFailed"));
          setFocusInvalidTick((n) => n + 1);
          return;
        }
        // The server's normalized sheet is the truth (trimmed, valid hours).
        setIssues([]);
        setSheet(sdata.companySheet);
        setSheetBase(sdata.companySheet);
        setForm((prev) => ({ ...prev, business: businessFromSheet(sdata.companySheet!) }));
      }

      // 2. The agent's switches (tools), when they changed.
      if (tools && toolsBase) {
        // "Ask your agent" is its own brick (Votre agent, F2): this screen
        // never touches clientAgent, so it is never in this body.
        const tchanges = toolsSaveBody(toolsBase, tools);
        if (Object.keys(tchanges).length > 0) {
          const qs = asUserId ? `?asUserId=${encodeURIComponent(asUserId)}` : "";
          const tres = await fetch(`/api/dashboard/tools${qs}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tools: tchanges }),
          });
          const tdata = (await tres.json().catch(() => null)) as ToolsResponse | null;
          if (!tres.ok || !tdata?.tools) {
            setError(tTools("saveError"));
            return;
          }
          setToolsServed(tdata);
          setTools(tdata.tools);
          setToolsBase(tdata.tools);
        }
      }

      // 2b. The owner recap by email, when it changed (only changed fields).
      //     A refused address stops the save; our line shows next to it.
      if (ownerEmail && ownerEmailBase) {
        const echanges = ownerEmailSaveBody(ownerEmailBase, ownerEmail);
        if (Object.keys(echanges).length > 0) {
          const eres = await fetch(ownerEmailUrl(asUserId), {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(echanges),
          }).catch(() => null);
          const edata = eres ? ((await eres.json().catch(() => null)) as OwnerEmailSettings | null) : null;
          if (!eres || !eres.ok || !edata) {
            const key = ownerEmailSaveError(eres?.status ?? 0, edata);
            setOwnerEmailError(key);
            setActiveTile("notifs");
            setError(t(key));
            setFocusInvalidTick((n) => n + 1);
            return;
          }
          const saved = { ownerRecapEmail: edata.ownerRecapEmail, ownerRecapEmailEnabled: edata.ownerRecapEmailEnabled };
          setOwnerEmail(saved);
          setOwnerEmailBase(saved);
          // A changed address: its state is whatever the server now says (never assumed).
          if ("ownerRecapEmail" in echanges) reloadOwnerEmailConfirmation();
        }
        setOwnerEmailError(null);
      }

      // 3. The agent's config — without the sheet (`business` and its
      //    loaded copy `companySheet`), which saves through its own endpoint.
      const endpoint = asUserId
        ? `/api/admin/configs/${asUserId}`
        : "/api/dashboard/config";
      const { business: _sheetOwned, companySheet: _sheetCopy, ownerWhatsappInvalid: _servedFact, ownerWhatsapp, transferNumber, ...rest } = form;
      void _sheetOwned;
      void _sheetCopy;
      void _servedFact;
      // Sent only when edited here: the tools switch also writes it.
      // The owner's number too: an old one the server would refuse never blocks another save.
      const agentFields = {
        ...rest,
        ...(transferNumber !== transferBase ? { transferNumber } : {}),
        ...(ownerWhatsapp !== ownerWhatsappBase ? { ownerWhatsapp } : {}),
      };
      const res = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          withPersonaConfig(
            withVoiceConfig(agentFields, [], voicePatch(voiceBase, voice)),
            LEGACY_INBOUND_PERSONA_FIELDS,
            personaPatch(personaBase, persona),
          ),
        ),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        // Q2 (VP): a voice 400 names its fields → the module shows each sentence on its control (the voice tile
        // opens); the ids it cannot place bring back the generic sentence (onUnplacedFieldErrors, below).
        const voiceFields = receptionVoiceFieldErrors(res.status, data);
        if (voiceFields && voiceFields.length > 0) {
          setVoiceFieldErrors(voiceFields);
          setActiveTile("voice");
          return;
        }
        if (data?.error === "invalid_owner_whatsapp") {
          setOwnerWhatsappRefused(true);
          setActiveTile("notifs");
          // The field says what is wrong; the dock, that other edits still wait.
          setError(t("saveStoppedOwnerWhatsapp"));
          setFocusInvalidTick((n) => n + 1);
          return;
        }
        setError(
          data?.error === "invalid_voice_config" || data?.error === "admin_only" || data?.error === "voice_config_conflict"
            ? t("errVoiceSave")
            : 
          data?.error === "ai_disclosure_must_mention_ai"
            ? t("aiDisclosureMustMentionAi")
            : data?.error === "invalid_ai_disclosure_text"
              ? t("aiDisclosureTooLong", { max: 200 })
              : data?.error === "invalid_transfer_number"
                ? t("transferInvalid")
                : // Any other code: our sentence, never the code.
                  t("errSaveFailed"),
        );
        return;
      }
      const timeLocale =
        locale === "he" ? "he-IL" : locale === "en" ? "en-US" : "fr-FR";
      setSavedAt(new Date().toLocaleTimeString(timeLocale));
      setDirty(false);
      const saved = (await res.json().catch(() => null)) as {
        voiceConfig?: FormState["voiceConfig"];
        voiceChoice?: ServedVoiceChoice;
        recordedGreeting?: boolean;
        ownerWhatsapp?: string;
        ownerWhatsappInvalid?: boolean;
        personaConfig?: Persona;
      } | null;
      setTransferBase(transferNumber);
      // The number as the server keeps it; what was typed since the save stays.
      const storedWhatsapp = saved?.ownerWhatsapp ?? ownerWhatsapp;
      setOwnerWhatsappBase(storedWhatsapp);
      setOwnerWhatsappInvalid(saved?.ownerWhatsappInvalid === true);
      setForm((prev) => (prev.ownerWhatsapp === ownerWhatsapp ? { ...prev, ownerWhatsapp: storedWhatsapp } : prev));
      // A new transfer number changes the prerequisites: refresh the tools state.
      if (transferNumber !== transferBase) {
        const qs = asUserId ? `?asUserId=${encodeURIComponent(asUserId)}` : "";
        const fresh = await fetch(`/api/dashboard/tools${qs}`, { cache: "no-store" })
          .then((r) => (r.ok ? (r.json() as Promise<ToolsResponse>) : null))
          .catch(() => null);
        if (fresh) {
          setToolsServed(fresh);
          setTools(fresh.tools);
          setToolsBase(fresh.tools);
        }
      }
      const savedPersona = saved?.personaConfig ?? persona;
      setPersona(savedPersona);
      setPersonaBase(savedPersona);
      const savedVoice = saved?.voiceConfig ? hydrateVoice(saved.voiceConfig) : voice;
      setVoice(savedVoice);
      setVoiceBase(savedVoice);
      if (saved?.voiceChoice) setVoiceChoice(saved.voiceChoice);
      setRecordedGreeting(saved?.recordedGreeting === true);
      // Re-render le server component parent (dashboard) pour que la checklist
      // de setup reflète l'état fraîchement sauvegardé (ex: numéro WhatsApp
      // renseigné → étape "Recap WhatsApp" passe au vert sans reload manuel).
      router.refresh();
    };
    // A lost connection during any step: said in the dock, the form stays as typed.
    startTransition(() => save().catch(() => setError(t("errSaveFailed"))));
  };

  // ─── TILES — métadata + summary dynamiques ───────────────────────────
  // The voice module's OWN summary string (Q2, VP 17/12: one source, no gender: « Liat · Normal »), over the
  // receptionist's module data; the hero's status card shows this SAME value (they cannot disagree).
  const voiceSummary = receptionSummaryText(moduleLocale(locale), { value: voice, isAdmin, choice: voiceChoice, nameOf: voiceNameOf });
  const ALL_TILES = [
    {
      id: "voice",
      label: t("voiceTitle"),
      tagline: t("wowTagVoice"),
      summary: voiceSummary,
      accent: "from-[#06b6d4] to-[#0e7490]",
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
          <rect x="9" y="3" width="6" height="12" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
      ),
    },
    {
      id: "business",
      label: t("businessTileLabel"),
      tagline: t("businessTileTagline"),
      summary: t("businessTileSummary", {
        centres: form.business.centres.length,
        services: form.business.services.length,
      }),
      accent: "from-[#f59e0b] to-[#b45309]",
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
          <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2h-4a1 1 0 0 1-1-1v-5h-4v5a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2z" />
        </svg>
      ),
    },
    {
      id: "tools",
      label: tTools("tileLabel"),
      tagline: tTools("tileTagline"),
      summary: toolsServed
        ? tTools("tileSummary", { n: activeCount(toolsServed.capabilities, "inbound") })
        : "—",
      accent: "from-[#0e7490] to-[#155e75]",
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
          <path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z" />
        </svg>
      ),
    },
    {
      id: "persona",
      label: t("personaTitle"),
      tagline: t("wowTagPersona"),
      // The agent's name and language, from the on-screen persona (draft),
      // like the other tiles. Admin inheritance stays in the admin-only
      // InheritAdminField (Knowledge panel); tenants never see it.
      summary: personaTileSummary(persona, t),
      accent: "from-[#be185d] to-[#ec4899]",
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
          <circle cx="12" cy="7" r="4" />
        </svg>
      ),
    },
    {
      id: "notifs",
      label: t("wowTileNotifs"),
      tagline: t("wowTagNotifs"),
      summary: ownerWhatsappInvalid ? t("ownerWhatsappSummary") : form.ownerWhatsapp ? t("wowNotifsSummaryActive") : t("wowNotifsSummaryInactive"),
      accent: "from-[#22d3ee] to-[#0e7490]",
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
      ),
    },
    {
      id: "channels",
      label: t("channelsTile"),
      // WhatsApp is only named when the channel is usable (Channels design:
      // a channel that can't be used isn't shown, nor advertised).
      tagline: WHATSAPP_VOICE_AVAILABLE ? t("channelsTileTagline") : t("channelsTileTaglinePhoneOnly"),
      summary: !channelsLoaded
        ? WHATSAPP_VOICE_AVAILABLE
          ? t("channelsTileTagline")
          : t("channelsTileTaglinePhoneOnly")
        : WHATSAPP_VOICE_AVAILABLE
          ? t("channelsTileSummary", { pstn: channelCounts.pstn, wa: channelCounts.whatsapp })
          : t("channelsTileSummaryPhoneOnly", { pstn: channelCounts.pstn }),
      accent: "from-[#25D366] to-[#128C7E]",
      adminOnly: false,
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      ),
    },
    // Tuile "Centre d'appels sortant" — TOUJOURS visible (tous les plans),
    // mais verrouillée hors premium/admin (clic → upsell). Premier pattern
    // "shown-but-locked" du dashboard. Workspace = modal plein écran.
    {
      id: "campaigns" as const,
      label: t("campaignsTileLabel"),
      tagline: t("campaignsTileTagline"),
      summary: campaignsEnabled
        ? t("campaignsTileSummary")
        : t("campaignsTileLocked", { plan: outboundPlanName((k) => (tPlans.has(k) ? tPlans(k) : null)) }),
      accent: "from-[#f97316] to-[#db2777]",
      locked: !campaignsEnabled,
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
          <path d="M3 11l18-5v12L3 14v-3z" />
          <path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" />
        </svg>
      ),
    },
    // Tuile admin-only — apparaît dans /admin/users/[id] uniquement
    // (gated par `isAdmin && asUserId && promptBlocks`). Voir
    // dashboard_admin_shared_form.md : features admin-only restent
    // dans ConfigForm gatées plutôt que dans un form parallèle.
    ...(isAdmin && asUserId && promptBlocks && promptBlocks.length > 0
      ? [
          {
            id: "prompt" as const,
            label: "Prompt système",
            tagline: "Voir et éditer chaque bloc du prompt envoyé à l'agent",
            summary: `${promptBlocks.length} blocs · ${(fullPromptConcat ?? "").length} chars`,
            accent: "from-[#7c3aed] to-[#4c1d95]",
            adminOnly: true,
            icon: (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="9" y1="13" x2="15" y2="13" />
                <line x1="9" y1="17" x2="15" y2="17" />
                <line x1="9" y1="9" x2="11" y2="9" />
              </svg>
            ),
          },
        ]
      : []),
  ] as const;
  // The tiles of this page (config/sections.ts).
  const TILES = ALL_TILES.filter((tile) => tileInSection(tile.id, section));

  // Tuiles dans l'ordre choisi par l'opérateur (cf. applyTileOrder).
  // Quand les appels sortants sont activés (premium/admin), la tuile campagnes
  // disparaît de la grille : la feature a son propre onglet de nav « Appels
  // sortants ». On ne garde la tuile que verrouillée (upsell) pour les plans
  // non éligibles, comme point de découverte.
  const { tiles: orderedTiles } = gridTiles(TILES, tileOrder, door, campaignsEnabled);

  // Drag & drop natif HTML5 (même pattern que admin/block-order-form), mais
  // sur une grille → on raisonne par id de tuile, pas par index. Le drop
  // retire la tuile draggée et la réinsère devant la tuile cible.
  const onTileDrop = (targetId: string) => {
    if (!dragTileId || dragTileId === targetId) {
      setDragTileId(null);
      setDragOverTileId(null);
      return;
    }
    const ids: string[] = orderedTiles.map((tile) => tile.id);
    const from = ids.indexOf(dragTileId);
    const to = ids.indexOf(targetId);
    setDragTileId(null);
    setDragOverTileId(null);
    if (from === -1 || to === -1) return;
    const next = [...ids];
    const [moved] = next.splice(from, 1);
    if (moved) next.splice(to, 0, moved);
    persistTileOrder(next);
  };

  // The page's live-test column: the grid never changes with the open tile; only its panel is left out while
  // the voice tile (the module, with its own test card) is open.
  const { shown: liveTestShown, beside: liveTestBeside, panel: liveTestPanel, span: openPanelSpans } = liveTestColumn(section, activeTile);

  return (
    // The bottom room follows the save dock's REAL height (--save-dock-h, set
    // below; it grows when the dock's message wraps): the last control can
    // always scroll clear of the dock. Never less than before (6rem).
    <form ref={formRef} onSubmit={onSubmit} noValidate className="relative pb-[max(6rem,calc(var(--save-dock-h,0px)+1rem))]">
      {/* Aurora mesh global est dans le DashboardLayout (couvre tout
       * /dashboard/*). Ici seulement les animations locales
       * (keyframes + classes partagées, voir config/config-form-css.ts). */}

      <style>{CONFIG_FORM_CSS}</style>

      {/* Layout 2 colonnes à partir de xl (1280px+) :
       *  - Hero span 2 colonnes en haut (full width).
       *  - LiveTest dans la colonne droite, row 2, position sticky :
       *    démarre en bas du viewport sous le hero, puis ne monte pas plus
       *    haut que le centre quand on scroll.
       *  - Tile section dans la colonne gauche row 2.
       *  En dessous de xl : ordre DOM (hero → LiveTest → tiles), comportement
       *  inline classique sans sticky. */}
      <div className={`relative ${liveTestBeside ? "xl:grid xl:grid-cols-[minmax(0,1fr)_360px] xl:gap-8" : ""}`}>
        {/* ── HERO + LIVE STATUS ──────────────────────────────────────── */}
        {sectionShowsHero(section) && (
        <HeroSection
          primaryPhone={primaryPhone}
          stats={stats}
          lastUpdatedLabel={lastUpdatedLabel}
          planLabel={planLabel}
          voiceLabel={voiceSummary}
          currentLangLabel={currentLangLabel}
          adminView={Boolean(asUserId)}
          supportUrl={supportUrl}
        />
        )}

        {/* ── LIVE TEST ───────────────────────────────────────────────── */}
        {/* < xl : inline sous le hero (comportement historique).
         *  xl+  : positionné dans la col droite, row 2, sticky sous le
         *         header pendant le scroll. */}
        {liveTestShown && (
        <aside className={`card-hover anim-fade-up mb-8 ${liveTestBeside ? "xl:col-start-2 xl:row-start-2 xl:mb-0" : ""} ${liveTestPanel ? "" : liveTestBeside ? "max-xl:hidden" : "hidden"}`}>
          {/* Sticky just below the header. The previous centring trick
           *  (mt-[280px] + -translate-y-1/2) moved the panel up visually but
           *  its layout box still reserved the 280 px, leaving an empty band
           *  under the tiles at the bottom of the page. */}
          <div className={liveTestBeside ? "xl:sticky xl:top-24" : undefined}>
            {/* Not while the voice tile is open: the module's own test card is the one there. */}
            {liveTestPanel && (
            <div id="live-test" className="scroll-mt-24">
              <LiveTestPanelLK dirty={dirty} asUserId={asUserId} />
            </div>
            )}
          </div>
        </aside>
        )}

        {/* ── TILE GRID ───────────────────────────────────────────────── */}
        {sectionShowsTiles(section) && (
        <section ref={tilesRef} className="mb-6 scroll-mt-24 xl:col-start-1 xl:row-start-2">
          {gridHeading && (
          <div className="mb-4">
            <h2 className="text-xl font-extrabold tracking-tight text-[#18181b] sm:text-2xl">
              {t("header")}
            </h2>
            <p className="mt-1 text-sm text-[#475569]">
              {hintActive ? t("wowTileHintActive") : t("wowTileHintIdle")}
            </p>
          </div>
          )}

          {/* À partir de xl, la grille des tuiles n'a plus toute la largeur
           *  (la col droite contient le LiveTest sticky), donc on repasse
           *  à 4 colonnes pour que les tuiles ne deviennent pas trop petites. */}
          <div className={sectionGridClass(section)}>
            {orderedTiles.map((tile, i) => (
              <Tile
                key={tile.id}
                tile={tile}
                active={activeTile === tile.id}
                sizeClass={sectionTileSize(section)}
                onClick={() => {
                  // La tuile campagnes n'apparaît que verrouillée (plans non
                  // éligibles) → elle ouvre l'upsell. Les plans éligibles
                  // passent par l'onglet de nav « Appels sortants ».
                  if (tile.id === "campaigns") {
                    setUpsellOpen(true);
                    return;
                  }
                  if (activeTile === tile.id) setActiveTile(null);
                  else openTile(tile.id);
                }}
                delay={300 + i * 60}
                dragging={dragTileId === tile.id}
                dropTarget={dragOverTileId === tile.id && dragTileId !== tile.id}
                onDragStart={() => setDragTileId(tile.id)}
                onDragEnter={() => {
                  if (dragTileId && dragTileId !== tile.id)
                    setDragOverTileId(tile.id);
                }}
                onDrop={() => onTileDrop(tile.id)}
                onDragEnd={() => {
                  setDragTileId(null);
                  setDragOverTileId(null);
                }}
              />
            ))}
          </div>

          {activeTile && (
            // The reveal's room: its min-height lets even a short panel's
            // heading scroll up under the header (config/tile-reveal.ts).
            // Positioned, so it is the heading's offsetParent.
            // On the voice tile at xl the open panel also covers the live-test column's (empty) cell: OPEN_PANEL_SPAN.
            <div ref={panelRoomRef} className={`relative mt-5 ${openPanelSpans ? OPEN_PANEL_SPAN : ""}`}>
            <div
              key={activeTile}
              {...{ [TILE_PANEL_ATTR]: activeTile }}
              className="anim-fade-up scroll-mt-24 overflow-hidden rounded-[2rem] border border-white/40 bg-white/70 shadow-[0_4px_24px_-8px_rgba(190,24,93,0.15)] backdrop-blur-xl"
            >
              <header {...{ [TILE_HEADING_ATTR]: "" }} className="flex items-center justify-between gap-3 border-b border-[#e2e8f0] bg-gradient-to-br from-white/60 to-white/30 px-6 py-4 sm:px-8">
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${TILES.find((t) => t.id === activeTile)?.accent} text-white shadow-md`}
                  >
                    {TILES.find((t) => t.id === activeTile)?.icon}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-lg font-extrabold tracking-tight text-[#18181b] sm:text-xl">
                        {TILES.find((t) => t.id === activeTile)?.label}
                      </h3>
                      {(TILES.find((t) => t.id === activeTile) as TileDef | undefined)?.adminOnly && (
                        <AdminBadge size="sm" />
                      )}
                    </div>
                    <p className="truncate text-xs text-[#475569]">
                      {TILES.find((t) => t.id === activeTile)?.summary}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTile(null)}
                  aria-label={t("wowCloseAria")}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/80 text-[#475569] transition-all hover:bg-[#fee2e2] hover:text-[#dc2626] focus-visible:focus-ring"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="h-4 w-4">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              </header>

              <div className="px-6 py-6 sm:px-8 sm:py-7">
                {activeTile === "voice" && (
                  // The ONE voice module (components/voice-module), with its own mic test card: the page's
                  // live-test column is not rendered while this tile is open (one test card on the tile).
                  <ReceptionVoiceModule
                    value={voice}
                    onChange={(next) => {
                      setVoice(next);
                      setDirty(true);
                    }}
                    isAdmin={isAdmin}
                    asUserId={asUserId ?? null}
                    primaryLanguage={form.primaryLanguage}
                    choice={voiceChoice}
                    hasOwnVoiceAgents={hasOwnVoiceAgents}
                    voiceDirty={receptionVoiceDirty(voiceBase, voice)}
                    savedValue={voiceBase}
                    fieldErrors={voiceFieldErrors}
                    onFieldErrorsChange={setVoiceFieldErrors}
                    onUnplacedFieldErrors={(unplaced) => setError(unplaced.length > 0 ? t("errVoiceSave") : null)}
                  />
                )}
                {activeTile === "persona" && (
                  <PersonaPanel
                    form={form}
                    accountName={accountName}
                    persona={persona}
                    onPersonaChange={(next) => {
                      setPersona(next);
                      // Until P3 stores `persona`, it saves through today's
                      // fields: same request, same behaviour.
                      setForm((prev) => ({ ...prev, ...personaToInboundColumns(next) }));
                      setDirty(true);
                    }}
                    onAddBusinessName={() => {
                      setOnCompanyName(true);
                      setActiveTile("business");
                    }}
                    recordedGreeting={recordedGreeting}
                    isAdmin={isAdmin}
                    asUserId={asUserId}
                  />
                )}
                {activeTile === "notifs" && (
                  <NotifsPanel
                    form={form}
                    update={update}
                    t={t}
                    isAdmin={isAdmin}
                    ownerWhatsappSaved={ownerWhatsappBase}
                    ownerWhatsappInvalid={ownerWhatsappInvalid}
                    ownerWhatsappRefused={ownerWhatsappRefused}
                    asUserId={asUserId ?? null}
                    ownerEmail={
                      ownerEmail && ownerEmailBase && ownerEmailCardMode(isAdmin, ownerEmailSenderConfigured) !== "hidden"
                        ? {
                            senderNotice: ownerEmailCardMode(isAdmin, ownerEmailSenderConfigured) === "adminNotice",
                            value: ownerEmail,
                            base: ownerEmailBase,
                            onChange: (next) => {
                              setOwnerEmail(next);
                              setOwnerEmailError(null);
                              setError(null);
                              setDirty(true);
                            },
                            error: ownerEmailError,
                            recapFeatureOn: features?.whatsapp_recap !== false,
                            locale,
                            asUserId: asUserId ?? null,
                            confirmation: ownerEmailConfirmation,
                            onConfirmation: setOwnerEmailConfirmation,
                            reloadConfirmation: reloadOwnerEmailConfirmation,
                          }
                        : null
                    }
                  />
                )}
                {activeTile === "tools" && (
                  <div className="pb-28">
                    {toolsServed && tools ? (
                      <ToolsBrick
                        kind="inbound"
                        served={toolsServed}
                        tools={tools}
                        onChange={(next) => {
                          setTools(next);
                          setDirty(true);
                        }}
                        onAddNumber={() => {
                          // The notifications tile lives on Mon agent, next to this one.
                          if (tileInSection("notifs", section)) openTile("notifs");
                          else router.push(asUserId ? `/admin/users/${asUserId}/my-agent?tile=notifs` : `/${locale}/dashboard/my-agent?tile=notifs`);
                        }}
                        returnTo="/dashboard/my-agent?tile=tools"
                        asUserId={asUserId ?? null}
                      />
                    ) : (
                      <p className="text-sm text-[#475569]" aria-busy="true">
                        {tTools("loading")}
                      </p>
                    )}
                  </div>
                )}
                {activeTile === "business" && (
                  // The floating save bar sits over the page bottom: room below
                  // the last field, and a focused field scrolls clear of it.
                  <div className="pb-28 [&_input]:scroll-mb-32 [&_textarea]:scroll-mb-32">
                    <KnowledgeBrick
                      kind="inbound"
                      openOnName={onCompanyName}
                      sheet={sheet}
                      onSheetChange={(next) => {
                        setSheet(next);
                        setIssues([]);
                        setForm((prev) => ({ ...prev, business: businessFromSheet(next) }));
                        setDirty(true);
                      }}
                      issues={issues}
                      instructions={form.instructions}
                      onInstructionsChange={(v) => update("instructions", v)}
                      onSuggestedLanguage={(lang) => {
                        // The scan's language goes through the persona (P3).
                        if (!(PERSONA_LANGUAGES as readonly string[]).includes(lang)) return;
                        const next = { ...persona, primaryLanguage: lang as Persona["primaryLanguage"] };
                        setPersona(next);
                        setForm((prev) => ({ ...prev, ...personaToInboundColumns(next) }));
                        setDirty(true);
                      }}
                      isAdmin={isAdmin}
                      asUserId={asUserId ?? null}
                      devPanel={
                        // Admin: the inheritance of the plan's shared directives
                        // (tenants never see it) and the preview; the server
                        // decides what the preview contains.
                        isAdmin ? (
                          <div className="flex flex-col gap-4">
                            <InheritAdminField
                              value={form.inheritAdminGlobals}
                              onChange={(v) => update("inheritAdminGlobals", v)}
                              inheritedPreview={adminInheritablePreview}
                              planLabel={planLabel}
                              t={t}
                            />
                            <SessionPreview asUserId={asUserId ?? null} refreshKey={savedAt} />
                          </div>
                        ) : (
                          // Tenant in developer mode: the server sends only their parts.
                          <SessionPreview asUserId={asUserId ?? null} refreshKey={savedAt} />
                        )
                      }
                    />
                  </div>
                )}
                {activeTile === "channels" && (
                  <ChannelsPanel t={t} asUserId={asUserId} isAdmin={isAdmin} />
                )}
                {activeTile === "prompt" &&
                  isAdmin &&
                  asUserId &&
                  promptBlocks && (
                    <PromptPreview
                      blocks={promptBlocks}
                      fullPrompt={fullPromptConcat ?? ""}
                      userId={asUserId}
                    />
                  )}
              </div>
            </div>
            </div>
          )}
        </section>
        )}
      </div>

      {/* ── Floating save dock — aligné sur le visuel wow ───────────── */}
      {sectionShowsSaveDock(section) && (
      <div ref={dockRef} data-save-dock-bar className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 pb-6">
        <div
          className={`pointer-events-auto flex items-center border border-white/50 bg-white/85 shadow-[0_12px_40px_-8px_rgba(190,24,93,0.25)] backdrop-blur-xl anim-fade-up ${
            // A refusal can take several lines: no round ends, and on a phone the button goes under it.
            error
              ? "flex-col gap-3 rounded-3xl p-4 sm:flex-row sm:gap-4 sm:py-2 sm:pe-2 sm:ps-5"
              : "gap-4 rounded-full py-2 pe-2 ps-5"
          }`}
          style={{ animationDelay: "700ms" }}
        >
          <span className="inline-flex items-center gap-2 text-xs font-medium text-[#831843]">
            {error ? (
              <span className="font-semibold text-[#dc2626]">{error}</span>
            ) : dirty ? (
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#be185d]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#be185d] motion-safe:animate-pulse" />
                {t("unsavedChanges")}
              </span>
            ) : savedAt ? (
              <span className="inline-flex items-center gap-1.5 text-[#0e7490]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#22d3ee]" />
                {t("savedAt", { time: savedAt })}
              </span>
            ) : (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-[#22d3ee] motion-safe:animate-pulse" />
                {t("upToDate")}
              </>
            )}
          </span>
          {/* Wrapper qui "sautille" quand des changements sont en attente
              (anim-save-hop sur translateY) — séparé du bouton pour ne pas
              entrer en conflit avec son hover:scale. */}
          <span
            className={`${error ? "w-full sm:w-auto" : ""} inline-block ${
              dirty && !isPending ? "anim-save-hop" : ""
            }`}
          >
            <button
              type="submit"
              disabled={isPending}
              className="group w-full rounded-full bg-gradient-to-br from-[#be185d] to-[#db2777] px-5 py-2 text-sm font-semibold text-white shadow-md transition-all hover:scale-[1.03] hover:shadow-lg active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span className="inline-flex items-center gap-1.5">
                {isPending ? t("saving") : t("saveButton")}
                <svg viewBox="0 0 24 24" fill="none" className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5">
                  <path d="M5 12h14M13 5l7 7-7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </button>
          </span>
        </div>
      </div>
      )}

      {/* Centre d'appels sortant — pour les plans éligibles (premium/admin),
       *  la feature vit dans l'onglet de nav « Appels sortants »
       *  (/dashboard/campaigns). Ici, seule reste la modal d'upsell déclenchée
       *  par la tuile verrouillée des plans inférieurs. */}
      <UpsellModal open={upsellOpen} onClose={() => setUpsellOpen(false)} />
    </form>
  );
}

// ─── Ré-exports historiques ──────────────────────────────────────────────
// Les importeurs externes (dashboard/page, dashboard-preview, admin/users/
// [userId], website-scan-wizard) continuent d'importer depuis
// "./config-form" — on ré-exporte donc les symboles déplacés vers config/.

export type {
  BusinessCentre,
  BusinessConfig,
  BusinessService,
  ChannelNumber,
  DayHours,
  WeekDay,
  WeeklyHours,
} from "./config/types";
export { DEFAULT_BUSINESS } from "./config/types";
export { AdminBadge } from "./config/shared-ui";

