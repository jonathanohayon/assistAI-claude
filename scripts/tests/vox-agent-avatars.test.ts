// The agent's avatar (lib/connectors/avatars.ts, connectors.avatar):
//   1. ONE list: 20 ids = the files in public/vox/avatars = lib/public-files.ts;
//   2. the save's validation: a listed id or null; anything else → 400 fields
//      ["avatar"]; the create route takes none (the wizard never asks);
//   3. the editor: only a change is sent, null clears, another field's save
//      carries no avatar;
//   4. purely visual: not a call-path column, not in the reception list's card;
//   5. the pages: the picture on the agent page, the list, the calls list; none
//      stored = the initial, never a picture; alt = « Avatar 7 » only; the closed
//      picker holds no picture (nothing loaded before it opens); write off → no
//      picker.
// The DB half: scripts/vox-agent-save-db.sh (section 7) and
// scripts/connector-route-db.sh (the call payload). Mock data only, no DB, no network.
// Run with:  npx tsx scripts/tests/vox-agent-avatars.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { agentNamesByNumber, CallLog } from "../../app/vox-site/[locale]/compte/_calls/CallViews";
import { voxCallsT } from "../../app/vox-site/[locale]/compte/_calls/copy";
import { voxShellAgents } from "../../app/vox-site/[locale]/compte/shell-source";
import { AgentAvatar, AVATAR_PX } from "../../components/vox/AgentAvatar";
import { AgentEditor } from "../../components/vox/AgentEditor";
import { AgentList } from "../../components/vox/AgentList";
import { voxAgentOf, voxAgentsView } from "../../components/vox/agents";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import type { CallListItem, CallListResponse } from "../../lib/calls/contract";
import { CONNECTOR_AVATARS, connectorAvatarPath, isConnectorAvatar } from "../../lib/connectors/avatars";
import { createConnectorEditor } from "../../lib/connectors/client/connector-editor-store";
import { connectorRowView, type ConnectorRowPick } from "../../lib/connectors/legacy";
import { CONNECTOR_ROUTE_COLUMNS } from "../../lib/connectors/route";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { parseConnectorCreate, parseConnectorPatch } from "../../lib/connectors/validate";
import { PUBLIC_FILES } from "../../lib/public-files";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const TZ = "Europe/Paris";
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));

const conn = (over: Partial<ConnectorView> = {}): ConnectorView => ({
  id: "00000000-0000-4000-8000-000000000001",
  name: "émile",
  numberE164: "+33100000000",
  mode: "lead",
  enabled: true,
  derived: false,
  state: "online",
  lastCallAt: null,
  lastTestAt: null,
  lastTestOk: null,
  secretSet: true,
  deletable: true,
  ...over,
});
const pageOf = (connectors: ConnectorView[]): ConnectorsPageView => ({
  connectors,
  limits: { max: 5, used: connectors.length, inTrial: false },
  canAdd: { ok: true, price: { monthly: 23, currency: "EUR" } },
  legacyConversion: { willConvert: false, numberE164: null },
});

