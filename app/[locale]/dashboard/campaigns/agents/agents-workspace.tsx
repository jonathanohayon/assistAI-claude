"use client";

import { useCallback, useEffect, useState } from "react";
import { motion } from "motion/react";
import { useLocale, useTranslations } from "next-intl";

import {
  emptyAgentDraft,
  type OutboundAgentDraft,
  type OutboundAgentListItem,
} from "@/lib/outbound-agents/types";

import { AgentEditor } from "./agent-editor";
import { hydrateVoice, outboundVoiceRefused, voicePatch, type ServedVoice } from "@/components/bricks/voice/voice-ui";
import { LEGACY_OUTBOUND_VOICE_FIELDS, withVoiceConfig } from "@/components/bricks/voice/legacy-fields";
import type { ClientVoice } from "@/components/bricks/voice/voice-client";
import {
  LEGACY_OUTBOUND_PERSONA_FIELDS,
  personaPatch,
  personaSaveIssue,
  personaToOutboundColumns,
  withPersonaConfig,
} from "@/components/bricks/persona/persona-ui";
import { personaFromOutbound } from "@/lib/persona/adapters";
import { GREETING_VARIABLES, type Persona } from "@/lib/persona/contract";
import { useVoiceLabel } from "@/lib/use-voice-label";
import { sheetPatch, sheetSaveIssues, type SheetIssue } from "@/components/bricks/knowledge/knowledge-ui";
import type { CompanySheet } from "@/lib/knowledge/contract";
import { refusedCapabilities, toolsPatch, type ToolsResponse } from "@/components/bricks/tools/tools-ui";
// The screen holds what GET sends: Tools without the client agent secret.
import type { CapabilityKey, PublicTools as Tools } from "@/lib/tools/contract";
import { ManagedAgentView } from "./managed-agent-view";
import { missionFromServed, missionRefused, missionSaveBody, type ScreenMission } from "@/components/bricks/mission/mission-ui";

const ACCENT_AGENTS = "from-[#4f46e5] to-[#7c3aed]";

type View = "list" | "editor" | "managed";

/**
 * Workspace « Agents » — agents IA sortants réutilisables. Liste + éditeur à
 * 5 sections inline (voix / persona / business / notifications / canaux). Un
 * agent est ensuite associé à une ou plusieurs campagnes.
 */
