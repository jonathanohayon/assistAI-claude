"use client";

// Headless state for the "Votre agent IA" editor (ClientAgentBrick): every
// state, effect and request of the brick, minus the markup, so another site
// can draw its own editor over the same rules and the same requests.
//
//   useClientAgentEditor  the brick: load (GET /api/dashboard/tools), the
//                         draft and its dirty state, the leave-page guard,
//                         save (PUT /api/dashboard/tools, the brick's own
//                         body, tools-ui.ts clientAgentSaveRequest), a
//                         refused save in kinds, the server's generatedSecret
//                         once (memory only), onSaved / initialGenerated.
//   useClientAgentSettings the row's settings: address, mode, the signing
//                         secret (generate / regenerate after a confirm /
//                         remove / undo, the one-time box), the connection
//                         test (POST /api/dashboard/tools/client-agent/test).
//
// ?asUserId on every request in the admin tenant view. Preview (`sample`):
// no request at all. No markup, no copy: the caller turns kinds and keys
// into words. A secret is kept in React state only (never storage, never
// the URL, never logged).

import { useEffect, useState } from "react";

import { fillSampleAgent, isSampleAgentUrl, VOX_SAMPLE_AGENT_LIVE } from "@/components/vox/sample-agent";

import {
  clientAgentRowVisible,
  clientAgentSaveRefusal,
  clientAgentSaveRequest,
  clientAgentSavedAnswer,
  clientAgentTestBody,
  clientAgentTestNeedsSave,
  clientAgentTestWords,
  generateClientAgentSecret,
  secretState,
  type ClientAgentRefusal,
  type ScreenTools as Tools,
  type SecretState,
  type TestWords,
  type ToolsResponse,
} from "@/components/bricks/tools/tools-ui";
import type { ClientAgentMode } from "@/lib/tools/contract";

export interface ClientAgentSample {
  /** A GET /api/dashboard/tools answer (lib/preview-samples.ts). */
  served: ToolsResponse;
  /** The test line to show, as if a test had run. */
  test: TestWords;
}

export type UseClientAgentEditorInput = {
  /** Admin tenant view: every request carries ?asUserId. */
  asUserId?: string | null;
  /** Preview: the sample answer and test, and no request at all. */
  sample?: ClientAgentSample;
  /** Called after a successful save (the connectors list re-reads its page). */
  onSaved?: () => void;
  /**
   * A secret the server generated in ANOTHER save's answer (the connectors
   * card's switch), shown once in the editor's own box. Memory only.
   */
  initialGenerated?: string | null;
};

/** Why the last save failed, as a key ("saveError": the generic words). */
export type ClientAgentEditorError = "saveError";

export type UseClientAgentEditor = {
  preview: boolean;
  /** The server's last answer (never with generatedSecret); null while loading. */
  served: ToolsResponse | null;
  /** The draft on screen; null while loading. */
  tools: Tools | null;
  /** What the server has (the save sends only the difference); null while loading. */
  base: Tools | null;
  /** The server said it: the editor shows only when true. */
  visible: boolean;
  refused: ClientAgentRefusal | null;
  saving: boolean;
  error: ClientAgentEditorError | null;
  /** When the last save succeeded (the caller formats the time). */
  savedAt: Date | null;
  dirty: boolean;
  /** The server-generated secret for the one-time box. Memory only. */
  generated: string | null;
  /** The draft changed (marks it dirty, clears the error). */
  change: (next: Tools) => void;
  save: () => Promise<void>;
  /** The one-time box is done with the server's secret. */
  clearGenerated: () => void;
};

