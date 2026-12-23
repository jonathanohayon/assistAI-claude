// ADMIN-ONLY « Agent de démo » (app/admin/demo-agent): the store against a fake server that keeps the agreed
// exchange (revs, 409 draft_changed, prepare / publish / back), then the render. Mock data only, no network.
// Run with:  npx tsx scripts/tests/demo-agent-admin.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DemoAgentView, SummaryView, saveLine, type DemoAgentActions } from "../../app/admin/demo-agent/DemoAgentForm";
import { DEMO_AGENT_ADMIN_OPEN } from "../../app/admin/demo-agent/open";
import { createDemoAgent, tooSlow, type DemoSummary } from "../../app/admin/demo-agent/demo-agent-store";
import { refusalLine } from "../../app/admin/demo-agent/demo-agent-words";
import { REPO_ROOT, assertScanRead, scanSources } from "./helpers/source-scan";

const qa = (p: string) => [1, 2, 3].map((n) => ({ question: `${p} question ${n}`, answer: `${p} answer ${n}` }));
const summaryOf = (text: string): DemoSummary => ({ name: text.split("\n")[0], names: ["Mock One"], greeting: { fr: "Bonjour mock", en: "Hello mock" }, questions: { fr: qa("fr"), en: qa("en") } });

/** The server's side of the exchange. `fail` = the next request answers this. */
function fakeServer(first = "Mock shop\nOpen on Mondays") {
  const calls: { method: string; path: string; body: Record<string, unknown> }[] = [];
  const db = { text: first, rev: 1, live: first as string, prior: null as string | null, original: null as string | null, prepared: new Map<string, { text: string; rev: number }>(), at: 0 };
  const stamp = () => new Date(Date.UTC(2026, 11, 23, 12, db.at++)).toISOString();
  let publishedAt = stamp();
  const o = { fail: null as null | { status: number; body: unknown } | "network", hold: null as null | Promise<void> };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetchImpl = (async (u: string, init: RequestInit) => {
    const path = String(u).replace("/api/admin/demo-agent", "");
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ method: init.method!, path, body });
    if (o.hold) await o.hold;
    if (o.fail) {
      const f = o.fail;
      o.fail = null;
      if (f === "network") throw new TypeError("offline");
      return json(f.status, f.body);
    }
    const stale = () => json(409, { error: "draft_changed" });
    if (path === "") return json(200, { draft: { text: db.text, savedAt: stamp(), rev: db.rev }, published: db.live === db.original ? null : { at: publishedAt }, changed: db.text !== db.live, previous: db.prior === null ? null : db.prior === db.original ? { original: true } : { at: stamp(), summary: summaryOf(db.prior) }, limits: { textMax: 100, questionMax: 50 }, spend: { todayUsd: 0.5, capUsd: 2 } });
    if (path === "/draft") {
      if (body.rev !== db.rev) return stale();
      db.text = String(body.text);
      return json(200, { savedAt: stamp(), rev: ++db.rev });
    }
    if (path === "/ask") return json(200, { answer: `about ${String(body.text).length}`, known: String(body.question) !== "unknown?" });
    if (path === "/prepare") {
      if (body.rev !== db.rev) return stale();
      const id = `p${db.prepared.size + 1}`;
      db.prepared.set(id, { text: db.text, rev: db.rev });
      return json(200, { preparedId: id, summary: summaryOf(db.text) });
    }
    if (path === "/publish") {
      const p = db.prepared.get(String(body.preparedId))!;
      if (p.rev !== db.rev) return stale();
      db.prior = db.live;
      db.live = p.text;
      publishedAt = stamp();
      return json(200, { published: { at: publishedAt } });
    }
    if (path === "/original") {
      [db.live, db.prior] = [db.original!, db.live];
      return json(200, { published: null });
    }
    if (body.rev !== db.rev) return stale();
    [db.live, db.prior] = [db.prior!, db.live];
    db.text = db.live;
    db.rev++;
    publishedAt = stamp();
    return json(200, { published: db.live === db.original ? null : { at: publishedAt } });
  }) as unknown as typeof fetch;
  return { calls, db, o, fetchImpl, paths: () => calls.map((c) => `${c.method} ${c.path}`) };
}

/** A store on that server; `tick()` = the pause after typing has passed. */
function open(srv: ReturnType<typeof fakeServer>) {
  let pending: (() => void) | null = null;
  const store = createDemoAgent({ fetchImpl: srv.fetchImpl, setTimer: (f) => (pending = f), clearTimer: () => (pending = null) });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { store, waiting: () => pending !== null, async tick() { const f = pending; pending = null; f?.(); await settle(); await settle(); } };
}

