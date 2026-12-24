// ADMIN-ONLY « Agent de démo » (Jonathan 23/12): ONE text, a try beside it, « Publier », « Revenir à la version
// précédente ». The rules and the requests, no React (./DemoAgentForm.tsx draws them). The server's exchange
// (/api/admin/demo-agent, agreed with the back end 23/12):
//   GET            → DemoAgentRead
//   PUT  draft     { text, rev } → { savedAt, rev }        409 draft_changed
//   POST ask       { question, text } → { answer, known }  (the text on screen, never an older save)
//   POST prepare   { rev } → { preparedId, summary }       409 draft_changed; not_enough + missing
//   POST publish   { preparedId } → { published }          409 draft_changed / prepare_expired: exactly what was shown
//   POST back      { rev } → { published }                 409 draft_changed; the text comes back too;
//                                                          published null = the demo of origin is online again
//                  publish and back: 409 publish_closed while GET says publishOpen: false
//   POST original  → { published: null }                    the demo of origin online again; the draft is not touched
// The typed text is never lost: a refused save keeps it on screen and says so; closing the section puts it in the
// drawer until the next opening; nothing can be typed while the text on screen is about to be replaced.
// What the site shows is never guessed: after publish / back / original the state is read again before anything is said.

import type { DemoAdminState, DemoPresetLanguage, DemoSummary } from "@/lib/demo-agent/contract";

export const DEMO_AGENT_API = "/api/admin/demo-agent";
export const SAVE_AFTER_MS = 1000;

export type Language = DemoPresetLanguage;
export type Exchange = DemoSummary["questions"][Language][number];
export type { DemoSummary };
/** The server's own shape. answerMsMax: a call waits no longer than this for an answer; absent until the server is read. */
export type DemoAgentRead = Omit<DemoAdminState, "limits"> & { limits: Omit<DemoAdminState["limits"], "answerMsMax"> & { answerMsMax?: number } };

/** A refusal: the server's code, or ours ("network"; "failed" = an answer we don't know). */
export type Refusal = { code: string; missing: string[] };
export type TryState = { state: "idle" } | { state: "asking" } | { state: "answered"; answer: string; known: boolean; tooSlow: boolean } | { state: "refused"; refusal: Refusal };

export type DemoAgentState = {
  phase: "loading" | "ready" | "failed";
  text: string;
  /** "conflict": another tab saved in between; the typed text stays, nothing is saved until the person chooses. */
  save: "saved" | "waiting" | "saving" | "refused" | "conflict";
  savedAt: string | null;
  saveRefusal: Refusal | null;
  published: { at: string } | null;
  /** An action got no clear answer and the state couldn't be read again: nothing is claimed about the site until a reload. */
  siteUnknown: boolean;
  /** The server lets an admin publish (its own word, at each read; not said = no). */
  publishOpen: boolean;
  previous: DemoAgentRead["previous"];
  /** The text on screen differs from what the site shows. */
  changed: boolean;
  limits: DemoAgentRead["limits"];
  spend: DemoAgentRead["spend"] | null;
  question: string;
  tried: TryState;
  /** What runs: one action at a time (the save apart). */
  busy: null | "prepare" | "publish" | "back" | "original" | "other";
  confirm: null | { kind: "publish"; preparedId: string; summary: DemoSummary } | { kind: "back"; at: string; summary: DemoSummary; loses: boolean } | { kind: "original" } | { kind: "other" };
  refusal: Refusal | null;
  done: null | "published" | "back" | "original";
};

/** What was typed and not saved when the section closed, and the save still running then. One per page (a test makes its own). */
export type Drawer = { kept: null | { text: string; rev: number }; leaving: Promise<unknown> };
export const newDrawer = (): Drawer => ({ kept: null, leaving: Promise.resolve() });
export const demoAgentDrawer = newDrawer();
/** Closing the tab with a text still in the drawer (the section closed): the browser asks first. */
export const warnIfKept = (e: { preventDefault(): void }, drawer: Drawer = demoAgentDrawer) => {
  if (drawer.kept) e.preventDefault();
};
if (typeof window !== "undefined") window.addEventListener("beforeunload", (e) => warnIfKept(e));

