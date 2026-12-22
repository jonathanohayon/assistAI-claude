"use client";

// Reception's voice tile: the ONE voice module (components/voice-module) mounted whole, over reception's own data
// and save. It replaced VoiceBrick (deleted) on the three surfaces that hold reception's voice data: the config form
// (app/[locale]/dashboard/config-form.tsx), the outbound agent editor and the « wow » preview, each with its own
// `surface` (voice-module-adapters/{reception,outbound-agent,wow-preview}.ts). On the config form:
//   - props: receptionModuleProps (components/voice-module-adapters/reception.ts) = TODAY's VoiceBrick gating;
//   - edits: receptionApply → mergeClientVoice, so the form's voicePatch and the PUT body are unchanged;
//   - NO slots (VP 16/12): the module renders no site JSX; its level-2 / level-3 controls are the module's own,
//     behind capabilities mapped by reception.ts;
//   - the mic test: the module's card over the existing live-test transport (reception-test.ts); the page's own
//     live-test column is not rendered while this tile is open (exactly one test card on the tile).
// No save here: the config form's dock saves, as before. No className on the module: its colours come from
// ./voice-module-theme.reception.css (only CSS differs between the two sites, Jonathan 16/12).

import { useLocale, useMessages, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";

import { VoiceModule } from "@/components/voice-module/VoiceModule";
import { fieldErrorPlacement, remainingFieldErrors } from "@/components/voice-module/field-errors";
// Reception's colours for the module. Imported AFTER the module (which imports its own voice-module.css) so it
// comes later in the merged CSS (Next 16 docs, CSS « Ordering and Merging »). Global CSS stays loaded across
// client navigations (same docs), so the theme should scope itself to this mount's [data-voice-site="reception"].
import "./voice-module-theme.reception.css";
import type { AdminFieldSet, VoiceModuleDraft, VoiceModuleEdit, VoiceModuleLocale, VoiceSampleLanguage, VoiceTestSession } from "@/components/voice-module/types";
import { RECEPTION_SURFACE, receptionApply, receptionDraft, receptionModuleProps, type ReceptionSurface } from "@/components/voice-module-adapters/reception";
import { createReceptionStartTest } from "@/components/voice-module-adapters/reception-test";
import { useDeveloperMode } from "@/components/bricks/use-developer-mode";
import { useVoiceName } from "@/lib/use-voice-label";
import { voiceSlug } from "@/lib/voice/voice-label";

import { useTestAccountAction } from "@/components/live-test/test-account-action";

import { OwnVoiceAgentsNote, showOwnVoiceAgentsNote } from "./OwnVoiceAgentsNote";
import { useVoiceSample } from "./use-voice-samples";
import type { ReceptionAdminKit } from "./reception-admin-fields";
import { mergeClientVoice, type ClientVoice, type ClientVoiceParse } from "./voice-client";
import type { ServedVoiceChoice } from "./voice-ui";

/** What reception's test draft carries (its token body: voiceId + speed). */
const RECEPTION_TEST_CARRIES = ["voice", "pace"] as const;

export interface ReceptionVoiceModuleProps {
  value: ClientVoice;
  /** Every accepted edit: the next voice (the form sets it and marks itself dirty). */
  onChange: (next: ClientVoice) => void;
  isAdmin: boolean;
  /** Admin acting on a tenant: that tenant's developer mode and live test. */
  asUserId?: string | null;
  primaryLanguage?: string | null;
  /** V8c: the server's voice choice for the account's engine. */
  choice?: ServedVoiceChoice | null;
  hasOwnVoiceAgents?: boolean;
  /**
   * The VOICE has unsaved changes (#765, « test what you see »): receptionVoiceDirty(savedVoice, voice), the save's
   * own voicePatch, never the form's general dirty flag (an hours edit is not a voice to test). Then the test plays
   * the DRAFT voice (receptionTestProfile in the token body) and the card says so (the draft sentence, as vox);
   * clean → today's token body and no line.
   */
  voiceDirty?: boolean;
  /**
   * The outbound agent editor's unsaved changes (surface with an agentId): that test runs the SAVED agent, so the
   * card says so (LiveTest.saveFirst). Unused on reception's tile, where voiceDirty drives the draft test.
   */
  dirty?: boolean;
  /** Tests: the mic test's transport (default: the live-test room). */
  startTest?: (draft: VoiceModuleDraft) => Promise<VoiceTestSession>;
  /** Tests: the developer mode (default: the account's, useDeveloperMode). */
  developerMode?: boolean;
  /**
   * #671 (admin only): the voice as last SAVED, a new object after each save (VoiceBrick's savedValue): the admin
   * block re-reads the account's GPT-Live state then, and compares the engine select with the SAVED engine.
   */
  savedValue?: ClientVoice;
  /** Tests: an admin kit already loaded (default: loaded by the module's loader, admins only). */
  adminKit?: ReceptionAdminKit;
  /**
   * Which surface mounts reception's voice data (VoiceBrick's props there, as data): reception's tile (default,
   * RECEPTION_SURFACE), the outbound agent editor (voice-module-adapters/outbound-agent.ts), the « wow » preview
   * (voice-module-adapters/wow-preview.ts). The same data-voice-site="reception" theme on all three.
   */
  surface?: ReceptionSurface;
  /**
   * Q2 (VP): the last refused save's NEUTRAL field ids (receptionVoiceFieldErrors), a new array per refusal: each
   * whose control is on screen shows its sentence ON it (the module). Absent / [] = none.
   */
  fieldErrors?: readonly string[];
  /** An edit cleared some of them (the edited control's): the form keeps the rest. */
  onFieldErrorsChange?: (next: readonly string[]) => void;
  /**
   * After each new `fieldErrors`: the ids the module could NOT place (unknown, or their control not on screen for
   * this viewer): the form then shows its generic sentence (DashboardConfig.errVoiceSave) where it shows it today.
   */
  onUnplacedFieldErrors?: (unplaced: string[]) => void;
}

/**
 * The described admin fields' loader (capability adminEngine, admins only): the admin kit is reached ONLY through
 * this dynamic import(), so its supplier words stay in that chunk. Called by the module once, on the FIRST OPEN of
 * its developer disclosure (Q3, VP item 9; before Q3: on mount). Exported for the units.
 */
export async function loadReceptionAdminKit(opts: Parameters<typeof import("./reception-admin-fields").createReceptionAdminKit>[0]): Promise<ReceptionAdminKit> {
  const m = await import("./reception-admin-fields");
  return m.createReceptionAdminKit(opts);
}

/**
 * One described-admin edit → the form's next voice (the kit's patch through mergeClientVoice, VoiceAdminFields'
 * onPatch → VoiceBrick apply()); null = no change. An adminAction runs on the kit and changes no voice.
 */
export function receptionAdminEdit(kit: ReceptionAdminKit | null, prev: ClientVoice, edit: VoiceModuleEdit): ClientVoiceParse | null {
  if (!kit) return null;
  if (edit.kind === "adminAction") {
    void kit.action(edit.id);
    return null;
  }
  if (edit.kind !== "adminField") return null;
  const patch = kit.patch(edit.id, edit.value, prev);
  return patch ? mergeClientVoice(prev, patch) : null;
}

const MODULE_LOCALES: readonly VoiceModuleLocale[] = ["fr", "en", "he"];

export const moduleLocale = (l: string): VoiceModuleLocale =>
  (MODULE_LOCALES as readonly string[]).includes(l) ? (l as VoiceModuleLocale) : "fr";

/**
 * One module edit → the form's next voice; null = the edit has no reception control (nothing changes, nothing
 * dirty). The voice as served goes back when the customer re-picks the voice the calls use (VoiceBrick's servedName).
 */
export function receptionModuleEdit(
  prev: ClientVoice,
  draft: VoiceModuleDraft,
  edit: VoiceModuleEdit,
  ctx: { choice?: ServedVoiceChoice | null; servedVoiceId?: string },
): ClientVoiceParse | null {
  const r = receptionApply(prev, draft, edit, ctx);
  return r.ok && r.value === prev ? null : r;
}

export function ReceptionVoiceModule({
  value,
  onChange,
  isAdmin,
  asUserId,
  primaryLanguage,
  choice,
  hasOwnVoiceAgents = false,
  voiceDirty = false,
  dirty = false,
  startTest: givenStartTest,
  developerMode,
  savedValue,
  adminKit,
  surface = RECEPTION_SURFACE,
  fieldErrors,
  onFieldErrorsChange,
  onUnplacedFieldErrors,
}: ReceptionVoiceModuleProps) {
  const t = useTranslations("VoiceBrick");
  const locale = moduleLocale(useLocale());
  const dev = useDeveloperMode(asUserId);
  const testAccountAction = useTestAccountAction();
  const sampleLanguage: VoiceSampleLanguage = primaryLanguage === "he" || primaryLanguage === "en" ? primaryLanguage : "fr";
  const sampleFor = useVoiceSample(sampleLanguage);
  const nameOf = useVoiceName();
  const [error, setError] = useState<string | null>(null);
  const messages = useMessages() as Record<string, unknown>;
  const appLocale = useLocale();

  // The described admin fields: the kit (lazy) once the module asked for it; every kit change re-renders.
  const [kit, setKit] = useState<ReceptionAdminKit | null>(adminKit ?? null);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const opened = useRef(value);
  const latest = useRef({ value, savedValue });
  useEffect(() => {
    latest.current = { value, savedValue };
  });
  const loadAdminFields = useCallback(async (): Promise<AdminFieldSet> => {
    const k = await loadReceptionAdminKit({ locale: appLocale, messages, asUserId: asUserId ?? null, primaryLanguage: primaryLanguage ?? null, opened: opened.current });
    k.subscribe(bump);
    setKit(k);
    return k.fields(latest.current.value, latest.current.savedValue);
  }, [appLocale, messages, asUserId, primaryLanguage]);
  useEffect(() => () => kit?.dispose(), [kit]);
  // #671: a new saved voice → re-read GPT-Live (VoiceAdminFields' effect on savedValue).
  const firstSaved = useRef(true);
  useEffect(() => {
    if (firstSaved.current) {
      firstSaved.current = false;
      return;
    }
    kit?.refreshAfterSave();
  }, [savedValue, kit]);

  // Choice mode: the voice as served (VoiceBrick's servedName), refreshed when a new choice is served.
  const servedName = useRef(value.voiceId);
  useEffect(() => {
    if (choice && !choice.options.some((o) => voiceSlug(o.id) === value.voiceId)) servedName.current = value.voiceId;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when a new choice is served
  }, [choice]);

  const agentId = surface.agentId;
  const startTest = useMemo(
    () =>
      givenStartTest ??
      // #765 draft profile (voiceDirty) on reception's tile; reception-test.ts never sends it with an agentId.
      createReceptionStartTest({ asUserId: asUserId ?? undefined, ...(agentId ? { agentId } : {}), dirty: voiceDirty }),
    [givenStartTest, asUserId, agentId, voiceDirty],
  );

  const props = receptionModuleProps({
    value,
    isAdmin,
    developerMode: developerMode ?? dev.on,
    // The receptionist's call honours pace (V9); the outbound editor and the preview had no pace.
    showPace: surface.showPace,
    micTest: surface.micTest,
    choice,
    sampleUrl: sampleFor,
    nameOf,
    // Q2: the samples' one language, said under the cards; the voice named once where the host's header names it.
    sampleLanguage,
  });

  const adminFields = kit ? kit.fields(value, savedValue) : undefined;

  // Q2: which refused ids the module cannot place → the form's generic sentence. Reported once per new list.
  const unplaced = fieldErrorPlacement(fieldErrors, { ...props, adminFields }).unplaced.join("\n");
  const reportUnplaced = useRef(onUnplacedFieldErrors);
  useEffect(() => {
    reportUnplaced.current = onUnplacedFieldErrors;
  });
  useEffect(() => {
    if (fieldErrors?.length) reportUnplaced.current?.(unplaced ? unplaced.split("\n") : []);
  }, [fieldErrors, unplaced]);

  return (
    <div data-voice-site="reception" className="flex flex-col gap-5">
      <VoiceModule
        locale={locale}
        {...props}
        loadAdminFields={loadAdminFields}
        adminFields={adminFields}
        // Q3 (VP item 5c): the voice as last SAVED, mapped like the value: « Modifié » per section and each changed
        // control's « Réinitialiser » (back to it). Absent (the outbound editor, the « wow » preview) → neither.
        {...(savedValue ? { saved: receptionDraft(savedValue, choice) } : {})}
        {...(fieldErrors?.length ? { fieldErrors } : {})}
        onChange={(draft, edit) => {
          if (fieldErrors?.length && onFieldErrorsChange) {
            const rest = remainingFieldErrors(fieldErrors, edit, adminFields);
            if (rest !== fieldErrors) onFieldErrorsChange(rest);
          }
          const r =
            edit.kind === "adminField" || edit.kind === "adminAction"
              ? receptionAdminEdit(kit, value, edit)
              : receptionModuleEdit(value, draft, edit, { choice, servedVoiceId: servedName.current });
          if (!r) return;
          if (r.ok) {
            setError(null);
            onChange(r.value);
          } else {
            setError(r.error);
          }
        }}
        // #765: reception's tile tests the DRAFT voice when the VOICE is dirty (receptionTestProfile in the token
        // body), so the card shows the draft sentence, as vox, never « save first ». A saved outbound agent's test
        // (agentId) runs the SAVED agent: the card's own honest line (« tests saved » + LiveTest.saveFirst) when the
        // editor is dirty; it replaces the site's former « save first » paragraph (no site JSX around the module).
        {...(surface.micTest
          ? // VP 18/12: reception's test draft carries the voice + the pace (voiceId + speed), nothing else.
            { startTest, dirty: agentId ? dirty : voiceDirty, testUsesDraft: !agentId, testCarries: RECEPTION_TEST_CARRIES, testAccountAction }
          : {})}
      />
      <OwnVoiceAgentsNote show={showOwnVoiceAgentsNote({ isAdmin, asUserId, hasOwnVoiceAgents })} />
      {error && (
        <p role="alert" className="text-xs font-semibold text-[#b91c1c]">
          {t("invalid")}
        </p>
      )}
    </div>
  );
}
