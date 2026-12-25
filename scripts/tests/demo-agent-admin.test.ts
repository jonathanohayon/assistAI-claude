// ADMIN-ONLY « Agent de démo » (app/admin/demo-agent): the store against a fake server that keeps the agreed
// exchange (revs, 409 draft_changed, prepare / publish / back), then the render. Mock data only, no network.
// Run with:  npx tsx scripts/tests/demo-agent-admin.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DemoAgentView, SummaryView, saveLine, type DemoAgentActions } from "../../app/admin/demo-agent/DemoAgentForm";
import { DEMO_AGENT_ADMIN_OPEN } from "../../app/admin/demo-agent/open";
import { createDemoAgent, newDrawer, tooSlow, warnIfKept, type DemoSummary } from "../../app/admin/demo-agent/demo-agent-store";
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
  const o = {
    fail: null as null | { status: number; body: unknown } | "network",
    hold: null as null | Promise<void>,
    /** Only the reads (GET): held, or failing for as long as it is true. */
    holdRead: null as null | Promise<void>,
    failRead: false,
    /** The next publish / back / original is DONE, and its answer is lost on the way. */
    lose: null as null | "network" | "failed",
    /** Publishing open on the server. */
    open: true,
  };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetchImpl = (async (u: string, init: RequestInit) => {
    const res = await answer(u, init);
    if (!o.lose || !/\/(publish|back|original)$/.test(String(u)) || !res.ok) return res;
    const how = o.lose;
    o.lose = null;
    if (how === "network") throw new TypeError("cut");
    return new Response("<html>", { status: 502 });
  }) as unknown as typeof fetch;
  const answer = async (u: string, init: RequestInit) => {
    const path = String(u).replace("/api/admin/demo-agent", "");
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ method: init.method!, path, body });
    if (o.hold) await o.hold;
    if (path === "" && o.holdRead) await o.holdRead;
    if (path === "" && o.failRead) throw new TypeError("offline");
    if (o.fail) {
      const f = o.fail;
      o.fail = null;
      if (f === "network") throw new TypeError("offline");
      return json(f.status, f.body);
    }
    const stale = () => json(409, { error: "draft_changed" });
    if (path === "") return json(200, { draft: { text: db.text, savedAt: stamp(), rev: db.rev }, published: db.live === db.original ? null : { at: publishedAt }, changed: db.text !== db.live, previous: db.prior === null ? null : db.prior === db.original ? { original: true } : { at: stamp(), summary: summaryOf(db.prior) }, limits: { textMax: 100, questionMax: 50 }, spend: { todayUsd: 0.5, capUsd: 2 }, publishOpen: o.open });
    if (!o.open && (path === "/publish" || path === "/back")) return json(409, { error: "publish_closed" });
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
  };
  return { calls, db, o, fetchImpl, paths: () => calls.map((c) => `${c.method} ${c.path}`) };
}

/** A store on that server; `tick()` = the pause after typing has passed. */
function open(srv: ReturnType<typeof fakeServer>, drawer = newDrawer()) {
  let pending: (() => void) | null = null;
  const store = createDemoAgent({ drawer, fetchImpl: srv.fetchImpl, setTimer: (f) => (pending = f), clearTimer: () => (pending = null) });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { store, waiting: () => pending !== null, async tick() { const f = pending; pending = null; f?.(); await settle(); await settle(); } };
}