type Reply<T> = { ok: true; data: T } | { ok: false; refusal: Refusal };

/** On a call, an answer this slow is not waited for. Either figure missing → nothing is said. */
export const tooSlow = (ms: number | undefined, max: number | undefined): boolean => typeof ms === "number" && typeof max === "number" && ms >= max;

export function createDemoAgent(input: { drawer?: Drawer; fetchImpl: typeof fetch; setTimer?: (f: () => void, ms: number) => unknown; clearTimer?: (t: unknown) => void }) {
  const setTimer = input.setTimer ?? ((f, ms) => setTimeout(f, ms));
  const clearTimer = input.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const drawer = input.drawer ?? demoAgentDrawer;
  let state: DemoAgentState = {
    phase: "loading",
    text: "",
    save: "saved",
    savedAt: null,
    saveRefusal: null,
    published: null,
    siteUnknown: false,
    publishOpen: false,
    previous: null,
    changed: false,
    limits: { textMax: 20000, questionMax: 300 },
    spend: null,
    question: "",
    tried: { state: "idle" },
    busy: null,
    confirm: null,
    refusal: null,
    done: null,
  };
  let rev: number = 0;
  /** The text the server holds, and the text the site shows (null = not known: it differs). */
  let stored = "";
  let live: string | null = null;
  /** The previous version's text, when this page saw it online (null = not known). */
  let prior: string | null = null;
  let timer: unknown = null;
  let saving: Promise<boolean> | null = null;
  let asked = 0;

  /** Blanks around the text don't count: the server drops them. */
  const differs = (text: string) => live === null || text.trim() !== live.trim();

  const listeners = new Set<() => void>();
  const set = (patch: Partial<DemoAgentState>) => {
    // Another text, whoever changes it: the answer on screen, or on its way, was about the older one.
    if (patch.text !== undefined && patch.text !== state.text) {
      asked++;
      patch = { ...patch, tried: { state: "idle" } };
    }
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };

  async function send<T>(method: string, path: string, body?: unknown): Promise<Reply<T>> {
    let res: Response;
    try {
      res = await input.fetchImpl(`${DEMO_AGENT_API}${path}`, {
        method,
        cache: "no-store",
        ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      });
    } catch {
      return { ok: false, refusal: { code: "network", missing: [] } };
    }
    const data = (await res.json().catch(() => null)) as (T & { error?: unknown; missing?: unknown }) | null;
    if (res.ok && data) return { ok: true, data };
    const missing = Array.isArray(data?.missing) ? data.missing.filter((m): m is string => typeof m === "string") : [];
    return { ok: false, refusal: { code: typeof data?.error === "string" ? data.error : "failed", missing } };
  }

  const stopTimer = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };

  const saveSoon = () => {
    stopTimer();
    timer = setTimer(() => void save(), SAVE_AFTER_MS);
  };

  const take = (r: DemoAgentRead, keepText: boolean) => {
    rev = r.draft.rev;
    stored = r.draft.text;
    live = r.changed ? null : r.draft.text;
    const text = keepText ? state.text : r.draft.text;
    set({
      phase: "ready",
      text,
      save: "saved",
      savedAt: r.draft.savedAt,
      saveRefusal: null,
      published: r.published,
      siteUnknown: false,
      publishOpen: r.publishOpen === true,
      previous: r.previous,
      changed: differs(text),
      limits: r.limits,
      spend: r.spend ?? null,
    });
  };

  async function load(keepText = false): Promise<boolean> {
    const opening = state.phase !== "ready";
    if (opening) await drawer.leaving;
    const r = await send<DemoAgentRead>("GET", "");
    if (!r.ok) {
      if (opening) set({ phase: "failed" });
      else set({ refusal: r.refusal });
      return false;
    }
    take(r.data, keepText);
    if (state.refusal?.code === "site_unknown") set({ refusal: null });
    const kept = opening ? drawer.kept : null;
    if (opening) drawer.kept = null;
    // What was typed before the section closed: back on screen; saved, unless the server's text changed meanwhile.
    if (kept && kept.text !== stored) {
      const same = kept.rev === rev;
      set({ text: kept.text, changed: differs(kept.text), save: same ? "waiting" : "conflict" });
      if (same) saveSoon();
    }
    return true;
  }

  /**
   * The end of publish / back / original. The state is read again BEFORE the page is free: what is typed
   * meanwhile would be erased, and an answer lost on the way says nothing about what the server did.
   */
  async function settle(kind: "publish" | "back" | "original", r: Reply<{ published: { at: string } | null }>) {
    const unclear = !r.ok && (r.refusal.code === "network" || r.refusal.code === "failed");
    if (!r.ok && !unclear) return refuse(r.refusal);
    const free = { busy: null, confirm: null } as const;
    const done = kind === "publish" ? "published" : kind;
    const [shown, sent, before] = [live, stored, state.published?.at];
    const read = await send<DemoAgentRead>("GET", "");
    if (r.ok) {
      prior = shown;
      if (read.ok) take(read.data, kind === "original");
      else {
        // Done, and that is all we know: the earlier version is no longer offered.
        live = kind === "publish" ? state.text : null;
        set({ published: r.data.published, previous: null, changed: differs(state.text) });
      }
      return set({ ...free, done, refusal: null });
    }
    if (!read.ok) return set({ ...free, siteUnknown: true, refusal: { code: "site_unknown", missing: [] } });
    const now = read.data;
    const moved = now.published?.at !== before;
    const went = kind === "original" ? now.published === null : moved && !now.changed && (kind === "back" || now.draft.text.trim() === sent.trim());
    if (went) prior = shown;
    take(now, true);
    // The text on screen stays. The server's own draft is only replaced when nothing is lost: it is ours, or the site shows it.
    if (state.text.trim() !== now.draft.text.trim()) {
      const ours = now.draft.text === sent || !now.changed;
      set({ save: ours ? "waiting" : "conflict" });
      if (ours) saveSoon();
    }
    set({ ...free, ...(went ? { done, refusal: null } : { refusal: r.refusal }) });
  }

  /** Writes what is on screen, once at a time, until the server holds it. true = it does. */
  async function save(): Promise<boolean> {
    stopTimer();
    if (state.phase !== "ready" || state.save === "conflict") return false;
    if (saving) {
      await saving;
      return save();
    }
    if (state.text === stored) {
      if (state.save !== "saved") set({ save: "saved", saveRefusal: null });
      return true;
    }
    const text = state.text;
    set({ save: "saving", saveRefusal: null });
    saving = (async () => {
      const r = await send<{ savedAt: string; rev: number }>("PUT", "/draft", { text, rev });
      if (!r.ok) {
        set(r.refusal.code === "draft_changed" ? { save: "conflict" } : { save: "refused", saveRefusal: r.refusal });
        return false;
      }
      rev = r.data.rev;
      stored = text;
      set({ save: state.text === text ? "saved" : "waiting", savedAt: r.data.savedAt });
      return true;
    })();
    const ok = await saving;
    saving = null;
    return ok && state.text !== stored ? save() : ok;
  }

  /** After a refusal of publish / back: a draft changed elsewhere is a conflict, publishing closed is the page's own line, anything else is said. */
  const refuse = (refusal: Refusal) =>
    set({ busy: null, confirm: null, ...(refusal.code === "draft_changed" ? { save: "conflict" as const } : refusal.code === "publish_closed" ? { publishOpen: false } : { refusal }) });

  return {
    get: () => state,
    subscribe(l: () => void) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    load: () => load(),
    save,
    setText(text: string) {
      if (state.phase !== "ready" || state.busy) return;
      set({ text, changed: differs(text), done: null, refusal: null, ...(state.save === "conflict" ? {} : { save: "waiting" as const }) });
      if (state.save === "conflict") stopTimer();
      else saveSoon();
    },
    setQuestion: (question: string) => set({ question }),
    /** One question, one answer, from the text on screen. An older answer never replaces a newer one. */
    async ask() {
      const question = state.question.trim();
      if (state.phase !== "ready" || !question || state.tried.state === "asking") return;
      const mine = ++asked;
      set({ tried: { state: "asking" } });
      const r = await send<{ answer: string; known: boolean; ms?: number }>("POST", "/ask", { question, text: state.text });
      if (mine !== asked) return;
      set({ tried: r.ok ? { state: "answered", answer: r.data.answer, known: r.data.known, tooSlow: tooSlow(r.data.ms, state.limits.answerMsMax) } : { state: "refused", refusal: r.refusal } });
    },
    /** « Publier »: the text saved, then read by Tamara; the confirmation shows what she understood. Nothing is online yet. */
    async prepare() {
      if (state.phase !== "ready" || state.busy || state.siteUnknown || !state.publishOpen || state.save === "conflict") return;
      set({ busy: "prepare", refusal: null, done: null });
      if (!(await save())) return set({ busy: null });
      const r = await send<{ preparedId: string; summary: DemoSummary }>("POST", "/prepare", { rev });
      if (!r.ok) return refuse(r.refusal);
      set({ busy: null, confirm: { kind: "publish", ...r.data } });
    },
    async publish() {
      if (state.busy || state.confirm?.kind !== "publish") return;
      set({ busy: "publish" });
      const r = await send<{ published: { at: string } }>("POST", "/publish", { preparedId: state.confirm.preparedId });
      await settle("publish", r);
    },
    askBack() {
      // To the demo of origin, the way is askOriginal: it keeps the text.
      if (state.phase !== "ready" || state.busy || state.siteUnknown || !state.publishOpen || !state.previous || "original" in state.previous || state.save === "conflict") return;
      set({ confirm: { kind: "back", ...state.previous, loses: state.changed && state.text.trim() !== prior?.trim() }, refusal: null, done: null });
    },
    async back() {
      if (state.busy || state.confirm?.kind !== "back") return;
      set({ busy: "back" });
      if (!(await save())) return set({ busy: null, confirm: null });
      const r = await send<{ published: { at: string } | null }>("POST", "/back", { rev });
      await settle("back", r);
    },
    askOriginal() {
      if (state.phase !== "ready" || state.busy || state.siteUnknown || !state.published || state.save === "conflict") return;
      set({ confirm: { kind: "original" }, refusal: null, done: null });
    },
    /** The demo of origin online again. The text on screen stays, saved, one click from being published again. */
    async original() {
      if (state.busy || state.confirm?.kind !== "original") return;
      set({ busy: "original" });
      if (!(await save())) return set({ busy: null, confirm: null });
      const r = await send<{ published: null }>("POST", "/original", {});
      await settle("original", r);
    },
    closeConfirm() {
      if (!state.busy) set({ confirm: null });
    },
    /** The conflict's two ways out: my text over the other one, or the other one instead of mine. */
    async keepMine() {
      if (state.save !== "conflict") return;
      if (await load(true)) await save();
    },
    /** The other text erases what is typed here: asked once more first. */
    askOther() {
      if (state.save === "conflict") set({ confirm: { kind: "other" } });
    },
    async takeOther() {
      if (state.busy || state.save !== "conflict" || state.confirm?.kind !== "other") return;
      set({ busy: "other" });
      await load();
      set({ busy: null, confirm: null });
    },
    /** The screen closes: what is typed is saved now; what can't be saved waits in the drawer for the next opening. */
    leave(): Promise<unknown> {
      if (state.phase !== "ready" || (state.save === "saved" && state.text === stored)) return Promise.resolve();
      const mine = { text: state.text, rev };
      drawer.kept = mine;
      drawer.leaving = save().then((ok) => {
        if (drawer.kept === mine) drawer.kept = ok ? null : { text: state.text, rev };
      });
      return drawer.leaving;
    },
  };
}