export function useClientAgentEditor({ asUserId = null, sample, onSaved, initialGenerated = null }: UseClientAgentEditorInput): UseClientAgentEditor {
  const preview = sample !== undefined;
  const [served, setServed] = useState<ToolsResponse | null>(sample?.served ?? null);
  const [tools, setTools] = useState<Tools | null>(sample?.served.tools ?? null);
  const [base, setBase] = useState<Tools | null>(sample?.served.tools ?? null);
  const [refused, setRefused] = useState<ClientAgentRefusal | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ClientAgentEditorError | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [dirty, setDirty] = useState(false);
  // The server-generated secret, from one save's answer: memory only, shown once.
  const [generated, setGenerated] = useState<string | null>(initialGenerated);

  // Load: the same GET the configuration page made. Never in a preview.
  useEffect(() => {
    if (preview) return;
    const ctrl = new AbortController();
    const qs = asUserId ? `?asUserId=${encodeURIComponent(asUserId)}` : "";
    fetch(`/api/dashboard/tools${qs}`, { signal: ctrl.signal, cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<ToolsResponse>) : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        setServed(d);
        setTools(d.tools);
        setBase(d.tools);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [asUserId, preview]);

  // Unsaved settings are lost on a reload or a full navigation: ask first.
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

  // Same gate as the row had: only where the server says so.
  const visible = served !== null && clientAgentRowVisible("inbound", served);

  const change = (next: Tools) => {
    setTools(next);
    setDirty(true);
    setError(null);
  };

  const save = async () => {
    if (preview || saving) return;
    // Not loaded yet: nothing to save (the brick draws no save button then).
    if (!base || !tools) return;
    const req = clientAgentSaveRequest(base, tools, asUserId);
    setRefused(null);
    setError(null);
    if (!req) {
      setDirty(false);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(req.url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: req.body });
      const data = (await res.json().catch(() => null)) as ToolsResponse | null;
      if (!res.ok || !data?.tools) {
        // Our words next to the row; the unsaved values (a generated secret included) stay on screen.
        setRefused(clientAgentSaveRefusal(res.status, data));
        setError("saveError");
        return;
      }
      // `served` never keeps generatedSecret; an answer without one changes nothing.
      const answer = clientAgentSavedAnswer(data);
      if (answer.generated) setGenerated(answer.generated);
      setServed(answer.served);
      setTools(data.tools);
      setBase(data.tools);
      setDirty(false);
      onSaved?.();
      setSavedAt(new Date());
    } catch {
      setError("saveError");
    } finally {
      setSaving(false);
    }
  };

  return {
    preview,
    served,
    tools,
    base,
    visible,
    refused,
    saving,
    error,
    savedAt,
    dirty,
    generated,
    change,
    save,
    clearGenerated: () => setGenerated(null),
  };
}

export type UseClientAgentSettingsInput = {
  tools: Tools;
  /** The address the server has (to know when a test can't be meaningful yet). */
  storedUrl: string;
  onChange: (next: Tools) => void;
  asUserId?: string | null;
  /** Preview: the sample result shown in place of a test (never run). */
  sampleTest?: TestWords;
  /** The secret the server generated in the last save's answer (memory only). */
  generated: string | null;
  onGeneratedDone?: () => void;
  /** The sample agent is live (VOX_SAMPLE_AGENT_LIVE; tests pass false). */
  sampleAgent?: boolean;
};

/**
 * What the address field says about the sample agent: "offer" (empty field,
 * the sample is live: the one-tap « Utiliser » row), "note" (the field HOLDS
 * the sample, typed or tapped: this is a try-out agent, the live calls would
 * ask it), or nothing. Never a prefill: the field stays the tenant's.
 */
export type SampleAgentHint = "offer" | "note" | null;
export function sampleAgentHint(url: string, live: boolean): SampleAgentHint {
  const u = url.trim();
  if (isSampleAgentUrl(u)) return "note";
  if (u === "" && live) return "offer";
  return null;
}

export type UseClientAgentSettings = {
  /** The draft's clientAgent settings. */
  ca: Tools["clientAgent"];
  /** "set" / "unset" / "new" / "removing" (the value never comes back from the server). */
  secret: SecretState;
  /** The secret the one-time box shows (null: no box). */
  shown: string | null;
  /** The regenerate confirmation is open. */
  confirming: boolean;
  /** The one-time box's value was copied. */
  copied: boolean;
  /** The connection test: running, its words, or nothing yet. */
  test: TestWords | "running" | null;
  /** Changed address + kept secret: the test would run unsigned, save first. */
  testBlocked: boolean;
  /** The sample agent's row or note under the address field (sampleAgentHint). */
  sampleHint: SampleAgentHint;
  /** The STORED address is the sample's: the saved row's « Agent d'exemple » marker. */
  savedIsSample: boolean;
  /** « Utiliser »: the sample's address into the draft, through setUrl. Never saves. */
  fillSample: () => void;
  setUrl: (url: string) => void;
  setMode: (mode: ClientAgentMode) => void;
  /** "Générer" (no secret) or "Régénérer" (asks to confirm first). */
  requestSecret: () => void;
  /** The confirmation's "yes", and "Générer": a new secret in the draft and the box. */
  generate: () => void;
  cancelRegenerate: () => void;
  /** Marks the stored secret for removal (sent on save). */
  removeSecret: () => void;
  /** Back to the stored secret: no `secret` key at all (the save omits it). */
  keepStoredSecret: () => void;
  /** Before the save: drop the new secret and close the box. */
  undoNew: () => void;
  copy: () => void;
  /** "C'est copié": closes the box. */
  copiedDone: () => void;
  runTest: () => Promise<void>;
};

export function useClientAgentSettings({
  tools,
  storedUrl,
  onChange,
  asUserId,
  sampleTest,
  generated,
  onGeneratedDone,
  sampleAgent = VOX_SAMPLE_AGENT_LIVE,
}: UseClientAgentSettingsInput): UseClientAgentSettings {
  const ca = tools.clientAgent;
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState(false);
  // The new secret stays on screen until the user says it's copied (or leaves
  // the page) — NOT tied to the save: a box that vanished after a partly
  // failed save, before it was copied, would force a regenerate.
  const [revealed, setRevealed] = useState<string | null>(null);
  const testBlocked = clientAgentTestNeedsSave(tools, storedUrl);
  // What the box shows: the secret generated here, else the one the server
  // generated on the last save, else a new one in the draft.
  const shown = revealed ?? generated ?? (typeof ca.secret === "string" ? ca.secret : null);
  const [test, setTest] = useState<TestWords | "running" | null>(sampleTest ?? null);
  const secret = secretState(tools);

  const set = (patch: Partial<Tools["clientAgent"]>) => onChange({ ...tools, clientAgent: { ...ca, ...patch } });
  // Back to what the server has: no `secret` key at all (the save omits it).
  const keepStoredSecret = () => {
    const { secret: _drop, ...rest } = ca;
    void _drop;
    onChange({ ...tools, clientAgent: rest });
  };
  const generate = () => {
    setConfirming(false);
    setCopied(false);
    const s = generateClientAgentSecret();
    onGeneratedDone?.();
    setRevealed(s);
    set({ secret: s });
  };

  const runTest = async () => {
    // A preview never pings an address.
    if (sampleTest) return;
    const body = clientAgentTestBody(tools);
    // Nothing to test: say so without spending one of the account's tests.
    if (!body.url) return setTest({ key: "no_agent_url" });
    setTest("running");
    const qs = asUserId ? `?asUserId=${encodeURIComponent(asUserId)}` : "";
    try {
      const res = await fetch(`/api/dashboard/tools/client-agent/test${qs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      setTest(clientAgentTestWords(res.status, await res.json().catch(() => null)));
    } catch {
      setTest({ key: "generic" });
    }
  };

  const setUrl = (url: string) => {
    setTest(null);
    set({ url });
  };

  return {
    ca,
    secret,
    shown,
    confirming,
    copied,
    test,
    testBlocked,
    sampleHint: sampleAgentHint(ca.url, sampleAgent),
    savedIsSample: isSampleAgentUrl(storedUrl),
    fillSample: () => fillSampleAgent(setUrl),
    setUrl,
    setMode: (mode) => set({ mode }),
    // Regenerating breaks the secret the customer's agent uses: ask first.
    requestSecret: () => (secret === "set" ? setConfirming(true) : generate()),
    generate,
    cancelRegenerate: () => setConfirming(false),
    removeSecret: () => set({ secret: null }),
    keepStoredSecret,
    undoNew: () => {
      setRevealed(null);
      keepStoredSecret();
    },
    copy: () => {
      if (shown === null) return;
      navigator.clipboard?.writeText(shown).then(
        () => setCopied(true),
        () => {},
      );
    },
    copiedDone: () => {
      setRevealed(null);
      onGeneratedDone?.();
    },
    runTest,
  };
}