async function main() {
  // ── 1. The one list = the files ─────────────────────────────────────────
  assert.equal(CONNECTOR_AVATARS.length, 20);
  assert.equal(new Set(CONNECTOR_AVATARS).size, 20);
  const onDisk = readdirSync(path.join(ROOT, "public", "vox", "avatars")).map((f) => `/vox/avatars/${f}`).sort();
  assert.deepEqual(onDisk, CONNECTOR_AVATARS.map(connectorAvatarPath).sort(), "the list = the files in public/vox/avatars");
  for (const f of onDisk) {
    assert.ok(PUBLIC_FILES.has(f), `${f} is a declared public file`);
    assert.ok(statSync(path.join(ROOT, "public", f)).size < 30 * 1024, `${f} < 30 KB`);
  }
  console.log("  ✓ one list = 20 files, all declared");

  // ── 2. Validation ───────────────────────────────────────────────────────
  for (const v of [...CONNECTOR_AVATARS, null]) {
    const r = parseConnectorPatch({ avatar: v });
    assert.ok(r.ok && r.value.avatar === v, `${v} accepted`);
  }
  for (const v of ["", "00", "21", "1", 7, "07 ", "../01", "https://example.com/a.webp", {}, ["07"], true]) {
    assert.ok(!isConnectorAvatar(v), `${JSON.stringify(v)} not in the list`);
    assert.deepEqual(parseConnectorPatch({ name: "ok", avatar: v }), { ok: false, error: "invalid_body", fields: ["avatar"] }, `${JSON.stringify(v)} refused`);
  }
  const other = parseConnectorPatch({ name: "ok" });
  assert.ok(other.ok && !("avatar" in other.value), "omitted = kept");
  const create = { name: "ok", url: "https://example.com/a", mode: "lead" };
  assert.ok(parseConnectorCreate(create).ok, "presence: the create body is valid without one");
  assert.deepEqual(parseConnectorCreate({ ...create, avatar: "07" }), { ok: false, error: "invalid_body", fields: ["avatar"] }, "the create takes none");
  console.log("  ✓ validation: a listed id or null; anything else refused");

  // ── 3. The editor ───────────────────────────────────────────────────────
  {
    const sent: unknown[] = [];
    const ed = createConnectorEditor({
      connector: conn({ avatar: "07" }),
      writable: true,
      fetchImpl: async (_u, init) => {
        sent.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ connector: null, page: null }), { status: 200, headers: { "Content-Type": "application/json" } });
      },
    });
    assert.equal(ed.get().draft.avatar, "07");
    ed.setAvatar("07");
    assert.equal(ed.get().dirty, false, "the same picture = nothing to save");
    ed.setName("autre");
    await ed.save();
    ed.setAvatar("12");
    assert.equal(ed.get().dirty, true);
    await ed.save();
    assert.equal(ed.get().dirty, false, "saved = the new base");
    ed.setAvatar(null);
    await ed.save();
    assert.deepEqual(sent, [{ name: "autre" }, { avatar: "12" }, { avatar: null }]);
  }
  console.log("  ✓ editor: only a change is sent; null clears; a name save carries no avatar");

  // ── 4. The read, and the call path ──────────────────────────────────────
  const row: ConnectorRowPick = {
    id: "x", name: "n", mode: "lead", enabled: true, secretSet: true, lastTestAt: null, lastTestOk: null, phoneNumber: null, phoneLabel: null, setupIssue: null, deleteReleasesNumber: false,
  };
  assert.equal(connectorRowView({ ...row, avatar: "07" }, null).avatar, "07");
  for (const avatar of [null, undefined, "99"]) assert.ok(!("avatar" in connectorRowView({ ...row, avatar }, null)), `${avatar} → absent`);
  assert.ok((CONNECTOR_ROUTE_COLUMNS as readonly string[]).includes("url"), "presence");
  assert.ok(!(CONNECTOR_ROUTE_COLUMNS as readonly string[]).includes("avatar"), "never a call-path column");
  console.log("  ✓ read: absent when none; never a call-path column");

  // ── 5. The pages ────────────────────────────────────────────────────────
  const IMG = /<img[^>]*\/vox\/avatars\/[^>]*>/g;
  for (const l of VOX_LOCALES) {
    const A = VOX_MESSAGES[l].Vox.account.agent.avatar;
    assert.equal(A.alt, "Avatar {n}", `${l}: the alt text is the number only`);
    const editor = (over: Partial<ConnectorView>, write = true) =>
      wrap(l, h(AgentEditor, { locale: l, timeZone: TZ, agent: voxAgentOf(conn(over)), write, lastCallText: null, lastTestText: null, savedUrl: null, voiceChoice: null }));
    const list = (over: Partial<ConnectorView>) => wrap(l, h(AgentList, { view: voxAgentsView(pageOf([conn(over)]), { write: true }), locale: l, timeZone: TZ }));
    const calls = (over: Partial<ConnectorView>, toNumber = "+33100000000") => {
      const item = { id: "c1", createdAt: "2026-11-24T10:00:00.000Z", fromNumber: null, toNumber, contactName: null, durationSeconds: 5, responseSummary: null } as unknown as CallListItem;
      const data = { items: [item], nextCursor: null, figures: { callsReceived: 1 } } as unknown as CallListResponse;
      const view = voxAgentsView(pageOf([conn(over)]), { write: true });
      return wrap(l, h(CallLog, { data, locale: l, days: 30, paged: false, names: agentNamesByNumber(view, l), timeZone: TZ, t: voxCallsT(l) }));
    };
    for (const [what, html, px] of [["agent page", editor({ avatar: "07" }), 128], ["list", list({ avatar: "07" }), 64], ["calls", calls({ avatar: "07" }), 40]] as const) {
      const imgs = html.match(IMG) ?? [];
      // ONE picture: the closed picker holds none of its twenty.
      assert.equal(imgs.length, 1, `${l} ${what}: one picture`);
      assert.ok(imgs[0].includes('src="/vox/avatars/avatar-07.webp"') && imgs[0].includes('alt="Avatar 7"') && imgs[0].includes(`width="${px}"`), `${l} ${what}: ${imgs[0]}`);
      assert.ok(!html.includes('data-agent-avatar="none"'), `${l} ${what}: no initial beside it`);
    }
    for (const [what, html] of [["agent page", editor({})], ["list", list({})], ["calls", calls({})]] as const) {
      assert.equal(html.match(IMG), null, `${l} ${what}: none stored → no picture`);
      assert.match(html, /<span class="vx-avatar[^"]*" aria-hidden="true" data-agent-avatar="none">É<\/span>/, `${l} ${what}: the initial`);
    }
    assert.ok(!calls({ avatar: "07" }, "+33100000009").includes("data-agent-avatar"), `${l}: a row that names no agent has none`);
    // The picker's button: « Changer d'avatar » once one is chosen, « Choisir un avatar » when none is.
    const label = (html: string) => (/data-avatar-open=""[^>]*>.*?<span data-avatar-label="">(.*?)<\/span><\/button>/.exec(html)?.[1] ?? "").replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");
    assert.deepEqual([label(editor({})), label(editor({ avatar: "07" }))], l === "fr" ? ["Choisir un avatar", "Changer d'avatar"] : ["Choose an avatar", "Change avatar"], `${l}: the picker's button`);
    const closed = editor({ avatar: "07" }, false);
    assert.ok(!closed.includes("data-avatar-open") && closed.includes('data-agent-avatar="07"'), `${l}: write off → the picture, no button`);
  }
  // The menu: each agent's picture, or its initial; decorative there (the name is beside it).
  for (const l of VOX_LOCALES) {
    const agents = voxShellAgents(l, pageOf([conn({ avatar: "07" }), conn({ id: "00000000-0000-4000-8000-000000000002" })]));
    assert.deepEqual(agents.map((a) => a.avatar), ["07", undefined], `${l}: the stored one, absent when none`);
    const face = (avatar?: string) => renderToStaticMarkup(h(AgentAvatar, { avatar, name: "Élan", alt: () => "", size: "rail" }));
    assert.match(face("07"), /<img class="vx-avatar vx-avatar--rail" src="\/vox\/avatars\/avatar-07\.webp" width="32" height="32" alt=""/);
    assert.match(face(), /^<span class="vx-avatar vx-avatar--rail" aria-hidden="true" data-agent-avatar="none">É<\/span>$/);
  }
  // Every size named in the code has its CSS box, at the same width from 900 px up.
  const css = readFileSync(path.join(process.cwd(), "app/vox-site/vox.css"), "utf8");
  for (const [size, px] of Object.entries(AVATAR_PX)) {
    const widths = [...css.matchAll(new RegExp(`\\.vx-avatar--${size} \\{\\s*width: (\\d+)px;\\s*height: \\1px;`, "g"))].map((m) => Number(m[1]));
    assert.equal(widths.at(-1), px, `${size}: ${widths.join(", ")}`);
  }
  console.log("  ✓ menu: the picture or the initial, silent; the sizes agree with the sheet");
  console.log("  ✓ pages: the picture or the initial; alt = the number; nothing loaded by the closed picker");
  console.log("vox-agent-avatars: all passed");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
