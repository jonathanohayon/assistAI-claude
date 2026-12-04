// V6: the server side of the add-agent wizard. SERVER ONLY.
//
// What the wizard page may do, decided HERE from the switches and the
// account's page; the client gets the outcome as a kind and booleans only:
//   read_only = CONNECTORS_WRITE (and CLIENT_AGENT) closed for this session
//               (V5's voxAccess): V5's read-only line + back, zero controls;
//   cant_add  = the server refuses one more agent (canAdd: trial_limit /
//               max_reached / orders_closed): V5's line for that reason +
//               back, zero controls. The wizard never reaches a state that
//               needs a payment;
//   wizard    = the three steps; `numbersOpen` = CONNECTOR_NUMBERS gives this
//               session a provider (lib/connectors/numbers-switch.ts: dry /
//               on, admin for an admin): closed → step 3 says numbers open
//               soon, no claim;
//   resume    = ?agent=<id>, an agent of this account left before its
//               number: the wizard straight at step 3 for that agent (it
//               already counts toward the limit, so canAdd is not asked).
//               An id that is not one of the account's agents → 404; an
//               agent that already has its number → its settings page.
// The allowed ports are read from lib/net/safe-url.ts (server-only) and
// handed over, so the client's check never retypes them.
import { notFound, redirect } from "next/navigation";

import type { VoxAddView, VoxAgentsView } from "@/components/vox/agents";
import type { VoxLocale } from "@/components/vox/locales";
import { voxAgentHref } from "@/components/vox/routes";
import { voxVoiceChoiceView, type VoxVoiceChoice } from "@/components/vox/voices";
import { connectorNumbersMode, connectorNumbersProvider } from "@/lib/connectors/numbers-switch";
import type { ConnectorMode } from "@/lib/connectors/types";
import { ALLOWED_PORTS } from "@/lib/net/safe-url";

import { loadVoxAccount, type VoxAccountDeps } from "./account-source";

export type VoxWizardView =
  | { kind: "read_only" }
  | { kind: "cant_add"; add: Exclude<VoxAddView, { kind: "add" }> }
  | {
      kind: "wizard";
      numbersOpen: boolean;
      allowedPorts: number[];
      resume: { id: string; name: string; mode: ConnectorMode; url?: string } | null;
      /** The server's voiceChoice (#483), projected: the account's, or the resumed agent's own. null = no picker. */
      voiceChoice: VoxVoiceChoice | null;
    };

/** Pure: the wizard's view from the account's view, the switches and the session's role. */
export function voxWizardView(
  view: VoxAgentsView,
  env: Record<string, string | undefined>,
  isAdmin: boolean,
  resumeId: string | null,
  locale: VoxLocale,
): VoxWizardView {
  if (view.readOnly) return { kind: "read_only" };
  let resume: { id: string; name: string; mode: ConnectorMode; url?: string } | null = null;
  if (resumeId !== null) {
    const a = view.agents.find((x) => x.id === resumeId && !x.derived);
    if (!a) notFound();
    if (!a.resume) redirect(voxAgentHref(locale, a.id));
    resume = { id: a.id, name: a.name, mode: a.mode };
  } else if (view.add.kind !== "add") {
    return { kind: "cant_add", add: view.add };
  }
  return {
    kind: "wizard",
    numbersOpen: connectorNumbersProvider(connectorNumbersMode(env), isAdmin) !== null,
    allowedPorts: [...ALLOWED_PORTS],
    resume,
    voiceChoice: null,
  };
}

/** TODO(tamaraVlad #562): the account's trialReused travels with the view (optional; read `=== true`). */
export type VoxWizardPage = VoxWizardView & { trialReused?: boolean };

export async function loadVoxWizard(locale: VoxLocale, deps: VoxAccountDeps, resumeId: string | null): Promise<VoxWizardPage> {
  const { view, userId, trialReused } = await loadVoxAccount(locale, deps);
  const reused = trialReused === undefined ? {} : { trialReused };
  const w = voxWizardView(view, deps.env, await deps.isAdmin(), resumeId, locale);
  if (w.kind !== "wizard") return { ...w, ...reused };
  // The voice choice is read on the server (the same reader as GET
  // …/connectors/voice-choice, or the resumed agent's own as GET [id]).
  const [choice, detail] = await Promise.all([
    deps.loadVoiceChoice ? deps.loadVoiceChoice(userId, w.resume?.id ?? null) : null,
    // B7: a resumed agent's saved address, shown in its field.
    w.resume && deps.loadDetail ? deps.loadDetail(userId, w.resume.id) : null,
  ]);
  const resume = w.resume && detail?.url ? { ...w.resume, url: detail.url } : w.resume;
  return { ...w, resume, voiceChoice: voxVoiceChoiceView(choice), ...reused };
}
