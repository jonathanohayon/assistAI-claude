// Admin tenant view: one line under the voice control when the account has a
// live agent with its own voice; absent otherwise, and never on the tenant's
// own dashboard. Mock data only. No DB: the helper runs on an injected query,
// and the real query is checked on its compiled SQL (nothing is executed).
// Run with:  npx tsx scripts/tests/admin-own-voice-line.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { OwnVoiceAgentsNote, showOwnVoiceAgentsNote } from "../../components/bricks/voice/OwnVoiceAgentsNote";
import { accountHasOwnVoiceAgents, ownVoiceAgentsSelect } from "../../lib/connectors/pinned-engines";

// The db proxy reads this URL on first use (not at import); postgres()
// connects lazily, so building and compiling a query never opens a connection.
process.env.DATABASE_URL ??= "postgres://mock:mock@127.0.0.1:1/mock";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const messages = (l: string) => JSON.parse(read(`messages/${l}.json`));


const LINE = {
  fr: "Les agents qui ont leur propre voix ne suivent pas ce changement.",
  en: "Agents that have their own voice do not follow this change.",
  he: "סוכנים עם קול משלהם אינם מושפעים מהשינוי הזה.",
} as const;

// Mock connector rows; the fake query applies the same filter as the SQL below.
type Row = { userId: string; deletedAt: Date | null; voiceConfig: unknown };
const fakeQuery = (rows: Row[]) => async (userId: string) =>
  rows.filter((r) => r.userId === userId && r.deletedAt === null && r.voiceConfig !== null).slice(0, 1);
const USER = "00000000-0000-4000-8000-000000000001";
const OWN_VOICE = { version: 1, voiceId: "mock" };

const Intl = NextIntlClientProvider as unknown as ComponentType<{ locale: string; messages: unknown; timeZone?: string; children?: ReactNode }>;
const render = (locale: keyof typeof LINE, show: boolean) =>
  renderToStaticMarkup(createElement(Intl, { locale, messages: messages(locale), timeZone: "UTC" }, createElement(OwnVoiceAgentsNote, { show })));
const adminView = (hasOwnVoiceAgents: boolean) => showOwnVoiceAgentsNote({ isAdmin: true, asUserId: USER, hasOwnVoiceAgents });

async function main() {
  // 1. The query: one row at most, this account, live connectors with their own voice.
  {
    const { sql, params } = ownVoiceAgentsSelect(USER).toSQL();
    assert.match(sql, /"connectors"\."user_id" = \$1/);
    assert.match(sql, /"connectors"\."deleted_at" is null/, "a deleted agent never counts");
    assert.match(sql, /"connectors"\."voice_config" is not null/, "an agent on the account's voice never counts");
    assert.match(sql, /limit \$2/);
    assert.deepEqual(params, [USER, 1]);
  }

  // 2. No own-voice agent: absent.
  for (const rows of [[], [{ userId: USER, deletedAt: null, voiceConfig: null }]] as Row[][]) {
    const has = await accountHasOwnVoiceAgents(USER, fakeQuery(rows));
    assert.equal(has, false);
    assert.equal(adminView(has), false);
    assert.equal(render("fr", adminView(has)), "", "no own-voice agent: no line");
  }

  // 3. One live agent with its own voice: shown (admin view).
  {
    const has = await accountHasOwnVoiceAgents(USER, fakeQuery([{ userId: USER, deletedAt: null, voiceConfig: OWN_VOICE }]));
    assert.equal(has, true);
    assert.equal(adminView(has), true);
    const html = render("fr", adminView(has));
    assert.ok(html.includes(LINE.fr), "the FR line renders");
    assert.match(html, /role="note"/);
  }

  // 4. A DELETED agent with its own voice: absent.
  {
    const has = await accountHasOwnVoiceAgents(USER, fakeQuery([{ userId: USER, deletedAt: new Date("2026-12-01T00:00:00Z"), voiceConfig: OWN_VOICE }]));
    assert.equal(has, false);
    assert.equal(render("fr", adminView(has)), "", "a deleted own-voice agent: no line");
  }

  // Another account's agent never counts.
  assert.equal(await accountHasOwnVoiceAgents(USER, fakeQuery([{ userId: "other", deletedAt: null, voiceConfig: OWN_VOICE }])), false);

  // 5. A tenant viewing their own dashboard: absent, even with an own-voice agent
  // and even when that viewer is an admin on their own account (no asUserId).
  assert.equal(showOwnVoiceAgentsNote({ isAdmin: false, asUserId: null, hasOwnVoiceAgents: true }), false);
  assert.equal(showOwnVoiceAgentsNote({ isAdmin: true, asUserId: null, hasOwnVoiceAgents: true }), false);
  assert.equal(showOwnVoiceAgentsNote({ isAdmin: true, asUserId: undefined, hasOwnVoiceAgents: true }), false);
  assert.equal(showOwnVoiceAgentsNote({ isAdmin: false, asUserId: USER, hasOwnVoiceAgents: true }), false);
  assert.equal(render("fr", showOwnVoiceAgentsNote({ isAdmin: false, asUserId: null, hasOwnVoiceAgents: true })), "");
  // …and the tenant pages never compute nor pass the fact; only the admin page does.
  for (const f of ["app/[locale]/dashboard/config/config-page.tsx", "app/[locale]/dashboard-preview/page.tsx"]) {
    const src = read(f);
    assert.doesNotMatch(src, /hasOwnVoiceAgents|accountHasOwnVoiceAgents/, `${f}: the tenant page never passes the own-voice fact`);
  }
  {
    const admin = read("app/admin/users/[userId]/admin-config-page.tsx");
    assert.match(admin, /accountHasOwnVoiceAgents\(userId\)/);
    assert.match(admin, /hasOwnVoiceAgents=\{hasOwnVoiceAgents\}/);
    assert.match(read("app/[locale]/dashboard/config-form.tsx"), /hasOwnVoiceAgents=\{hasOwnVoiceAgents\}/, "the form forwards it to the voice brick");
    // The voice tile is the reception voice module (VoiceBrick before the follow-up PR): it draws the line.
    assert.match(read("components/bricks/voice/ReceptionVoiceModule.tsx"), /<OwnVoiceAgentsNote show=\{showOwnVoiceAgentsNote\(\{ isAdmin, asUserId, hasOwnVoiceAgents \}\)\} \/>/);
  }

  // 6. Every locale renders its line (the admin console itself is FR-only; HE proves the copy).
  for (const locale of ["fr", "en", "he"] as const) {
    const html = render(locale, true);
    assert.ok(html.includes(LINE[locale]), `${locale}: the line renders`);
    assert.doesNotMatch(html, /VoiceBrick\.ownVoiceAgentsNote/, `${locale}: no missing-key fallback`);
    assert.doesNotMatch(LINE[locale], /Tamara|תמרה/, "no brand word");
  }

  console.log("admin-own-voice-line: all checks passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
