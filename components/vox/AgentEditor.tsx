"use client";

// V5: one agent's settings (C2 .panel "Réglages de l'agent", C3 look). The
// state, rules and requests are the headless hook's
// (lib/connectors/client/use-connector-editor.ts, B4 routes); this file only
// draws them. `write` is the server's boolean (CONNECTORS_WRITE for this
// session): false → the panel with its values and NO action at all (no
// enabled input, switch, regenerate, test, save or delete), plus one neutral
// line.
//   per agent, editable: name, address (B7: the saved one is shown and
//     edited in place), Tamara's role, the voice (#483), on/off, the signing secret (write-only:
//     "Défini" + "Régénérer"; the new value shows ONCE, after a confirmation
//     that warns the old one stops working);
//   per agent, shown: the number (NEVER the admin's label), the last test
//     and the last call (B7 lastCallAt, a date); an OFF legacy card: no switch, no Tester (its writes 404);
//   fixed, shown: the holding line (no field: its text is fixed per call
//     language), the response limit;
//   account fact, read-only: the voice engine (never a per-agent setting).
// A test says whether the agent answered and, on a pass, this try's time
// (V10, built client-side from the route's ms: the server HTML holds none);
// a mode saved after a test says "run it again" and drops the old time.
//
// PR 4b layout (VP 14/12): an ULTRAMARINE header card first (the status dot,
// the name as the page's h1, the number in yellow, the state's word and its
// ONE way-forward line), then the settings, « Voix et style » (the ONE voice
// module, its mic card inside it), the ONE save bar (agent + voice, VP 16/12),
// the last test, the documentation links and the calls. The dot pulses only for an online
// agent with a success (connectorSuccessSeen: a passed test or a reached call);
// online with no signal yet, it stays still and says « Pas encore testé ».
import { Fragment, useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { deleteNumberLine } from "@/lib/connectors/delete-number-line";
import { draftOf } from "@/lib/connectors/client/connector-editor-store";
import { useConnectorEditor, type ConnectorDraft, type EditorAction, type EditorStatus } from "@/lib/connectors/client/use-connector-editor";
import { connectorSuccessSeen } from "@/lib/connectors/state";
import type { NumberUnavailableReason } from "@/lib/connectors/number-availability-kind";
import type { ConnectorMode } from "@/lib/connectors/types";
import { CONNECTOR_NAME_MAX } from "@/lib/connectors/validate";
import { refusedAddress } from "@/lib/connectors/client/wizard-url";
import { formatPhone } from "@/lib/format-phone";

import { voxDeleteNumberKept, voxSetupLineOf, type VoxAgent } from "./agents";
import { useLeaveWarning } from "./leave-warning";
import { agentUnsavedOf, forgetUnsaved, keepUnsaved, unsavedFor, voiceUnsavedOf } from "./unsaved-memory";
import { UnsavedKept } from "./UnsavedKept";
import { LeaveGuard } from "./LeaveGuard";
import { Button, TextLink } from "./Button";
import { AgentAvatar } from "./AgentAvatar";
import { AvatarPicker } from "./AvatarPicker";
import { Dialog } from "./Dialog";
import { DrawnCheck } from "./DrawnCheck";
import { Input, Select } from "./Field";
import { InfoTip, type VoxAgentTips } from "./InfoTip";
import type { VoxLocale } from "./locales";
import { dotPulse } from "./motion/engine";
import { Card, LabelTip, Panel, PanelRow } from "./Panel";
import { NumberCopy } from "./NumberCopy";
import { pillLook, type PillLook } from "./Pill";
import { useVoxRailRefresh } from "./rail-refresh";
import { VOX_LIVE_TEST_ANCHOR, voxAgentHref, voxHref, voxResumeHref } from "./routes";
import { SecretField } from "./SecretField";
import { Switch } from "./Switch";
import { agentItselfFailed, testStateMessage } from "./test-result";
import { ListenButton } from "./ListenButton";
import { fillSampleAgent, isSampleAgentUrl } from "./sample-agent";
import { VoicePicker } from "./VoicePicker";
import { barAnswer, type Awaited, type Press } from "./save-answer";
import { VoiceAgentRole, VoiceAnswerAtBar, VoiceSaveReport, type VoiceSaveHandle } from "./voice-dirty";
import { voxVoiceCurrent, voxVoiceLabel } from "./voice-label";
import { AddressHelp } from "./AddressHelp";
import { goToAnchor } from "./anchor-focus";
import { TestExchange } from "./TestExchange";
import { SignInAgain } from "./SignInAgain";
import { voxCurrentOutsideList, voxPickableVoices, type VoxVoiceChoice } from "./voices";
import { useToast } from "./Toast";
import { voxDate } from "./vox-date";

export type AgentEditorProps = {
  locale: VoxLocale;
  /** F4: the account's display zone (the server's loadDisplayTimeZone), for a fresh « Dernier test ». */
  timeZone: string;
  agent: VoxAgent;
  /** The server's word: CONNECTORS_WRITE (and CLIENT_AGENT) open for this session. */
  write: boolean;
  /** Pre-formatted on the server (same text on the server and in the browser). */
  lastCallText: string | null;
  lastTestText: string | null;
  /** B7: the customer's own saved address (GET …/connectors/[id]); null = not read. */
  savedUrl: string | null;
  /** #483: this agent's voice choice (its own, or the account's); null = no picker. */
  voiceChoice: VoxVoiceChoice | null;
  /**
   * « Voix et style » (the page's VoxVoiceSection: the ONE voice module), drawn under the settings. It has no save
   * button: it reports its unsaved state and its save() (./voice-dirty.ts) and the editor's ONE bar saves both.
   */
  voiceStyle?: ReactNode;
  /** M3: « Voix et style » carries the « Moteur vocal » row (switch on + the view's engine choice): no read-only engine row here. */
  engineInVoiceStyle?: boolean;
  /** The « i » notes (address, role, secret), built on the server from the contract facts (compte/agent-tips.ts); absent = none. */
  tips?: VoxAgentTips;
  /** VOX_MIC_TEST=on for this tenant session (the mic card lives in the voice module): the calls card's mic line. */
  micOn?: boolean;
  /** The documentation card's three links (compte/agent-tips.ts voxAgentDocLinks); absent / empty = no card. */
  docLinks?: readonly { href: string; text: string }[];
  /** CONNECTOR_NUMBERS open for this session (the calls card's no-number line). */
  numbersOpen?: boolean;
  /**
   * An agent without a number: the « Numéro » row's content (NumberChoice, server-rendered) and whether a
   * number can be taken now. Absent (writes closed, a failed read) = « Pas encore de numéro » alone.
   */
  numberChoice?: { ok: boolean; reason?: NumberUnavailableReason; row: ReactNode };
  /** VOX_SAMPLE_AGENT_LIVE (read by the page): « Utiliser l'agent de démo » under the editable address field; absent = none. */
  sampleAgent?: boolean;
  /**
   * The account's calls are refused now: the words' key (the reason, or the returning / deferred account's own line).
   * The page then says « En pause » and never « En ligne » or « Composez le numéro ». null / absent = calls taken, or not known.
   */
  callsPausedKey?: string | null;
  /** A trial's one number: deleting this agent uses it up for good (the delete dialog says so). */
  trialNumber?: boolean;
  /** The account this page was rendered for (lib/connectors/expected-account.ts): its writes are refused under another one. */
  accountId?: string | null;
  /** The server's word (lib/connectors/secret-shown.ts): made on the demo, never shown, not regenerated since. Absent = not read. */
  secretNeverShown?: boolean;
  /** lib/net/safe-url.ts ALLOWED_PORTS (read on the server): a refused address then says why. Absent = the general sentence. */
  allowedPorts?: readonly number[];
  /** The live test card's title (./test-card-title.ts), with `micOn`: « Appels » with no number yet points there. */
  testCardTitle?: string;
};

/** The saved version what is typed here goes over. */
const versionOf = (d: ConnectorDraft): string => JSON.stringify([d.name, d.avatar, d.url, d.mode, d.voiceId]);

/** The anchor of the last-test card (the header's « Lancer le test » points at its « Tester »). */
export const AGENT_TEST_ANCHOR = "vx-agent-test";

/** What the header says under the name for a state: its way forward, or « Pas encore testé » (online, no signal). */
export type HeadLine = { kind: "way"; key: string; values?: Record<string, string> } | { kind: "untested" } | null;

/**
 * The header's line (VP 14/12): off / setup_incomplete / unreachable (and an
 * unknown state) → the state's ONE way forward; online with no success and no
 * stored test → « Pas encore testé »; otherwise nothing.
 */
export function headLine(look: PillLook, a: { setupLine: string | null; setupIssue?: unknown; lastTestAt: string | null; success: boolean }): HeadLine {
  if (look === "off") return { kind: "way", key: "account.agent.way.off" };
  if (look === "setup_incomplete") return { kind: "way", key: `account.agents.setup.${a.setupLine ?? voxSetupLineOf(a.setupIssue)}` };
  if (look === "unreachable") return { kind: "way", key: "account.agent.way.unreachable" };
  if (look === "check") return { kind: "way", key: "account.agents.setup.generic" };
  return !a.success && !a.lastTestAt ? { kind: "untested" } : null;
}

/**
 * The calls card's line when no call was made (VP 14/12; « Composez le numéro »
 * ONLY for an agent that can answer: online or unreachable, never off or
 * setup_incomplete). No « résumé » promise: a reached call can have none
 * (lib/calls/summary-slot.ts: unavailable / missing).
 */
export function callsEmptyKey(look: PillLook, hasNumber: boolean, numbersOpen: boolean, noNumber?: NumberUnavailableReason): string {
  // « Prenez un numéro » only when one can be taken: the trial's one number used says so, any other refusal promises nothing.
  if (!hasNumber && numbersOpen && noNumber === "trial_number_used") return "account.agents.number.used";
  if (!hasNumber && numbersOpen && noNumber && noNumber !== "numbers_closed") return "account.agent.callsEmpty.later";
  if (!hasNumber) return numbersOpen && !noNumber ? "account.agent.callsEmpty.noNumberOpen" : "account.agent.callsEmpty.noNumberClosed";
  return look === "online" || look === "unreachable" ? "account.agent.callsEmpty.withNumber" : "account.agent.callsEmpty.later";
}

const MODES: readonly ConnectorMode[] = ["lead", "voice"];

/**
 * The "Dernier test" date: the server's text while the stored test is the one
 * the page was rendered with; a test run here (or a mode change that cleared
 * it) → the editor's stored lastTestAt, formatted the same way (no reload).
 */
export function lastTestRowText(renderedAt: string | null, renderedText: string | null, currentAt: string | null, locale: VoxLocale, timeZone: string): string | null {
  if (currentAt === renderedAt) return renderedText;
  return currentAt ? voxDate(currentAt, locale, timeZone) : null;
}

function statusKey(s: EditorStatus): string | null {
  if (!s) return null;
  return s.kind === "saved" ? "saved" : `refused.${s.refused}`;
}

export function AgentEditor({ locale, timeZone, agent, write, lastCallText, lastTestText, savedUrl, voiceChoice, voiceStyle, engineInVoiceStyle = false, tips, micOn = false, docLinks = [], numbersOpen = false, numberChoice, sampleAgent = false, callsPausedKey = null, trialNumber = false, accountId = null, allowedPorts, testCardTitle, secretNeverShown }: AgentEditorProps) {
  const t = useTranslations("Vox");
  const router = useRouter();
  const toast = useToast();
  // The app shell's rail re-reads after each successful write (a no-op outside the shell).
  const refreshRail = useVoxRailRefresh();
  const ids = useId();
  const name = agent.name.trim() === "" ? t("account.agents.defaultName") : agent.name;
  // An OFF legacy card can't be written (its writes 404): no switch, no Tester, no field.
  const canWrite = write && !(agent.derived && !agent.enabled);
  // The « i » notes are controls: only where the panel can be written (write off → zero controls, as before).
  const tip = canWrite ? tips : undefined;
  const voices = voxPickableVoices(voiceChoice);
  // Picked = the current voice when listed; a current voice outside the list
  // is named in one line, and no radio is checked (saving without a pick sends nothing).
  const currentVoice = voiceChoice?.current && voices.some((v) => v.slug === voiceChoice.current) ? voiceChoice.current : "";
  const outside = voxCurrentOutsideList(voiceChoice);
  const converted = useRef(false);
  // What was typed here before a Back, kept over these same saved values (./unsaved-memory.ts).
  const saved = { url: savedUrl ?? "", voiceId: currentVoice };
  const [restore] = useState(() => (canWrite ? unsavedFor<ConnectorDraft>({ account: accountId, of: agentUnsavedOf(agent.id) }, versionOf(draftOf(agent, saved))) : null));
  const e = useConnectorEditor({
    connector: agent,
    writable: canWrite,
    saved,
    restore,
    // The legacy card became a real row: the address bar follows, the page stays (and its one-time secret with it).
    onConverted: (id) => {
      converted.current = true;
      window.history.replaceState(null, "", voxAgentHref(locale, id));
    },
    onDeleted: (kept) => {
      forgetTyped();
      toast("success", t(kept === false ? "account.agents.deletedReleased" : number ? "account.agents.deleted" : "account.agents.deletedOnly", { name }));
      router.push(voxHref(locale, "agents"));
    },
    onChanged: () => {
      // The page too (true): Back must not bring its old values. What is typed here stays: the store keeps it. Not after
      // the legacy card's conversion: its new address would remount the page.
      refreshRail(!converted.current);
    },
    accountId,
  });
  const c = e.connector;
  const forgetTyped = () => {
    for (const part of [agentUnsavedOf(c.id), voiceUnsavedOf(c.id)]) forgetUnsaved({ account: accountId, of: part });
  };
  useEffect(() => {
    if (!canWrite) return;
    const key = { account: accountId, of: agentUnsavedOf(c.id) };
    if (e.dirty) keepUnsaved(key, versionOf(e.base), e.draft);
    else forgetUnsaved(key);
  }, [canWrite, accountId, c.id, e.dirty, e.base, e.draft]);
  // The browser's own leave warning while THIS panel has unsaved changes (the voice section registers its own).
  useLeaveWarning(canWrite && (e.dirty || e.busy));
  // Task C: the marker follows the STORED address (the page's savedUrl, then each save's), never the draft.
  const sample = isSampleAgentUrl(e.base.url);
  // Still true once their own address is saved over the demo's: that is when the secret is needed.
  const [fromDemo, setFromDemo] = useState(sample);
  if (sample && !fromDemo) setFromDemo(true);
  // « Défini » alone would suggest the customer holds the secret. On the demo: said as long as it is on it. On their own
  // address: until a new one is made, or a test passed there (their agent accepts Tamara as it is).
  const secretUnseen = canWrite && c.secretSet && !e.revealed && (sample || ((secretNeverShown ?? fromDemo) && c.lastTestOk !== true));
  // VP 15/12 (Jonathan): an agent always has an address, so the editor's offer is ALWAYS visible under the
  // editable field; it replaces the address IN THE FIELD only (the store's setter), Save stays the customer's.
  // Hidden only when the field already holds the sample (nothing to replace).
  const offerSample = canWrite && sampleAgent && !isSampleAgentUrl(e.draft.url);
  const replaceSampleUrl = () => {
    const field = document.getElementById(`${ids}-url`);
    if (field instanceof HTMLInputElement) {
      field.focus();
      field.select();
    }
  };
  const lastTestShown = lastTestRowText(agent.lastTestAt, lastTestText, c.lastTestAt, locale, timeZone);
  const number = agent.number ?? agent.mainNumber;
  // In a sentence: isolated, and on one line (no-break spaces and hyphens).
  const isolated = (n: string) => `⁦${formatPhone(n).replace(/ /g, "\u00a0").replace(/-/g, "\u2011")}⁩`;

  // The header: the state on screen (the editor's, so the switch moves it), its dot and its line.
  // The account's calls are refused: no agent takes one, whatever its own state; one the customer switched off stays « Désactivé ».
  const own = pillLook(c.state);
  const paused = callsPausedKey !== null && own !== "off";
  const look: PillLook = paused ? "off" : own;
  const success = connectorSuccessSeen({ lastTestOk: c.lastTestOk, lastCallReached: agent.lastCallReached });
  const pulse = look === "online" && success;
  // The way forward is an instruction: only where the page can act on it (write off → the state's word alone).
  // « Attribuez un numéro… » is no way forward when none can be taken: the row says why.
  const noNumberToTake = agent.setupLine === "no_number" && numberChoice?.ok === false && look === "setup_incomplete";
  const line = canWrite && !noNumberToTake && !callsPausedKey ? headLine(look, { setupLine: agent.setupLine, setupIssue: c.setupIssue, lastTestAt: c.lastTestAt, success }) : null;
  const callsKey = callsEmptyKey(look, !!number, numbersOpen, numberChoice?.reason);
  const dot = useRef<HTMLElement>(null);
  useEffect(() => (pulse && dot.current ? dotPulse(window, dot.current) : undefined), [pulse]);
  // « Voix et style » reports its unsaved state and its save(): the ONE bar below saves the agent AND the voice.
  const [voice, setVoiceState] = useState<VoiceSaveHandle | null>(null);
  // The section's LATEST handle: the voice may be edited while the agent's own save runs, and that edit is saved too.
  const latestVoice = useRef<VoiceSaveHandle | null>(null);
  const setVoice = useCallback((v: VoiceSaveHandle | null) => {
    latestVoice.current = v;
    setVoiceState(v);
  }, []);
  const voiceDirty = canWrite && !!voice?.dirty;
  const [pickingAvatar, setPickingAvatar] = useState(false);
  const busy = e.busy || !!voice?.busy;
  // The server refused the address on screen: why, from what was typed.
  const addressReason = allowedPorts && e.draft.url.trim() && e.status?.kind === "refused" && e.status.refused === "unsafe_url" ? refusedAddress(e.draft.url, allowedPorts) : null;
  const ports = allowedPorts ? t("account.wizard.details.ports", { first: String(allowedPorts[0]), second: String(allowedPorts[1] ?? allowedPorts[0]) }) : "";
  const unsaved = e.dirty || voiceDirty;
  const canSave = (e.dirty || (canWrite && !!voice?.canSave)) && !busy;
  // One press, up to two answers: nothing is said until both are in, then one message (a screen reader hears it once).
  // The voice's answer comes back through its report, a render later than its save ends (`awaited`), or each half would
  // be read alone first. Only what the last press sent is answered (barAnswer).
  const [saving, setSaving] = useState(false);
  const [awaited, setAwaited] = useState<Awaited>(null);
  const [press, setPress] = useState<Press>({ agent: true, voice: true });
  const bar = barAnswer({ saving, awaited, press, agent: e.statusAt === "save" ? e.status : null, voice: canWrite ? voice : null });
  const saveAll = async () => {
    if (!canSave || saving) return;
    setSaving(true);
    try {
      await saveBoth();
    } finally {
      setSaving(false);
    }
  };
  const saveBoth = async () => {
    // The agent first (its own PATCH), then the voice (its own PATCH, ifMatch): two resources, one click.
    const settings = e.dirty;
    if (settings) await e.save();
    // Said here too: the visitor may have left the page while it was saving.
    if (settings && !e.get().dirty) forgetUnsaved({ account: accountId, of: agentUnsavedOf(e.get().connector.id) });
    const v = latestVoice.current;
    setPress({ agent: settings, voice: !!v?.canSave });
    if (!v?.canSave) return;
    const answer = await v.save();
    if (answer) setAwaited({ section: v.section, saves: v.saves + 1 });
    if (answer?.kind === "saved") refreshRail(true);
  };
  // « Les annuler »: both halves back to their saved values. The button goes with its line: the keyboard's place moves to
  // the agent's name, at the top (no field: a phone would open its keyboard).
  const title = useRef<HTMLHeadingElement>(null);
  const kept = canWrite && (e.restored || !!voice?.restored);
  const discard = () => {
    e.discard();
    latestVoice.current?.discard?.();
    title.current?.setAttribute("tabindex", "-1");
    title.current?.focus();
  };
  // The success check draws itself once, as it appears (none under reduced motion: DrawnCheck → drawCheck).
  const drawCheck = useRef(true);
  const passed = !!lastTestShown && c.lastTestOk === true;

  // What a button answered, beside THAT button: on a phone the page's end is far below the switch and the secret. The
  // line is always there, empty: a screen reader announces what appears in it. The next press empties it (the store).
  const answer = (at: EditorAction) => {
    if (at === "save" && bar.quiet) return <p className="vx-editor__status" role="status" data-status="" />;
    if (at === "save" && bar.joint) {
      return (
        <p className="vx-editor__status vx-editor__status--error" role="status" data-status="halves">
          {bar.joint.map((part, i) => (
            <Fragment key={i}>
              {i ? " " : null}
              {"half" in part ? t(`account.agent.halves.${part.half}`) : "retry" in part ? t("account.agent.halves.retry") : "voice" in part ? t(part.voice) : addressReason ? t(`account.wizard.details.problem.url.${addressReason}`, { ports }) : t(`account.agent.${statusKey(e.status)}`)}
              {"agent" in part ? <AddressHelp locale={locale} reason={addressReason} /> : null}
              <SignInAgain locale={locale} refused={"agent" in part ? part.agent : "voice" in part && part.signedOut ? "signed_out" : null} />
            </Fragment>
          ))}
        </p>
      );
    }
    const here = e.statusAt === at && (at !== "save" || bar.agent) ? e.status : null;
    const key = statusKey(here);
    return (
      <p className={here?.kind === "refused" ? "vx-editor__status vx-editor__status--error" : "vx-editor__status"} role="status" {...(at === "save" ? { "data-status": key ?? "" } : { "data-answer": at })}>
        {addressReason && here && at === "save" ? t(`account.wizard.details.problem.url.${addressReason}`, { ports }) : key ? t(`account.agent.${key}`) : null}
        <AddressHelp locale={locale} reason={here && at === "save" ? addressReason : null} />
        <SignInAgain locale={locale} refused={here?.kind === "refused" ? here.refused : null} />
      </p>
    );
  };

  const secretRow = () => {
    if (e.revealed)
      return (
        <div ref={secretRef}>
          <SecretField state="revealed" label={t("account.agent.secret")} value={e.revealed} labelHidden />
        </div>
      );
    if (c.secretSet) {
      return canWrite ? (
        <SecretField state="set" label={t("account.agent.secret")} onRegenerate={e.requestSecret} labelHidden />
      ) : (
        <SecretField state="set" label={t("account.agent.secret")} readOnly labelHidden />
      );
    }
    return (
      <div className="vx-editor__line">
        <span className="vx-editor__value">{t("account.agent.noSecret")}</span>
        {canWrite ? (
          <Button variant="secondary" size="sm" onClick={e.requestSecret} waiting={e.busy}>
            {t("account.agent.generate")}
          </Button>
        ) : null}
      </div>
    );
  };

  // The new secret replaces the button that asked for it: the focus goes to its value, before « Copier ».
  const secretRef = useRef<HTMLDivElement>(null);
  const { revealed } = e;
  useEffect(() => {
    if (revealed) secretRef.current?.querySelector("output")?.focus();
  }, [revealed]);

  const testFailed = e.test !== null && typeof e.test === "object" && e.test.kind !== "ok";
  const testLine = () => {
    // The saved address is the demo's, and no other one is being typed: its failure is ours, as in the set-up.
    if (sample && isSampleAgentUrl(e.draft.url) && agentItselfFailed(e.test)) return t("account.wizard.details.problem.url.demo");
    const m = testStateMessage(e.test, locale);
    return m === null ? null : t(m.key, m.values);
  };

  // The DRAFT's picture (a choice shows at once), saved with the page's one save bar.
  const face = <AgentAvatar avatar={e.draft.avatar} name={name} alt={(n) => t("account.agent.avatar.alt", { n })} size="head" />;
  const head = (
    <div className="vx-agent-head" data-ground="accent" data-agent-head="" data-state={look} data-pulse={pulse ? "on" : "off"}>
      <div className="vx-agent-head__id">
        <div className="vx-agent-head__who">
          {/* The picture first: with its words, it is ONE button that opens the picker. */}
          {canWrite ? (
            <button type="button" className="vx-agent-head__face" onClick={() => setPickingAvatar(true)} disabled={busy} data-avatar-open="">
              {face}
              <span data-avatar-label="">{t(e.draft.avatar ? "account.agent.avatar.change" : "account.agent.avatar.choose")}</span>
            </button>
          ) : (
            face
          )}
          <div className="vx-agent-head__whotext">
            <h1 ref={title} className="vx-agent-head__name">{name}</h1>
            <p className="vx-agent-head__status" data-agent-status={look}>
              <i ref={dot} className="vx-agent-head__dot" data-look={look} aria-hidden="true" />
              <span>{paused ? t("account.agents.paused") : t(`kit.pill.${look}`)}</span>
            </p>
          </div>
        </div>
        {/* The save bar is far below: the picture shown here is not saved yet. */}
        {canWrite && e.draft.avatar !== e.base.avatar ? (
          <p className="vx-agent-head__unsaved" role="status" data-avatar-unsaved="">
            {t("account.agent.unsaved")}
          </p>
        ) : null}
        {number ? (
          <p className="vx-agent-head__number" dir="ltr" data-agent-number="">
            {formatPhone(number)}
          </p>
        ) : (
          <p className="vx-agent-head__nonumber">{t("account.agents.noNumber")}</p>
        )}
        {callsPausedKey ? (
          <p className="vx-agent-head__line" data-agent-way="paused">
            {t(callsPausedKey)}{" "}
            <Link className="vx-lnk vx-agent-head__run" href={voxHref(locale, "billing")}>
              {t("account.agents.seePlan")}
            </Link>
          </p>
        ) : line?.kind === "way" ? (
          <p className="vx-agent-head__line" data-agent-way={look}>
            {/* The demo's address and secret are not the customer's to check: its line only sends to the test, and is that link. */}
            {look === "unreachable" && sample
              ? t.rich("account.agent.way.unreachableDemo", {
                  run: (words) => (
                    <a className="vx-lnk vx-agent-head__run" href={`#${AGENT_TEST_ANCHOR}`} data-agent-run-test="">
                      {words}
                    </a>
                  ),
                })
              : t(line.key)}
            {agent.setupLine === "no_number" && numberChoice?.ok ? (
              <>
                {" "}
                <Link className="vx-lnk vx-agent-head__run" href={voxResumeHref(locale, agent.id)}>
                  {t("account.agent.numberChoice.choose")}
                </Link>
              </>
            ) : null}
            {/* VP 14/12: unreachable ends « puis relancez le test. », then the same jump as untested, to the test card. */}
            {look === "unreachable" && !sample ? (
              <>
                {" "}
                <a className="vx-lnk vx-agent-head__run" href={`#${AGENT_TEST_ANCHOR}`} data-agent-run-test="">
                  {t("account.agent.rerunTest")}
                </a>
              </>
            ) : null}
          </p>
        ) : line?.kind === "untested" ? (
          <p className="vx-agent-head__line" data-agent-way="untested">
            {t("account.agent.noTest")}
            {canWrite ? (
              <>
                {" "}
                <a className="vx-lnk vx-agent-head__run" href={`#${AGENT_TEST_ANCHOR}`} data-agent-run-test="">
                  {t("account.agent.runTest")}
                </a>
              </>
            ) : null}
          </p>
        ) : null}
        {/* The live test card is two to three screens down on a phone. After the block's own action, if it has one. Nothing
            is left in the address: pressed again it goes there again, and a save does not pull the page back to it. */}
        {micOn && testCardTitle ? (
          <p className="vx-agent-head__line" data-agent-live-test="">
            <a
              className="vx-lnk vx-agent-head__run"
              href={`#${VOX_LIVE_TEST_ANCHOR}`}
              onClick={(ev) => {
                if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
                if (goToAnchor(document, VOX_LIVE_TEST_ANCHOR)) ev.preventDefault();
              }}
            >
              {testCardTitle}
            </a>
          </p>
        ) : null}
      </div>
    </div>
  );

  const callsLink = (chunks: ReactNode) => <TextLink href={voxHref(locale, "calls")}>{chunks}</TextLink>;
  const callsLabel = t("account.nav.calls");

  return (
    <VoiceSaveReport.Provider value={setVoice}>
      <div className="vx-editor" data-agent-page="" data-write={write ? "on" : "off"}>
        {!write ? (
          <p className="vx-note vx-account__readonly" data-readonly>
            {t("account.agent.readOnly")}
          </p>
        ) : null}
        {canWrite && c.derived ? (
          <p className="vx-note" data-legacy-notice>
            {agent.mainNumber ? t("account.agent.legacy", { number: isolated(agent.mainNumber) }) : t("account.agent.legacyNoNumber")}
          </p>
        ) : null}
        {kept ? <UnsavedKept waiting={busy} onDiscard={discard} /> : null}
        {head}
        <Panel
          title={t("account.agent.settings")}
          actions={
            canWrite ? (
              <Switch
                label={t("account.agent.switch")}
                checked={c.enabled}
                waiting={e.busy}
                onCheckedChange={(v) => void e.setEnabled(v)}
                // « Agent activé » says the on state itself
                stateLabels={{ on: "", off: t("account.agent.switchOff") }}
              />
            ) : undefined
          }
          note={canWrite ? answer("switch") : undefined}
        >
          <PanelRow label={canWrite ? <label htmlFor={`${ids}-name`}>{t("account.agent.name")}</label> : t("account.agent.name")}>
            {canWrite ? (
              <Input
                id={`${ids}-name`}
                value={e.draft.name}
                placeholder={c.derived ? t("account.agents.defaultName") : undefined}
                maxLength={CONNECTOR_NAME_MAX}
                onChange={(ev) => e.setName(ev.target.value)}
                aria-invalid={e.status?.kind === "refused" && e.status.refused === "name" ? true : undefined}
              />
            ) : (
              <span className="vx-editor__value">{name}</span>
            )}
          </PanelRow>
          <PanelRow
            label={<LabelTip label={canWrite ? <label htmlFor={`${ids}-url`}>{t("account.agent.url")}</label> : t("account.agent.url")} tip={tip ? <InfoTip content={tip.address} topic="address" /> : null} />}
          >
            {canWrite ? (
              <>
                <Input
                  id={`${ids}-url`}
                  mono
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  value={e.draft.url}
                  placeholder={t("account.agent.urlPlaceholder")}
                  aria-invalid={e.status?.kind === "refused" && e.status.refused === "unsafe_url" ? true : undefined}
                  onChange={(ev) => e.setUrl(ev.target.value)}
                />
                {offerSample ? (
                  <p className="vx-editor__sample" data-sample-agent-offer>
                    <Button variant="secondary" size="sm" disabled={e.busy} onClick={() => fillSampleAgent(e.setUrl)} data-sample-agent-use>
                      {t("account.agent.sampleAgentUse")}
                    </Button>
                  </p>
                ) : null}
              </>
            ) : savedUrl ? (
              <span className="vx-editor__value vx-editor__url" dir="ltr" data-saved-url>
                {savedUrl}
              </span>
            ) : (
              <span className="vx-editor__value">{t("account.agent.urlKept")}</span>
            )}
            {sample ? (
              // Task C: this agent still points at the sample agent. The action only focuses + selects
              // the field (no auto-clear): the user types their own address and saves as usual.
              <p className="vx-editor__sample" data-sample-agent-marker>
                <span>{t("account.agent.sampleAgent")}</span>
                {canWrite ? (
                  <>
                    {" "}
                    <Button variant="secondary" size="sm" onClick={replaceSampleUrl} data-sample-agent-replace>
                      {t("account.agent.sampleAgentReplace")}
                    </Button>
                  </>
                ) : null}
              </p>
            ) : null}
          </PanelRow>
          <PanelRow
            label={<LabelTip label={t("account.agent.secret")} tip={tip ? <InfoTip content={tip.secret} topic="secret" /> : null} />}
          >
            {secretRow()}
            {canWrite ? answer("secret") : null}
            {secretUnseen ? (
              <p className="vx-editor__sample" data-demo-secret>
                {t("account.agent.demoSecret")}
              </p>
            ) : null}
          </PanelRow>
          <PanelRow
            label={<LabelTip label={canWrite ? <label htmlFor={`${ids}-mode`}>{t("account.agent.role")}</label> : t("account.agent.role")} tip={tip ? <InfoTip content={tip.role} topic="role" /> : null} />}
          >
            {canWrite ? (
              <Select
                id={`${ids}-mode`}
                value={e.draft.mode}
                onChange={(ev) => e.setMode(ev.target.value as ConnectorMode)}
                options={MODES.map((m) => ({ value: m, label: t(`roleOption.${m}`) }))}
              />
            ) : (
              <span className="vx-editor__value">{t(`roles.${c.mode}`)}</span>
            )}
          </PanelRow>
          <PanelRow label={t("account.agent.number")} hint={agent.number ? t("account.agent.numberNote") : undefined}>
            {agent.number ? (
              <NumberCopy e164={agent.number} big />
            ) : agent.numberLine === "main" ? (
              <span className="vx-editor__value">
                {agent.mainNumber ? <NumberCopy e164={agent.mainNumber} /> : null}
                {t("account.agent.mainNumber")}
              </span>
            ) : (
              (numberChoice?.row ?? <span className="vx-editor__value">{t("account.agents.noNumber")}</span>)
            )}
          </PanelRow>
          {voices.length ? (
            <PanelRow label={<span id={`${ids}-voice-label`}>{t("account.agent.voice")}</span>}>
              {outside ? (
                <div className="vx-editor__line" data-voice-outside-row>
                  <p className="vx-editor__value" data-voice-outside>
                    {voxVoiceCurrent(t, outside)}
                  </p>
                  {/* Only that voice's own sample on the call engine; otherwise nothing. */}
                  <ListenButton voice={outside} />
                </div>
              ) : null}
              {canWrite ? (
                <VoicePicker
                  idPrefix={ids}
                  choice={voiceChoice!}
                  value={e.draft.voiceId}
                  onChange={e.setVoice}
                  disabled={e.busy}
                  labelledBy={`${ids}-voice-label`}
                />
              ) : (
                <span className="vx-editor__value" data-voice-current>
                  {(() => {
                    const v = voices.find((o) => o.slug === currentVoice);
                    return v ? voxVoiceLabel(t, v) : outside ? null : t("account.agent.voiceAccount");
                  })()}
                </span>
              )}
            </PanelRow>
          ) : null}
          {engineInVoiceStyle ? null : (
            <PanelRow label={t("settings.engine")} hint={t("account.agent.engineNote")}>
              <span className="vx-editor__value" data-account-fact="engine">
                {t("settings.engineValue")}
              </span>
            </PanelRow>
          )}
        </Panel>

        {/* The role select's draft: « Voix et style » follows it live (lend-voice hides the voice controls). */}
        <VoiceAnswerAtBar.Provider value={!bar.voiceSpeaks}>
          <VoiceAgentRole.Provider value={e.draft.mode}>{voiceStyle ?? null}</VoiceAgentRole.Provider>
        </VoiceAnswerAtBar.Provider>

        {/* The ONE save bar (VP 16/12): the agent's settings AND « Voix et style ». */}
        {canWrite ? (
          <div className="vx-editor__actions" data-save-bar="">
            {/* aria-disabled, not disabled: a disabled button drops the keyboard's focus while it saves. */}
            <Button onClick={() => void saveAll()} aria-disabled={!canSave || undefined} data-save-all="">
              {busy ? t("account.agent.saving") : t("account.agent.save")}
            </Button>
            {unsaved && !busy ? (
              <span className="vx-note" data-unsaved>
                {t("account.agent.unsaved")}
              </span>
            ) : null}
          </div>
        ) : null}
        {answer("save")}

        {/* The last test: « Dernier test réussi » only with a stored pass (its check draws itself once). */}
        <Card title={t("account.agent.lastTest")} className="vx-agent-test" id={AGENT_TEST_ANCHOR} data-agent-test="">
          <div className="vx-editor__line">
            <p className="vx-editor__value vx-agent-test__line" data-last-test={lastTestShown && c.lastTestOk !== null ? (c.lastTestOk ? "ok" : "failed") : "none"}>
              {passed ? <DrawnCheck key={lastTestShown} armed={drawCheck} /> : null}
              {lastTestShown && c.lastTestOk !== null
                ? t(c.lastTestOk ? "account.agent.lastTestOk" : "account.agent.lastTestFailed", { when: lastTestShown })
                : t("account.agent.noTest")}
            </p>
            {canWrite ? (
              <Button variant="secondary" size="sm" onClick={() => void e.runTest(locale)} waiting={e.test === "running"}>
                {t("account.agent.test")}
              </Button>
            ) : null}
          </div>
          {/* Same tone as the wizard (#526 captures): a failed test reads in the error colour. */}
          <p className={testFailed ? "vx-editor__status vx-editor__status--error" : "vx-editor__status"} role="status" data-test-failed={testFailed ? "true" : "false"} data-test={e.test === null ? "" : typeof e.test === "string" ? e.test : e.test.kind}>
            {testLine()}
            <TestExchange test={e.test} demo={sample} />
            <SignInAgain locale={locale} refused={e.test !== null && typeof e.test === "object" && e.test.kind === "refused" ? e.test.refused : null} />
          </p>
        </Card>

        {docLinks.length ? (
          <Card title={t("account.nav.docs")} className="vx-agent-docs" data-agent-docs="">
            <ul className="vx-agent-docs__list">
              {docLinks.map((d) => (
                <li key={d.href}>
                  <TextLink href={d.href}>{d.text}</TextLink>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        {/* The calls: the last call's date, or the empty state (where a call will show: « Appels »). */}
        <Card title={callsLabel} className="vx-agent-calls" data-agent-calls={lastCallText ? "some" : "none"}>
          {lastCallText ? (
            <>
              <p className="vx-editor__value">{t("account.agents.lastCall", { when: lastCallText })}</p>
              <p className="vx-note">{t.rich("account.agent.callsEmpty.seen", { callsLabel, calls: callsLink })}</p>
            </>
          ) : (
            <>
              <p className="vx-editor__value vx-agent-calls__title">{t("account.agents.noCall")}</p>
              {/* Calls refused: no « Composez le numéro », no « Prenez un numéro ». */}
              {callsPausedKey ? null : (
                <p className="vx-note" data-calls-empty={callsKey.split(".").pop()}>
                  {t.rich(callsKey, { callsLabel, calls: callsLink })}
                </p>
              )}
              {!callsPausedKey && !number && micOn && testCardTitle ? <p className="vx-note" data-calls-mic="">{t("account.voiceStyle.mic.callsEmpty", { card: testCardTitle })}</p> : null}
            </>
          )}
        </Card>

        {/* Deleting sits apart, at the bottom, as a red text action (VP, V5 review); it opens the same Dialog. */}
        {canWrite && agent.deletable ? (
          <div className="vx-editor__danger">
            <button type="button" className="vx-acct-textaction vx-acct-textaction--danger" onClick={() => !e.busy && e.askDelete()} aria-disabled={e.busy || undefined} data-delete>
              {t("account.agent.delete")}
            </button>
            {answer("delete")}
          </div>
        ) : !agent.derived && !agent.deletable ? (
          // The server's one rule (lib/connectors/deletable.ts): the oldest agent stays while the product is active. Said, not
          // left as a missing button; switching it off is offered only where the switch is there and still on.
          <div className="vx-editor__danger">
            <p className="vx-note" data-first-kept="">
              {t("account.agent.firstKept")}
              {canWrite && c.enabled ? ` ${t("account.agent.firstKeptOff")}` : null}
            </p>
          </div>
        ) : null}

        {canWrite ? (
          <>
            <AvatarPicker open={pickingAvatar} name={name} value={e.draft.avatar} onChoose={e.setAvatar} onClose={() => setPickingAvatar(false)} />
            <LeaveGuard active={unsaved || busy} onLeave={forgetTyped} />
            <Dialog
              open={e.confirmingRegenerate}
              onClose={e.cancelRegenerate}
              title={t("account.agent.regenerateTitle")}
              actions={
                <>
                  <Button variant="secondary" onClick={e.cancelRegenerate} autoFocus>
                    {t("account.agent.cancel")}
                  </Button>
                  <Button onClick={() => void e.confirmRegenerate()} data-regenerate-confirm>
                    {t("account.agent.regenerateConfirm")}
                  </Button>
                </>
              }
            >
              <p data-regenerate-warning>{t("account.agent.regenerateBody")}</p>
            </Dialog>
            {agent.deletable ? (
              <Dialog
                open={e.confirmingDelete}
                onClose={e.cancelDelete}
                title={t("account.agent.deleteTitle", { name })}
                actions={
                  <>
                    <Button variant="secondary" onClick={e.cancelDelete} autoFocus>
                      {t("account.agent.cancel")}
                    </Button>
                    {/* Destructive and unrecoverable: the red variant; Annuler keeps the default focus. */}
                    <Button variant="danger" onClick={() => void e.confirmDelete()} data-delete-confirm>
                      {t("account.agent.deleteConfirm")}
                    </Button>
                  </>
                }
              >
                {number ? (
                  <p data-delete-number={deleteNumberLine(voxDeleteNumberKept(agent))}>{t(`account.agent.${deleteNumberLine(voxDeleteNumberKept(agent))}`, { number: isolated(number) })}{trialNumber && !voxDeleteNumberKept(agent) ? ` ${t("account.agent.releasedTrial")}` : ""}</p>
                ) : null}
              </Dialog>
            ) : null}
          </>
        ) : null}
      </div>
    </VoiceSaveReport.Provider>
  );
}