async function main() {
  // ── 1. The draft saves by itself, once per pause, with the last text ──
  {
    const srv = fakeServer();
    const { store, tick } = open(srv);
    await store.load();
    assert.equal(store.get().text, "Mock shop\nOpen on Mondays");
    assert.equal(store.get().changed, false, "nothing typed: the site shows this text");
    store.setText("a");
    store.setText("ab");
    assert.equal(store.get().changed, true);
    assert.equal(srv.calls.length, 1, "nothing sent while typing");
    await tick();
    assert.deepEqual(srv.calls.slice(1).map((c) => c.body), [{ text: "ab", rev: 1 }]);
    assert.equal(store.get().save, "saved");
    store.setText("Mock shop\nOpen on Mondays\n ");
    assert.equal(store.get().changed, false, "typed back to the site's text → no difference said");
    // Typed during a save: the newer text is saved too, after it.
    let go = () => {};
    srv.o.hold = new Promise((r) => (go = r));
    const first = store.save();
    store.setText("newer");
    srv.o.hold = null;
    go();
    await first;
    assert.equal(srv.db.text, "newer", "the text typed during a save reaches the server");
    assert.equal(store.get().save, "saved");
  }
  console.log("  ✓ draft: saved after a pause, the last text always arrives");

  // ── 2. Changed elsewhere: the typed text stays, nothing is overwritten without a choice ──
  for (const way of ["mine", "other"] as const) {
    const srv = fakeServer();
    const { store, tick, waiting } = open(srv);
    await store.load();
    srv.db.text = "from another tab";
    srv.db.rev = 9;
    store.setText("typed here");
    await tick();
    assert.deepEqual([store.get().save, store.get().text, srv.db.text], ["conflict", "typed here", "from another tab"]);
    store.setText("typed here, more");
    assert.equal(waiting(), false, "no save by itself during a conflict");
    const before = srv.calls.length;
    await store.prepare();
    assert.equal(srv.calls.length, before, "no publish during a conflict");
    if (way === "mine") await store.keepMine();
    else {
      await store.takeOther();
      assert.equal(store.get().text, "typed here, more", "the other text never replaces mine without a confirmation");
      store.askOther();
      store.closeConfirm();
      assert.equal(store.get().text, "typed here, more", "cancelled → my text stays");
      store.askOther();
      await store.takeOther();
    }
    assert.equal(store.get().save, "saved");
    const want = way === "mine" ? "typed here, more" : "from another tab";
    assert.deepEqual([store.get().text, srv.db.text], [want, want], way);
  }
  console.log("  ✓ changed elsewhere: kept on screen, two clear ways out");

  // ── 3. A refused or offline save keeps the text and can be tried again ──
  {
    const srv = fakeServer();
    const { store, tick } = open(srv);
    await store.load();
    srv.o.fail = "network";
    store.setText("kept");
    await tick();
    assert.deepEqual([store.get().save, store.get().text], ["refused", "kept"]);
    assert.match(saveLine(store.get()), /^Pas enregistré\. Pas de connexion/);
    await store.save();
    assert.deepEqual([store.get().save, srv.db.text], ["saved", "kept"]);
  }
  console.log("  ✓ offline: the text stays, a second try saves it");

  // ── 4. The try uses the text on screen; an unknown answer says so; one at a time ──
  {
    const srv = fakeServer();
    const { store } = open(srv);
    await store.load();
    await store.ask();
    assert.equal(srv.calls.length, 1, "no question → nothing sent");
    store.setText("not saved yet");
    store.setQuestion(" unknown? ");
    await Promise.all([store.ask(), store.ask()]);
    assert.deepEqual(srv.calls.slice(1).map((c) => c.body), [{ question: "unknown?", text: "not saved yet" }]);
    const t = store.get().tried;
    assert.ok(t.state === "answered" && !t.known);
    srv.o.fail = { status: 429, body: { error: "daily_limit" } };
    await store.ask();
    const r = store.get().tried;
    assert.ok(r.state === "refused" && /Limite du jour atteinte/.test(refusalLine(r.refusal)));
    assert.equal(srv.db.live, "Mock shop\nOpen on Mondays", "a try never changes the site");
  }
  // Too slow for a call: from the server's own two figures, and silent when either is missing.
  assert.deepEqual([tooSlow(1799, 1800), tooSlow(1800, 1800), tooSlow(5000, undefined), tooSlow(undefined, 1800)], [false, true, false, false]);
  for (const [ms, max, known, said] of [[2500, 2000, true, true], [1500, 2000, true, false], [2500, undefined, true, false], [undefined, 2000, true, false], [2500, 2000, false, false]] as const) {
    const base = fakeServer();
    const wrapped = (async (u: string, i: RequestInit) => {
      const body = await (await base.fetchImpl(u, i)).json();
      if (String(u).endsWith("/ask")) Object.assign(body, { ms, known });
      else if (body.limits) body.limits.answerMsMax = max;
      return new Response(JSON.stringify(body));
    }) as unknown as typeof fetch;
    const { store } = open({ ...base, fetchImpl: wrapped });
    await store.load();
    store.setQuestion("q");
    await store.ask();
    const html = renderToStaticMarkup(createElement(DemoAgentView, { s: store.get(), act: store as unknown as DemoAgentActions }));
    assert.equal(html.includes("Trop lent pour un appel"), said, `ms ${ms}, max ${max}, known ${known}`);
  }
  console.log("  ✓ try: the text on screen, one request at a time, the site untouched");

  // ── 5. Publish: saved, read, confirmed, and exactly what was shown ──
  {
    const srv = fakeServer();
    const { store } = open(srv);
    await store.load();
    store.setText("New shop\nTea");
    await store.prepare();
    assert.deepEqual(srv.paths().slice(1), ["PUT /draft", "POST /prepare"], "the text is saved first");
    assert.equal(srv.db.live, "Mock shop\nOpen on Mondays", "nothing online before the confirmation");
    const c = store.get().confirm;
    assert.ok(c?.kind === "publish" && c.summary.name === "New shop");
    store.closeConfirm();
    assert.equal(srv.db.live, "Mock shop\nOpen on Mondays", "« Modifier le texte » publishes nothing");
    await store.prepare();
    await store.publish();
    assert.deepEqual([srv.db.live, store.get().changed, store.get().done, store.get().confirm], ["New shop\nTea", false, "published", null]);
    assert.deepEqual(srv.calls.filter((x) => x.path === "/publish").map((x) => x.body), [{ preparedId: "p2" }]);
    // Back: a confirmation, then the text comes back too.
    store.askBack();
    assert.equal(store.get().confirm?.kind, "back");
    assert.equal(srv.db.live, "New shop\nTea", "nothing before the confirmation");
    await store.back();
    assert.deepEqual([srv.db.live, store.get().text, store.get().changed], ["Mock shop\nOpen on Mondays", "Mock shop\nOpen on Mondays", false]);
  }
  // The first publication, then the demo of origin again: the text stays and can be published again.
  {
    const srv = fakeServer("Coffee\nEspresso");
    srv.db.original = "Coffee\nEspresso";
    const { store } = open(srv);
    await store.load();
    const line = () => renderToStaticMarkup(createElement(DemoAgentView, { s: store.get(), act: store as unknown as DemoAgentActions })).replace(/&#x27;/g, "'");
    assert.ok(line().includes("Le site montre la démo d'origine (les machines à café).") && !line().includes("version précédente"), "never published: nothing to go back to");
    store.setText("Tea shop");
    await store.prepare();
    await store.publish();
    assert.ok(line().includes("Le site montre la version publiée le") && line().includes("Revenir à la démo d'origine") && !line().includes("Revenir à la version précédente"), "one way back, not two for the same thing");
    store.askBack();
    assert.equal(store.get().confirm, null);
    store.setText("Tea shop, more");
    store.askOriginal();
    assert.equal(srv.db.live, "Tea shop", "nothing before the confirmation");
    await store.original();
    assert.deepEqual([store.get().text, srv.db.text, store.get().published, store.get().done, srv.db.live], ["Tea shop, more", "Tea shop, more", null, "original", "Coffee\nEspresso"], "the coffee demo online, my text kept");
    assert.ok(line().includes("Le site montre la démo d'origine (les machines à café).") && line().includes("Votre texte n'est pas publié") && !line().includes("Revenir à la démo d'origine"));
    store.askBack();
    assert.ok(store.get().confirm?.kind === "back" && (store.get().confirm as { loses: boolean }).loses, "back replaces my unpublished text: said");
    store.closeConfirm();
    await store.prepare();
    await store.publish();
    assert.equal(srv.db.live, "Tea shop, more", "published again from the text kept");
    store.askOriginal();
    await store.original();
    store.askBack();
    assert.deepEqual((store.get().confirm as { loses: boolean }).loses, false, "the same text comes back: nothing is lost, nothing said");
    await store.back();
    assert.equal(srv.db.live, "Tea shop, more");
  }
  // Changed elsewhere between the confirmation and « Publier »; an old confirmation; too little text.
  {
    const srv = fakeServer();
    const { store } = open(srv);
    await store.load();
    await store.prepare();
    srv.db.rev++;
    await store.publish();
    assert.deepEqual([store.get().save, store.get().confirm, srv.db.prior], ["conflict", null, null], "changed elsewhere → nothing published");
    store.askOther();
    await store.takeOther();
    await store.prepare();
    srv.o.fail = { status: 409, body: { error: "prepare_expired" } };
    await store.publish();
    assert.match(refusalLine(store.get().refusal!), /plus d'une heure/);
    srv.o.fail = { status: 422, body: { error: "not_enough", missing: ["name"] } };
    await store.prepare();
    assert.match(refusalLine(store.get().refusal!), /nom de l'entreprise/);
    assert.equal(store.get().confirm, null);
  }
  console.log("  ✓ publish and back: a confirmation first, exactly what was shown; a refusal says what to do");

  // ── 6. The render ──
  {
    const srv = fakeServer();
    const { store } = open(srv);
    const act = store as unknown as DemoAgentActions;
    const draw = () => renderToStaticMarkup(createElement(DemoAgentView, { s: store.get(), act })).replace(/&#x27;/g, "'");
    assert.match(draw(), /Chargement/);
    await store.load();
    const html = draw();
    assert.equal(html.split("<textarea").length - 1, 1, "ONE text box");
    assert.equal(html.split("<input").length - 1, 1, "and the question");
    assert.ok(!html.includes("version précédente"), "no way back while there is no earlier version");
    assert.ok(!html.includes("personne ne le voit encore"), "nothing changed → not said");
    store.setText("x".repeat(101));
    const long = draw();
    assert.ok(long.includes("personne ne le voit encore") && long.includes("101 caractères, pour 100 au plus."));
    assert.match(long, /aria-disabled="true"[^>]*>Publier/, "too long → no publish");
    const sum = renderToStaticMarkup(createElement(SummaryView, { summary: summaryOf("Mock shop") }));
    for (const w of ["Mock shop", "Bonjour mock", "Hello mock", "fr question 3", "fr answer 3", "en question 3", "en answer 3", "Mock One"]) assert.ok(sum.includes(w), w);
    assert.ok(draw().includes("0,50") && draw().includes("2,00"), "the day's spending and its limit are the server's figures");
    // A failed load never shows an empty box (it would read as « no text »).
    const bad = fakeServer();
    bad.o.fail = { status: 404, body: null };
    const b = open(bad).store;
    await b.load();
    const failed = renderToStaticMarkup(createElement(DemoAgentView, { s: b.get(), act: b as unknown as DemoAgentActions }));
    assert.ok(failed.includes("Réessayer") && !failed.includes("<textarea"));
    for (const code of ["text_empty", "text_too_long", "rate_limited", "unavailable", "whatever"]) assert.ok(!refusalLine({ code, missing: [] }).includes(code), `${code}: a sentence, never the code`);
  }
  console.log("  ✓ render: one text box; both languages in the confirmation; a failed load says so");

  // ── 7. Admin only, and closed until the server is live ──
  {
    const shell = readFileSync(`${REPO_ROOT}/app/admin/admin-shell.tsx`, "utf8");
    assert.match(shell, /\.\.\.\(DEMO_AGENT_ADMIN_OPEN\s*\?/, "the tile follows the constant");
    const served = (() => {
      try {
        return readFileSync(`${REPO_ROOT}/app/api/admin/demo-agent/route.ts`, "utf8").length > 0;
      } catch {
        return false;
      }
    })();
    assert.ok(!DEMO_AGENT_ADMIN_OPEN || served, "the tile opens only once /api/admin/demo-agent exists");
    const scan = scanSources(["app", "components", "lib"], { ext: /\.tsx?$/ });
    assertScanRead(scan, "demo-agent importers", { minFiles: 200, sentinels: ["app/admin/admin-shell.tsx"] });
    const importers = scan.files.filter((f) => /from "[^"]*demo-agent\/(DemoAgentForm|open)"/.test(scan.text.get(f)!));
    assert.deepEqual(importers, ["app/admin/admin-shell.tsx"], "only the admin shell imports it");
  }
  console.log("  ✓ wiring: the admin shell only, closed until the server is live");
}

main().then(
  () => console.log("demo-agent-admin: ok"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