async function main() {
  const failed: string[] = [];
  const part = async (name: string, f: () => Promise<void>) => {
    try {
      await f();
    } catch (e) {
      failed.push(`${name}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    }
  };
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
  // The text changes → the answer goes (it was about the older text), the question stays; one that arrives late never shows.
  {
    const srv = fakeServer();
    const late: (() => void)[] = [];
    let hold = false;
    const held = (async (u: string, i: RequestInit) => {
      if (hold && String(u).endsWith("/ask")) await new Promise<void>((r) => late.push(r));
      return srv.fetchImpl(u, i);
    }) as unknown as typeof fetch;
    const { store } = open({ ...srv, fetchImpl: held });
    await store.load();
    store.setQuestion("q");
    await store.ask();
    assert.equal(store.get().tried.state, "answered");
    store.setText(store.get().text);
    assert.equal(store.get().tried.state, "answered", "the same text: the answer stays");
    store.setText("Mock shop\nClosed on Mondays");
    assert.deepEqual([store.get().tried, store.get().question], [{ state: "idle" }, "q"]);
    hold = true;
    const first = store.ask();
    store.setText("Mock shop\nOpen on Tuesdays");
    assert.equal(store.get().tried.state, "idle", "the question can be asked again at once");
    late.shift()!();
    await first;
    assert.deepEqual(store.get().tried, { state: "idle" }, "an answer about the older text never shows");
    hold = false;
    await store.ask();
    assert.equal(store.get().tried.state, "answered");
    assert.deepEqual(srv.calls.filter((c) => (c.body as { question?: string } | undefined)?.question).at(-1)!.body, { question: "q", text: "Mock shop\nOpen on Tuesdays" });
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

  const line = (store: ReturnType<typeof open>["store"]) => renderToStaticMarkup(createElement(DemoAgentView, { s: store.get(), act: store as unknown as DemoAgentActions })).replace(/&#x27;/g, "'");
  const WAYS = ["publish", "back", "original"] as const;
  /** A page where version 2 is online, version 1 before it, and « way » is one click from done. */
  const ready = async (way: (typeof WAYS)[number]) => {
    const srv = fakeServer("Version 0");
    srv.db.original = "Version 0";
    const { store, tick } = open(srv);
    await store.load();
    for (const v of ["Version 1", "Version 2"]) {
      store.setText(v);
      await store.prepare();
      await store.publish();
    }
    if (way === "publish") {
      store.setText("Version 3");
      await store.prepare();
    } else if (way === "back") store.askBack();
    else store.askOriginal();
    assert.equal(store.get().confirm?.kind, way);
    return { srv, store, tick };
  };

  // ── 5b. Nothing can be typed between the action and the state read again: it would be erased ──
  for (const way of WAYS)
    await part(`typed right after ${way}`, async () => {
      const { srv, store } = await ready(way);
      let go = () => {};
      srv.o.holdRead = new Promise((r) => (go = r));
      const reads = () => srv.paths().filter((x) => x === "GET ").length;
      const n = reads();
      const running = store[way]();
      while (reads() === n) await new Promise((r) => setTimeout(r, 0));
      store.setText("typed too early");
      const accepted = store.get().text === "typed too early";
      const busy = store.get().busy;
      srv.o.holdRead = null;
      go();
      await running;
      assert.ok(!accepted || store.get().text === "typed too early", `${way}: a text accepted on screen was erased, « ${saveLine(store.get())} »`);
      assert.equal(busy, way, `${way}: busy until the state is read again`);
      assert.deepEqual([store.get().busy, store.get().confirm], [null, null]);
      store.setText("typed after");
      assert.equal(store.get().text, "typed after", `${way}: then typing works`);
    });
  await part("the other text", async () => {
    const srv = fakeServer();
    const { store, tick } = open(srv);
    await store.load();
    srv.db.text = "from another tab";
    srv.db.rev = 9;
    store.setText("typed here");
    await tick();
    store.askOther();
    let go = () => {};
    srv.o.holdRead = new Promise((r) => (go = r));
    const running = store.takeOther();
    store.setText("typed too early");
    const accepted = store.get().text === "typed too early";
    srv.o.holdRead = null;
    go();
    await running;
    assert.ok(!accepted, "nothing can be typed while the other text arrives");
    assert.deepEqual([store.get().text, store.get().save, store.get().busy, store.get().confirm], ["from another tab", "saved", null, null]);
  });

  // ── 5c. An unclear answer: the site's state is read again before anything is said ──
  for (const way of WAYS)
    for (const answer of ["network", "failed"] as const) {
      await part(`${way}, ${answer}, but done`, async () => {
        const { srv, store } = await ready(way);
        const shown = store.get().text;
        const before = store.get().published;
        srv.o.lose = answer;
        await store[way]();
        const st = store.get();
        assert.deepEqual([srv.db.live, st.refusal, st.busy, st.confirm], [{ publish: "Version 3", back: "Version 1", original: "Version 0" }[way], null, null, null]);
        assert.equal(st.done, { publish: "published", back: "back", original: "original" }[way], "it went through: said as done, not « réessayez »");
        assert.notDeepEqual(st.published, before, "the line follows the site");
        assert.equal(line(store).includes("Le site montre la démo d'origine"), way === "original");
        assert.equal(st.text, shown, "the text on screen is kept");
        await store.save();
        assert.deepEqual([store.get().save, srv.db.text], ["saved", shown]);
      });
      await part(`${way}, ${answer}, not done`, async () => {
        const { srv, store } = await ready(way);
        const { published, text } = store.get();
        srv.o.fail = answer === "network" ? "network" : { status: 502, body: null };
        await store[way]();
        assert.deepEqual([store.get().published, store.get().text, store.get().done, store.get().refusal?.code, srv.paths().at(-1)], [published, text, null, answer, "GET "]);
      });
      await part(`${way}, ${answer}, and no way to know`, async () => {
        const { srv, store } = await ready(way);
        const { text } = store.get();
        srv.o.lose = answer;
        srv.o.failRead = true;
        await store[way]();
        const html = line(store);
        assert.ok(html.includes("Nous ne savons pas si le site a changé. Rechargez la page."), "said");
        assert.ok(!html.includes("Le site montre"), "and nothing claimed about the site");
        assert.deepEqual([store.get().text, store.get().done, store.get().busy], [text, null, null]);
        const n = srv.calls.length;
        await store.prepare();
        store.askBack();
        store.askOriginal();
        assert.deepEqual([srv.calls.length, store.get().confirm], [n, null], "no other change of the site before a reload");
        srv.o.failRead = false;
        await store.load();
        assert.ok(line(store).includes("Le site montre"), "read again: known again");
      });
    }
  await part("done, but the state can't be read again", async () => {
    for (const way of WAYS) {
      const { srv, store } = await ready(way);
      srv.o.failRead = true;
      await store[way]();
      assert.deepEqual([store.get().busy, store.get().refusal, store.get().done], [null, null, { publish: "published", back: "back", original: "original" }[way]], way);
      assert.ok(line(store).includes(way === "original" ? "la démo d'origine (les machines" : "la version publiée le"), way);
      assert.ok(!line(store).includes("Revenir à la version précédente"), `${way}: the earlier version isn't known any more, so it isn't offered`);
    }
  });
  await part("unclear answer, and the draft changed elsewhere", async () => {
    const { srv, store } = await ready("publish");
    srv.o.fail = "network";
    srv.db.text = "from another tab";
    srv.db.rev = 50;
    await store.publish();
    assert.deepEqual([store.get().save, store.get().text, srv.db.text], ["conflict", "Version 3", "from another tab"], "the choice is the person's");
  });

  // ── 5d. Closing the section never drops what is typed ──
  const reopen = async (srv: ReturnType<typeof fakeServer>, drawer: ReturnType<typeof newDrawer>) => {
    const next = open(srv, drawer);
    await next.store.load();
    return next;
  };
  await part("closed after a refused save, saved on the way out", async () => {
    const srv = fakeServer();
    const drawer = newDrawer();
    const { store, tick } = open(srv, drawer);
    await store.load();
    srv.o.fail = "network";
    store.setText("typed");
    await tick();
    assert.equal(store.get().save, "refused");
    await store.leave();
    assert.deepEqual([srv.db.text, drawer.kept], ["typed", null]);
  });
  await part("closed while nothing can be saved", async () => {
    const srv = fakeServer();
    const drawer = newDrawer();
    const { store, tick } = open(srv, drawer);
    await store.load();
    store.setText("typed");
    srv.o.fail = "network";
    await tick();
    srv.o.fail = "network";
    await store.leave();
    assert.equal(srv.db.text, "Mock shop\nOpen on Mondays");
    let asked = 0;
    warnIfKept({ preventDefault: () => asked++ }, drawer);
    assert.equal(asked, 1, "closing the tab now asks first");
    const next = await reopen(srv, drawer);
    assert.equal(next.store.get().text, "typed", "back on screen at the next opening");
    await next.tick();
    assert.deepEqual([srv.db.text, next.store.get().save, drawer.kept], ["typed", "saved", null]);
  });
  await part("closed on a conflict", async () => {
    const srv = fakeServer();
    const drawer = newDrawer();
    const { store, tick } = open(srv, drawer);
    await store.load();
    srv.db.text = "from another tab";
    srv.db.rev = 9;
    store.setText("typed");
    await tick();
    await store.leave();
    const next = await reopen(srv, drawer);
    assert.deepEqual([next.store.get().text, next.store.get().save, srv.db.text], ["typed", "conflict", "from another tab"], "my text, and the same choice");
    await next.store.keepMine();
    assert.equal(srv.db.text, "typed");
  });
  await part("closed and reopened during the last save", async () => {
    const srv = fakeServer();
    const drawer = newDrawer();
    const { store } = open(srv, drawer);
    await store.load();
    store.setText("typed");
    let go = () => {};
    srv.o.hold = new Promise((r) => (go = r));
    void store.leave();
    const again = reopen(srv, drawer);
    srv.o.hold = null;
    go();
    const next = await again;
    assert.deepEqual([next.store.get().text, next.store.get().save, srv.db.text], ["typed", "saved", "typed"]);
  });
  await part("closed with nothing to keep, or before the page loaded", async () => {
    const srv = fakeServer();
    const drawer = newDrawer();
    const { store } = open(srv, drawer);
    await store.leave();
    await store.load();
    await store.leave();
    assert.equal(drawer.kept, null);
  });
  assert.deepEqual(failed, [], "parts that failed");
  console.log("  ✓ after an action: nothing typed is erased, nothing is claimed that isn't known; closing keeps the text");

  // ── 5b. Publishing closed on the server: said, the two buttons off, nothing sent; writing, trying and the origin work ──
  {
    const SAID = "La publication n'est pas encore ouverte. Vous pouvez écrire et essayer votre texte : le site ne change pas.";
    const line = (store: ReturnType<typeof open>["store"]) => renderToStaticMarkup(createElement(DemoAgentView, { s: store.get(), act: store as unknown as DemoAgentActions })).replace(/&#x27;/g, "'");
    const off = (html: string, name: string) => new RegExp(`aria-disabled="true"[^>]*>${name}<`).test(html);
    const srv = fakeServer();
    srv.db.prior = "Older shop";
    const { store, tick } = open(srv);
    await store.load();
    assert.ok(!line(store).includes(SAID) && !off(line(store), "Publier"), "open: not said, the button works");
    // Closed while the page is open, the confirmation on screen: the server refuses, the page says why.
    await store.prepare();
    srv.o.open = false;
    await store.publish();
    assert.equal(line(store).split(SAID).length - 1, 1, "said once");
    assert.ok(!line(store).includes("Réessayez") && store.get().confirm === null && store.get().done === null);
    assert.ok(off(line(store), "Publier") && off(line(store), "Revenir à la version précédente") && !off(line(store), "Revenir à la démo d'origine"));
    const before = srv.calls.length;
    await store.prepare();
    store.askBack();
    assert.deepEqual([srv.calls.length, store.get().confirm], [before, null], "nothing is sent, nothing is asked");
    store.setText("typed while closed");
    await tick();
    assert.equal(srv.db.text, "typed while closed", "the text is saved");
    store.setQuestion("q");
    await store.ask();
    assert.equal(store.get().tried.state, "answered");
    assert.equal(srv.db.live, "Mock shop\nOpen on Mondays", "the site is unchanged");
    // Closed from the start; and a server that doesn't say = closed.
    const again = open(srv).store;
    await again.load();
    assert.ok(line(again).includes(SAID) && off(line(again), "Publier"));
    const silent = open({ ...srv, fetchImpl: (async (u: string, i: RequestInit) => { const b = await (await srv.fetchImpl(u, i)).json(); delete b.publishOpen; return new Response(JSON.stringify(b)); }) as unknown as typeof fetch }).store;
    await silent.load();
    assert.ok(off(line(silent), "Publier"));
  }
  console.log("  ✓ publishing closed: said, publish and back off, the rest works");

  // ── 6. The render ──
  {
    const srv = fakeServer();
    const { store } = open(srv);
    const act = store as unknown as DemoAgentActions;
    const draw = () => renderToStaticMarkup(createElement(DemoAgentView, { s: store.get(), act })).replace(/&#x27;/g, "'");
    assert.match(draw(), /Chargement/);
    await store.load();
    const html = draw();
    assert.deepEqual([...html.matchAll(/<textarea id="[^"]*-(\w+)"/g)].map((m) => m[1]), ["text", "question"], "ONE text box, and the question (several lines, 25/12)");
    assert.ok(!html.includes("<input"), "nothing else to fill in");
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

  // ── 7. Admin only, open, on the real routes ──
  {
    const shell = readFileSync(`${REPO_ROOT}/app/admin/admin-shell.tsx`, "utf8");
    assert.match(shell, /\.\.\.\(DEMO_AGENT_ADMIN_OPEN\s*\?/, "the tile follows the constant");
    assert.equal(DEMO_AGENT_ADMIN_OPEN, true, "the tile is open");
    // Every route the page calls exists, with its method, and is an admin's only.
    const ROUTES = { "": "GET", "/draft": "PUT", "/ask": "POST", "/prepare": "POST", "/publish": "POST", "/back": "POST", "/original": "POST" };
    const store = readFileSync(`${REPO_ROOT}/app/admin/demo-agent/demo-agent-store.ts`, "utf8");
    const called = new Set([...store.matchAll(/send<[\s\S]*?>\("(\w+)", "([^"]*)"/g)].map((m) => `${m[1]} ${m[2]}`));
    assert.deepEqual([...called].sort(), Object.entries(ROUTES).map(([path, method]) => `${method} ${path}`).sort(), "the calls of the page");
    for (const [path, method] of Object.entries(ROUTES)) {
      const route = readFileSync(`${REPO_ROOT}/app/api/admin/demo-agent${path}/route.ts`, "utf8");
      assert.match(route, new RegExp(`export async function ${method}\\([^)]*\\) \\{\\s*const guard = await requireAdmin\\(\\);\\s*if \\(!guard\\.ok\\) return guard\\.response;`), `${method} ${path}: admins only`);
    }
    const scan = scanSources(["app", "components", "lib"], { ext: /\.tsx?$/ });
    assertScanRead(scan, "demo-agent importers", { minFiles: 200, sentinels: ["app/admin/admin-shell.tsx"] });
    const importers = scan.files.filter((f) => /from "[^"]*demo-agent\/(DemoAgentForm|open)"/.test(scan.text.get(f)!));
    assert.deepEqual(importers, ["app/admin/admin-shell.tsx"], "only the admin shell imports it");
  }
  console.log("  ✓ wiring: the admin shell only, open, on routes that exist and are admins only");
}

main().then(
  () => console.log("demo-agent-admin: ok"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