export function AgentsWorkspace({
  asUserId,
  isAdmin = false,
  onBack,
}: {
  asUserId?: string;
  /** Admin viewer: the Voice brick shows its supplier settings. */
  isAdmin?: boolean;
  onBack: () => void;
}) {
  const t = useTranslations("DashboardCampaigns");
  const tPersona = useTranslations("PersonaBrick");
  const tKnowledge = useTranslations("KnowledgeBrick");
  const tMission = useTranslations("MissionBrick");
  const tVoice = useTranslations("VoiceBrick");
  const locale = useLocale();
  const qs = asUserId ? `?asUserId=${encodeURIComponent(asUserId)}` : "";

  const [view, setView] = useState<View>("list");
  const [managed, setManaged] = useState<OutboundAgentListItem | null>(null);
  const [list, setList] = useState<OutboundAgentListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // M2b: the agent's default mission for new campaigns, as its GET returns
  // it (the list leaves it out). `missionBase` = last loaded/saved: the save
  // sends `mission` only when the user picked a different one.
  const [mission, setMission] = useState<ScreenMission | null>(null);
  const [missionBase, setMissionBase] = useState<ScreenMission | null>(null);

  // Persona brick state (saved through agentName/language/greeting until P3).
  const [persona, setPersona] = useState<Persona>(() => personaFromOutbound(null));
  // Last loaded/saved persona; null = a new agent (send it whole on POST).
  const [personaBase, setPersonaBase] = useState<Persona | null>(null);
  // Voice brick state: full Voice on screen, `voiceBase` = last loaded/saved.
  const [voice, setVoice] = useState<ClientVoice>(() => hydrateVoice(null));
  const [voiceBase, setVoiceBase] = useState<ClientVoice>(() => hydrateVoice(null));
  const [draft, setDraft] = useState<OutboundAgentDraft>(() =>
    emptyAgentDraft(locale),
  );
  const [usage, setUsage] = useState(0);
  // Knowledge brick: the ACCOUNT's company sheet (shared by every agent),
  // saved through /api/dashboard/company-sheet; `sheetBase` = last loaded/saved.
  const [sheet, setSheet] = useState<CompanySheet | null>(null);
  const [sheetBase, setSheetBase] = useState<CompanySheet | null>(null);
  const [issues, setIssues] = useState<SheetIssue[]>([]);
  // Per account, told by the server (S5 switch): absent = not used yet.
  const [usesSheet, setUsesSheet] = useState(false);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [savedKey, setSavedKey] = useState(0);
  // Tools brick, per saved agent: the server's answer, the switches on
  // screen, the last saved switches. A new agent has none until saved.
  const [toolsServed, setToolsServed] = useState<ToolsResponse | null>(null);
  const [tools, setTools] = useState<Tools | null>(null);
  const [toolsBase, setToolsBase] = useState<Tools | null>(null);
  // A refused tools save (403 outbound_tools_disabled): shown in words next to the switches.
  const [toolsRefused, setToolsRefused] = useState<CapabilityKey[] | null>(null);

  const loadList = useCallback(async () => {
    try {
      const res = await fetch(`/api/dashboard/outbound-agents${qs}`);
      if (!res.ok) throw new Error("load");
      const data = (await res.json()) as { agents: OutboundAgentListItem[] };
      setList(data.agents ?? []);
      setError(null);
    } catch {
      setError(t("loadError"));
    } finally {
      setLoading(false);
    }
  }, [qs, t]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/dashboard/outbound-agents${qs}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("load"))))
      .then((data: { agents?: OutboundAgentListItem[] }) => {
        if (cancelled) return;
        setList(data.agents ?? []);
        setError(null);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError(t("loadError"));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [qs, t]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/dashboard/company-sheet${qs}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("sheet"))))
      .then((data: { companySheet?: CompanySheet; outboundUsesCompanySheet?: boolean }) => {
        if (cancelled || !data.companySheet) return;
        setSheet(data.companySheet);
        setSheetBase(data.companySheet);
        setUsesSheet(data.outboundUsesCompanySheet === true);
      })
      .catch(() => {
        if (!cancelled) setError(tKnowledge("loadError"));
      });
    return () => {
      cancelled = true;
    };
  }, [qs, tKnowledge]);

  // Unsaved changes: the Live Test runs on the SAVED agent, so it says so.
  const [dirty, setDirty] = useState(false);
  const set = (patch: Partial<OutboundAgentDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setDirty(true);
  };

  const toolsUrl = (agentId: string) =>
    `/api/dashboard/tools?${new URLSearchParams({ ...(asUserId ? { asUserId } : {}), agentId })}`;
  const loadTools = async (agentId: string) => {
    const d = await fetch(toolsUrl(agentId), { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<ToolsResponse>) : null))
      .catch(() => null);
    setToolsServed(d);
    setTools(d?.tools ?? null);
    setToolsBase(d?.tools ?? null);
    setToolsRefused(null);
  };

  const loadMission = async (agentId: string) => {
    const d = await fetch(`/api/dashboard/outbound-agents/${agentId}${qs}`, { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ agent?: { mission?: unknown } }>) : null))
      .catch(() => null);
    const m = missionFromServed(d?.agent?.mission);
    setMission(m);
    setMissionBase(m);
  };

  const openNew = () => {
    setDirty(false);
    setMission(null);
    setMissionBase(null);
    setToolsServed(null);
    setTools(null);
    setToolsBase(null);
    const fresh = emptyAgentDraft(locale);
    setDraft(fresh);
    setPersona(personaFromOutbound(fresh));
    setPersonaBase(null);
    setVoice(hydrateVoice(null));
    setVoiceBase(hydrateVoice(null));
    setUsage(0);
    setError(null);
    setView("editor");
  };

  const openEdit = (a: OutboundAgentListItem) => {
    if (a.managedInApp) {
      setManaged(a);
      setView("managed");
      return;
    }
    setDirty(false);
    const servedPersona = (a as OutboundAgentListItem & { personaConfig?: Persona }).personaConfig ?? personaFromOutbound(a);
    setPersona(servedPersona);
    setPersonaBase(servedPersona);
    const served = hydrateVoice((a as OutboundAgentListItem & { voiceConfig?: ServedVoice }).voiceConfig);
    setVoice(served);
    setVoiceBase(served);
    setDraft({
      id: a.id,
      name: a.name,
      agentName: a.agentName,
      voice: a.voice,
      language: a.language,
      instructions: a.instructions,
      greeting: a.greeting,
      knowledge: a.knowledge,
      knowledgeSources: a.knowledgeSources ?? [],
      notifications: a.notifications ?? {},
      channels: a.channels ?? { phone: true },
      personality: a.personality ?? { vitesse: 5, creativite: 5, reactivite: 5 },
      noiseReductionLevel: a.noiseReductionLevel ?? 8,
    });
    setUsage(a.campaignCount);
    setError(null);
    setToolsServed(null);
    setTools(null);
    setToolsBase(null);
    void loadTools(a.id);
    setMission(null);
    setMissionBase(null);
    void loadMission(a.id);
    setView("editor");
  };

  const save = async () => {
    if (saving) return;
    // Never save a first sentence with braces that would be read aloud.
    if (personaSaveIssue(persona, GREETING_VARIABLES.outbound)) {
      setError(tPersona("saveBlocked"));
      return;
    }
    setError(null);
    setSaving(true);
    try {
      // 1. The account's company sheet, when it changed. Refused → stop,
      //    issues shown in the sheet.
      if (sheet && sheetBase) {
        const changes = sheetPatch(sheetBase, sheet);
        if (Object.keys(changes).length > 0) {
          const sres = await fetch(`/api/dashboard/company-sheet${qs}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ companySheet: changes }),
          });
          const sdata = (await sres.json().catch(() => null)) as { companySheet?: CompanySheet; fields?: string[]; error?: string; cap?: number } | null;
          if (!sres.ok || !sdata?.companySheet) {
            setIssues(sheetSaveIssues(sdata, sheet));
            setError(tKnowledge("issuesTitle"));
            return;
          }
          setIssues([]);
          setSheet(sdata.companySheet);
          setSheetBase(sdata.companySheet);
        }
      }
      // 2. The agent. `mission` is sent only when the user picked another
      //    default (missionSaveBody): any other save leaves it untouched,
      //    even a kind the control doesn't offer. The create route doesn't
      //    read it, so a new agent gets it in a PATCH right after.
      const editing = !!draft.id;
      const missionBody = missionSaveBody(missionBase, mission);
      const res = await fetch(
        `/api/dashboard/outbound-agents${editing ? `/${draft.id}` : ""}${qs}`,
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            {
              ...withPersonaConfig(
                withVoiceConfig(draft, LEGACY_OUTBOUND_VOICE_FIELDS, voicePatch(voiceBase, voice)),
                LEGACY_OUTBOUND_PERSONA_FIELDS,
                personaBase ? personaPatch(personaBase, persona) : persona,
              ),
              ...(editing ? missionBody : {}),
            },
          ),
        },
      );
      if (!res.ok) {
        const refusal = await res.json().catch(() => null);
        // A refused mission: one line in our words, never the reasons.
        if (missionRefused(res.status, refusal)) {
          setError(tMission("saveRefused"));
          return;
        }
        // A refused NEW voice (#666): its own line, the pick kept on screen (unsaved).
        if (outboundVoiceRefused(res.status, refusal)) {
          setError(tVoice("voiceRefused"));
          return;
        }
        throw new Error("save");
      }
      const data = (await res.json()) as { agent: OutboundAgentListItem & { voiceConfig?: ServedVoice; mission?: unknown } };
      if (!editing && data.agent?.id) set({ id: data.agent.id });
      const agentId = data.agent?.id ?? draft.id;
      // The stored mission, re-read from the PATCH answer (#282).
      let servedMission: unknown = data.agent?.mission;
      let missionSaved = editing;
      if (!editing && agentId && missionBody.mission !== undefined) {
        const mres = await fetch(`/api/dashboard/outbound-agents/${agentId}${qs}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(missionBody),
        });
        const mdata = (await mres.json().catch(() => null)) as { agent?: { mission?: unknown } } | null;
        if (!mres.ok) {
          setError(missionRefused(mres.status, mdata) ? tMission("saveRefused") : t("createAgentError"));
        } else {
          servedMission = mdata?.agent?.mission;
          missionSaved = true;
        }
      }
      // A refused pick stays on screen (unsaved) next to its error line.
      if (missionSaved) {
        const m = missionFromServed(servedMission);
        setMission(m);
        setMissionBase(m);
      }
      // The agent's switches, once it exists.
      if (agentId && tools && toolsBase) {
        const tchanges = toolsPatch(toolsBase, tools);
        if (Object.keys(tchanges).length > 0) {
          const tres = await fetch(toolsUrl(agentId), {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tools: tchanges }),
          });
          const tdata = (await tres.json().catch(() => null)) as ToolsResponse | null;
          const refused = refusedCapabilities(tres.status, tdata);
          if (refused) {
            // The server kept the saved switches: show those, and say why in
            // words next to them. The rest of the agent was saved.
            setTools(toolsBase);
            setToolsRefused(refused);
          } else {
            if (!tres.ok || !tdata?.tools) throw new Error("tools");
            setToolsServed(tdata);
            setTools(tdata.tools);
            setToolsBase(tdata.tools);
            setToolsRefused(null);
          }
        }
      } else if (agentId && !editing) {
        void loadTools(agentId);
      }
      const savedPersona = (data.agent as { personaConfig?: Persona } | undefined)?.personaConfig ?? persona;
      setPersona(savedPersona);
      setPersonaBase(savedPersona);
      if (data.agent?.voiceConfig) {
        const saved = hydrateVoice(data.agent.voiceConfig);
        setVoice(saved);
        setVoiceBase(saved);
      }
      setJustSaved(true);
      setSavedKey((n) => n + 1);
      setDirty(false);
      setTimeout(() => setJustSaved(false), 1800);
      await loadList();
    } catch {
      setError(t("createAgentError"));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string, campaignCount: number) => {
    const msg =
      campaignCount > 0
        ? t("deleteAgentConfirmUsed", { count: campaignCount })
        : t("deleteAgentConfirm");
    if (!window.confirm(msg)) return;
    const res = await fetch(`/api/dashboard/outbound-agents/${id}${qs}`, {
      method: "DELETE",
    });
    // The only 409: an agent of the call-centres app during a call. Nothing was deleted.
    if (res.status === 409) {
      window.alert(t("deleteAgentOnCall"));
      return;
    }
    if (draft.id === id || managed?.id === id) setView("list");
    await loadList();
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-12 pt-5 sm:px-6">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 300, damping: 30 }}
        className="relative z-10 flex min-h-[78vh] w-full flex-col overflow-hidden rounded-3xl bg-[#f8fafc] shadow-xl ring-1 ring-black/5"
      >
        {/* Header dégradé indigo→violet (distinct du orange des campagnes). */}
        <div className="relative shrink-0 overflow-hidden bg-gradient-to-br from-[#4f46e5] via-[#7c3aed] to-[#7c3aed] px-6 py-4 text-white">
          <div aria-hidden className="pointer-events-none absolute -right-10 -top-12 h-36 w-36 rounded-full bg-white/15 blur-2xl" />
          <div className="relative flex items-center gap-3">
            <button
              onClick={() => (view === "list" ? onBack() : setView("list"))}
              aria-label={t("back")}
              className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M19 12H5M11 18l-6-6 6-6" />
              </svg>
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/75">
                <AgentGlyph className="h-3.5 w-3.5" />
                <span className="truncate">{t("agentsKicker")}</span>
              </div>
              <h3 className="truncate text-lg font-extrabold tracking-tight">
                {view === "editor"
                  ? draft.agentName.trim() || t("agentsTitle")
                  : (view === "managed" && managed?.agentName.trim()) || t("agentsTitle")}
              </h3>
            </div>
            {view === "editor" && (
              <button
                onClick={save}
                disabled={saving}
                className="flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-white px-4 text-[13px] font-bold text-[#6d28d9] shadow-sm transition hover:bg-white/90 disabled:opacity-60"
              >
                {saving
                  ? t("savingLabel")
                  : justSaved
                    ? t("savedOk")
                    : draft.id
                      ? t("saveCta")
                      : t("createCta")}
              </button>
            )}
          </div>
        </div>

        {/* Editor errors sit outside the scroll area, so a blocked or failed
            save is seen from either save button. */}
        {view === "editor" && error && (
          <p role="alert" className="shrink-0 border-b border-[#fecaca] bg-[#fef2f2] px-6 py-2.5 text-[13px] font-semibold text-[#b91c1c]">
            {error}
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          {/* No AnimatePresence mode="wait": WebKit (Safari) can leave the next view unmounted when the exit never completes (list ↔ editor: the list carries loading / error state); see website-scan-wizard.tsx (15/12). */}
          <>
            {view === "list" ? (
              <motion.div
                key="list"
                initial={{ opacity: 0, x: -12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -8 }}
                transition={{ duration: 0.18 }}
              >
                <ListView
                  list={list}
                  loading={loading}
                  error={error}
                  onNew={openNew}
                  onOpen={openEdit}
                  onDelete={remove}
                />
              </motion.div>
            ) : view === "managed" ? (
              managed && <ManagedAgentView agent={managed} onDelete={() => remove(managed.id, managed.campaignCount)} />
            ) : (
              <motion.div
                key="editor"
                initial={{ opacity: 0, x: 12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 8 }}
                transition={{ duration: 0.18 }}
                className="space-y-4"
              >
                <AgentEditor
                  draft={draft}
                  set={set}
                  persona={persona}
                  onPersonaChange={(next) => {
                    setPersona(next);
                    set(personaToOutboundColumns(next));
                    // A fixed sentence clears the "save blocked" message.
                    if (!personaSaveIssue(next, GREETING_VARIABLES.outbound)) setError(null);
                  }}
                  voice={voice}
                  onVoiceChange={(v) => {
                    setVoice(v);
                    setDirty(true);
                  }}
                  isAdmin={isAdmin}
                  asUserId={asUserId}
                  sheet={sheet}
                  onSheetChange={(next) => {
                    setSheet(next);
                    setIssues([]);
                    setDirty(true);
                  }}
                  sheetIssues={issues}
                  outboundUsesCompanySheet={usesSheet}
                  savedKey={savedKey}
                  mission={mission}
                  onMissionChange={(next) => {
                    setMission(next);
                    setDirty(true);
                  }}
                  toolsServed={toolsServed}
                  tools={tools}
                  onToolsChange={(next) => {
                    setTools(next);
                    setToolsRefused(null);
                    setDirty(true);
                  }}
                  toolsRefused={toolsRefused}
                  dirty={dirty}
                />
                {draft.id && (
                  <button
                    onClick={() => remove(draft.id!, usage)}
                    className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-[#fecaca] bg-[#fef2f2] py-2.5 text-[13px] font-bold text-[#dc2626] transition hover:bg-[#fee2e2]"
                  >
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6h14ZM10 11v6M14 11v6" />
                    </svg>
                    {t("deleteAgent")}
                  </button>
                )}
                {/* Save aussi en bas (long formulaire). */}
                {error && (
                  // Visual copy of the header alert, next to this button;
                  // hidden from screen readers so it is announced once.
                  <p aria-hidden="true" className="text-center text-[13px] font-semibold text-[#b91c1c]">
                    {error}
                  </p>
                )}
                <button
                  onClick={save}
                  disabled={saving}
                  className={`w-full cursor-pointer rounded-2xl bg-gradient-to-br ${ACCENT_AGENTS} py-3 text-sm font-bold text-white shadow-md transition hover:opacity-95 disabled:opacity-60`}
                >
                  {saving
                    ? t("savingLabel")
                    : justSaved
                      ? t("savedOk")
                      : draft.id
                        ? t("saveCta")
                        : t("createCta")}
                </button>
              </motion.div>
            )}
          </>
        </div>
      </motion.div>
    </div>
  );
}

// ─── Liste d'agents ─────────────────────────────────────────────────────────

function ListView({
  list,
  loading,
  error,
  onNew,
  onOpen,
  onDelete,
}: {
  list: OutboundAgentListItem[];
  loading: boolean;
  error: string | null;
  onNew: () => void;
  onOpen: (a: OutboundAgentListItem) => void;
  onDelete: (id: string, campaignCount: number) => void;
}) {
  const t = useTranslations("DashboardCampaigns");
  const voiceLabel = useVoiceLabel();
  if (loading)
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-28 animate-pulse rounded-2xl border border-[#e2e8f0] bg-white"
          />
        ))}
      </div>
    );
  if (error)
    return <p className="text-sm text-[#dc2626]">{error}</p>;

  return (
    <div className="space-y-4">
      <button
        onClick={onNew}
        className={`flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-gradient-to-br ${ACCENT_AGENTS} py-3 text-sm font-bold text-white shadow-md transition hover:opacity-95`}
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 5v14M5 12h14" />
        </svg>
        {t("newAgent")}
      </button>

      {list.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#cbd5e1] bg-white px-6 py-10 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#ede9fe] text-[#7c3aed]">
            <AgentGlyph className="h-6 w-6" />
          </div>
          <p className="text-sm font-bold text-[#18181b]">
            {t("agentsListEmptyTitle")}
          </p>
          <p className="mt-1 text-[13px] text-[#64748b]">
            {t("agentsListEmptyBody")}
          </p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {list.map((a, i) => (
            <motion.div
              key={a.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.04 }}
              className="group flex flex-col rounded-2xl border border-[#e2e8f0] bg-white p-4 transition hover:border-[#8b5cf6]/40 hover:shadow-md"
            >
              <div className="flex items-start gap-3">
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${ACCENT_AGENTS} text-white`}>
                  <AgentGlyph className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-bold text-[#18181b]">
                    {a.agentName}
                  </p>
                  <p className="mt-0.5 truncate text-[12px] text-[#64748b]">
                    {voiceLabel(a.voice)} · {a.language.toUpperCase()}
                  </p>
                </div>
              </div>
              <p className="mt-3 text-[11px] font-semibold text-[#94a3b8]">
                {t("usedInCampaigns", { count: a.campaignCount })}
              </p>
              <div className="mt-3 flex items-center gap-2">
                <button
                  onClick={() => onOpen(a)}
                  className="flex-1 cursor-pointer rounded-xl border border-[#e2e8f0] bg-white py-2 text-[12px] font-bold text-[#6d28d9] transition hover:bg-[#f5f3ff]"
                >
                  {t("openCta")}
                </button>
                <button
                  onClick={() => onDelete(a.id, a.campaignCount)}
                  aria-label={t("deleteAgent")}
                  className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-[#e2e8f0] bg-white text-[#94a3b8] transition hover:border-[#fecaca] hover:bg-[#fef2f2] hover:text-[#dc2626]"
                >
                  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6h14ZM10 11v6M14 11v6" />
                  </svg>
                </button>
              </div>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Glyphes (SVG, pas d'emoji) ─────────────────────────────────────────────

function AgentGlyph({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="8" width="16" height="11" rx="3" />
      <path d="M12 8V4M9 13h.01M15 13h.01M2 12v3M22 12v3" />
    </svg>
  );
}

