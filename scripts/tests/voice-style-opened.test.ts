// The style switch (lib/voice/style-opened.ts, lib/voice/style-opened-policy.ts,
// app/admin/voice-style-opened-form.tsx), without a database: every stored
// state → the resolved set (fail-closed), the route body parser, the
// unreadable alert's state machine at FIXED instants (one alert at the
// transition, one daily reminder, one « readable again », quiet hours, flapping,
// a restart), styleControls fed getStyleOpened(), the admin-only event, and
// the admin form's last-flip text. The route, the DB state and « close never
// erases » run in scripts/voice-style-opened-db.sh.
// Instants are UTC epoch values; quiet hours are computed in Asia/Jerusalem
// whatever the process zone. Run under TZ=Asia/Jerusalem AND TZ=UTC:
//   TZ=UTC npx tsx scripts/tests/voice-style-opened.test.ts
// Mock data only; nothing is sent.

import assert from "node:assert/strict";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { styleControls } from "tamara-voice/ui-core/voice-style";

// No database and no provider credentials in this process: nothing can be sent.
delete process.env.DATABASE_URL;
for (const k of Object.keys(process.env)) {
  if (/^(RESEND|TWILIO|WHATSAPP|ADMIN_ALERT)/.test(k)) delete process.env[k];
}

async function main() {
  const mod = await import("../../lib/voice/style-opened");
  const policy = await import("../../lib/voice/style-opened-policy");
  const { isAdminOnlyEvent } = await import("../../lib/engine-visibility");
  const { SETTING_KEYS } = await import("../../lib/settings");
  const { VoiceStyleOpenedForm, lastFlipText } = await import("../../app/admin/voice-style-opened-form");
  type AlertArgs = Parameters<typeof import("../../lib/alerts").alertAdmins>[0];
  type State = import("../../lib/voice/style-opened").StyleOpenedUnreadableState;
  type Pending = import("../../lib/voice/style-opened").StyleOpenedPending;

  assert.equal(SETTING_KEYS.STYLE_OPENED, "voice_style_opened_v1");

  // ── Each stored state → the resolved set ────────────────────────────────
  const quiet = (fn: () => Promise<void>) => async () => {
    const e = console.error;
    console.error = () => {};
    try {
      await fn();
    } finally {
      console.error = e;
    }
  };
  // A sink that must stay silent: these reads have no alert state to touch.
  const noAlert = async () => {
    throw new Error("no alert expected");
  };
  const memStore = <T>() => {
    let v: T | null = null;
    return {
      read: async () => v,
      write: async (x: T) => void (v = x),
      clear: async () => void (v = null),
      get: () => v,
      set: (x: T | null) => void (v = x),
    };
  };
  const resolveOnce = (setting: string | null) =>
    mod.getStyleOpened({
      read: async () => ({ setting, state: null }),
      alert: async () => false,
      store: memStore<State>(),
      pending: memStore<Pending>(),
      now: () => Date.UTC(2026, 11, 7, 10, 0),
    });
  const cases: Array<[string, string | null, unknown]> = [
    ["absent", null, {}],
    ["{}", "{}", {}],
    ["one engine one key", JSON.stringify({ openai: ["warmth"] }), { openai: ["warmth"] }],
    ["both keys (reordered + duplicated → canonical)", JSON.stringify({ gemini: ["emotion", "warmth", "emotion"] }), { gemini: ["warmth", "emotion"] }],
    ["every engine", JSON.stringify({ xai: ["emotion"], openai: ["warmth", "emotion"], gemini: ["warmth"] }), { openai: ["warmth", "emotion"], gemini: ["warmth"], xai: ["emotion"] }],
    ["unknown engine dropped", JSON.stringify({ mistral: ["warmth"], openai: ["emotion"] }), { openai: ["emotion"] }],
    ["unknown key dropped (speed is never gated)", JSON.stringify({ openai: ["warmth", "speed", "pitch", 3] }), { openai: ["warmth"] }],
    ["an engine with nothing left is omitted", JSON.stringify({ openai: [], xai: ["loud"] }), {}],
    ["corrupt JSON", "{openai:", {}],
    ["empty string", "", {}],
    ["an array (normaliser throws)", JSON.stringify(["openai"]), {}],
    ["a known engine that is not a list (normaliser throws)", JSON.stringify({ openai: "warmth" }), {}],
    ["null JSON", "null", {}],
  ];
  for (const [name, raw, want] of cases) assert.deepEqual(await resolveOnce(raw), want, name);
  await quiet(async () => {
    assert.deepEqual(
      await mod.getStyleOpened({
        read: async () => {
          throw new Error("db down");
        },
        alert: noAlert,
      }),
      {},
      "DB throw → {}",
    );
  })();
  assert.equal(mod.resolveStyleOpened("{openai:").ok, false);
  assert.equal(mod.resolveStyleOpened(JSON.stringify({ mistral: ["x"] })).ok, true, "unknown engines are readable (dropped)");
  console.log("ok: every stored state → the resolved set (fail-closed)");

  // ── The route body parser (same engines / keys as the normaliser) ────────
  assert.deepEqual(policy.parseStyleFlip({ engine: "openai", key: "warmth", open: true }), {
    ok: true,
    value: { engine: "openai", key: "warmth", open: true },
  });
  for (const [body, fields] of [
    [{ engine: "mistral", key: "warmth", open: true }, ["engine"]],
    [{ engine: "openai", key: "speed", open: true }, ["key"]],
    [{ engine: "openai", key: "warmth", open: "yes" }, ["open"]],
    [{ engine: "openai", key: "warmth", open: true, extra: 1 }, ["extra"]],
    [null, ["engine", "key", "open"]],
    [["openai"], ["engine", "key", "open"]],
  ] as Array<[unknown, string[]]>) {
    assert.deepEqual(policy.parseStyleFlip(body), { ok: false, fields }, JSON.stringify(body));
  }
  assert.deepEqual(policy.withStyleOpened({ openai: ["emotion"] }, "openai", "warmth", true), { openai: ["warmth", "emotion"] });
  assert.deepEqual(policy.withStyleOpened({ openai: ["warmth"] }, "openai", "warmth", false), {});
  console.log("ok: the flip body parser and the canonical set");

  // ── The unreadable alert, state-based, at FIXED instants ─────────────────
  const MIN = 60_000;
  const H = 60 * MIN;
  const sent: AlertArgs[] = [];
  // A mock ledger with alertAdmins' semantics: one send per key per dedupMs
  // (critical always; info/warning wait outside quiet hours like the real one).
  const ledger = new Map<string, number>();
  const { shouldDeliver } = await import("../../lib/monitoring-rules");
  const alertAt = (now: number) => async (a: AlertArgs) => {
    if (!shouldDeliver(a.severity ?? "critical", new Date(now))) return false;
    const last = ledger.get(a.key);
    if (last !== undefined && now - last < a.dedupMs) return false;
    ledger.set(a.key, now);
    sent.push(a);
    return true;
  };
  // The "database": these two rows outlive any module instance (a restart).
  const state = memStore<State>();
  const pending = memStore<Pending>();
  let setting: string | null = null;
  const CORRUPT = "{not json";
  const GOOD = JSON.stringify({ openai: ["warmth"] });
  const read = async () => {
    const s = state.get();
    return { setting, state: s ? JSON.stringify(s) : null };
  };
  const request = (now: number) => mod.getStyleOpened({ read, alert: alertAt(now), now: () => now, store: state, pending });
  const tick = (now: number) => mod.deliverStyleOpenedPendingRecovery(now, { alert: alertAt(now), pending });
  const reset = () => {
    sent.length = 0;
    ledger.clear();
    state.set(null);
    pending.set(null);
    setting = null;
  };
  const subjects = () => sent.map((a) => a.subject);

  // 24 h of corruption, a request every minute → exactly 1 alert + 1 reminder
  // (the UTC day mark is 02:00 Israel, quiet hours: the reminder goes out with
  // the first request after 07:00 Israel).
  {
    reset();
    setting = CORRUPT;
    const T0 = Date.UTC(2026, 11, 7, 9, 31); // 11:31 Israel
    for (let i = 0; i < 24 * 60; i++) assert.deepEqual(await request(T0 + i * MIN), {}, "unreadable → nothing opened");
    assert.deepEqual(subjects(), [
      "voice style switch unreadable",
      "voice style switch still unreadable since 2026-12-07 09:31 UTC",
    ]);
    assert.equal(sent[0]!.severity, "warning", "a closed style never breaks a call: warning, not critical");
    assert.equal(sent[1]!.severity, "warning");
    assert.equal(sent[0]!.key, "voice_style_opened_unreadable:2026-12-07T09");
    assert.equal(sent[1]!.key, "voice_style_opened_unreadable_reminder:2026-12-08");
    assert.equal(ledger.get("voice_style_opened_unreadable_reminder:2026-12-08"), Date.UTC(2026, 11, 8, 5, 0), "the reminder at the first request after 07:00 Israel on the new UTC day");
    assert.equal(state.get()?.unreadableSince, T0);
    assert.equal(state.get()?.lastReminderDay, "2026-12-08");
    assert.ok(!JSON.stringify(sent).includes(CORRUPT), "the alert never quotes the stored value");

    // Recovery (11:31 Israel) → exactly 1 « readable again », then nothing.
    setting = GOOD;
    const R = Date.UTC(2026, 11, 8, 9, 31);
    for (let i = 0; i < 120; i++) assert.deepEqual(await request(R + i * MIN), { openai: ["warmth"] });
    assert.equal(sent.length, 3);
    assert.equal(sent[2]!.subject, "voice style switch readable again");
    assert.equal(sent[2]!.severity, "info");
    assert.ok(sent[2]!.body.includes("unreadable since: 2026-12-07 09:31 UTC"));
    assert.equal(state.get(), null, "the state is cleared");
    assert.equal(pending.get(), null);
  }
  console.log("ok: 24 h of corruption, a request a minute → 1 alert + 1 reminder; recovery → exactly 1");

  // A readable setting with no state never alerts (the healthy path).
  {
    reset();
    setting = GOOD;
    for (let i = 0; i < 60; i++) await request(Date.UTC(2026, 11, 7, 10, 0) + i * MIN);
    setting = null;
    for (let i = 0; i < 60; i++) await request(Date.UTC(2026, 11, 7, 12, 0) + i * MIN);
    assert.equal(sent.length, 0);
  }
  console.log("ok: readable (stored or absent) → no alert ever");

  // Concurrent requests at the transition → one alert.
  {
    reset();
    setting = CORRUPT;
    const T = Date.UTC(2026, 11, 7, 9, 31);
    await Promise.all(Array.from({ length: 10 }, () => request(T)));
    assert.equal(sent.length, 1);
  }
  console.log("ok: ten concurrent requests at the transition → one alert");

  // Flapping (#570's semantics): transition and recovery keep a UTC-hour
  // ledger key, so flapping every minute inside one hour = ONE « unreadable »
  // + ONE « readable again »; the next hour, one more of each.
  {
    reset();
    const F0 = Date.UTC(2026, 11, 7, 10, 0); // 12:00 Israel
    for (let i = 0; i < 60; i++) {
      setting = i % 2 === 0 ? CORRUPT : GOOD;
      await request(F0 + i * MIN);
    }
    assert.deepEqual(subjects(), ["voice style switch unreadable", "voice style switch readable again"]);
    for (let i = 60; i < 120; i++) {
      setting = i % 2 === 0 ? CORRUPT : GOOD;
      await request(F0 + i * MIN);
    }
    assert.deepEqual(subjects(), [
      "voice style switch unreadable",
      "voice style switch readable again",
      "voice style switch unreadable",
      "voice style switch readable again",
    ]);
  }
  console.log("ok: flapping → one of each per UTC hour");

  // A restart (a fresh module instance; the state rows outlive it) → no new
  // alert, only the next day's reminder.
  {
    reset();
    setting = CORRUPT;
    const T = Date.UTC(2026, 11, 7, 9, 31);
    await request(T);
    for (const k of Object.keys(require.cache)) if (k.includes("style-opened")) delete require.cache[k];
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh module instance (a restart) needs the CJS cache
    const fresh = require("../../lib/voice/style-opened") as typeof mod;
    assert.notEqual(fresh.getStyleOpened, mod.getStyleOpened, "a new module instance");
    const freshRequest = (now: number) => fresh.getStyleOpened({ read, alert: alertAt(now), now: () => now, store: state, pending });
    await freshRequest(T + 2 * H);
    await freshRequest(T + 14 * H);
    assert.equal(sent.length, 1);
    await freshRequest(Date.UTC(2026, 11, 8, 0, 5)); // 02:05 Israel: quiet, held
    assert.equal(sent.length, 1);
    await freshRequest(Date.UTC(2026, 11, 8, 5, 5));
    assert.equal(sent.length, 2);
    assert.equal(sent[1]!.subject, "voice style switch still unreadable since 2026-12-07 09:31 UTC");
  }
  console.log("ok: a restart between requests → no new alert, only the next day's reminder");

  // Quiet hours (23:00–07:00 Israel; December = UTC+2): the warnings wait for
  // the first request after 07:00; the « readable again » waits for the first
  // monitor tick outside them.
  const ISR_2200_EVE = Date.UTC(2026, 11, 6, 20, 0);
  const ISR_0200 = Date.UTC(2026, 11, 7, 0, 0);
  const ISR_0300 = Date.UTC(2026, 11, 7, 1, 0);
  const ISR_0655 = Date.UTC(2026, 11, 7, 4, 55);
  const ISR_0700 = Date.UTC(2026, 11, 7, 5, 0);
  {
    reset();
    setting = CORRUPT;
    await request(ISR_2200_EVE);
    setting = GOOD;
    assert.deepEqual(await request(ISR_0200), { openai: ["warmth"] });
    assert.equal(sent.length, 1, "nothing sent in quiet hours");
    assert.equal(state.get(), null, "the state clears at once");
    assert.equal(pending.get()?.recoveredAt, ISR_0200);
    assert.equal(await tick(ISR_0200 + 5 * MIN), 0, "a quiet-hours tick holds it");
    assert.equal(await tick(ISR_0655), 0);
    assert.equal(await tick(ISR_0700), 1);
    assert.equal(sent.at(-1)!.subject, "voice style switch readable again");
    assert.ok(sent.at(-1)!.body.includes("readable again at: 2026-12-07 00:00 UTC"));
    assert.equal(pending.get(), null);
    assert.equal(await tick(ISR_0700 + 5 * MIN), 0, "the next tick sends nothing");
    assert.equal(sent.length, 2);
  }
  {
    reset();
    setting = CORRUPT;
    await request(ISR_2200_EVE);
    setting = GOOD;
    await request(ISR_0200);
    setting = CORRUPT;
    await request(ISR_0300);
    assert.equal(sent.length, 1, "a night-time transition: nothing sent yet");
    assert.equal(state.get()?.announced, false);
    assert.equal(state.get()?.unreadableSince, ISR_0300, "its real start kept");
    assert.equal(pending.get(), null, "the pending « readable again » is dropped");
    assert.equal(await tick(ISR_0700), 0);
    for (let i = 0; i < 30; i++) await request(ISR_0300 + i * MIN);
    assert.equal(sent.length, 1, "still quiet hours");
    await request(ISR_0700 + 2 * MIN);
    await request(ISR_0700 + 3 * MIN);
    assert.deepEqual(subjects(), ["voice style switch unreadable", "voice style switch unreadable"], "announced once, after 07:00");
    assert.ok(sent[1]!.body.includes("unreadable since: 2026-12-07 01:00 UTC"));
    assert.equal(state.get()?.announced, true);
  }
  {
    // A night-time transition that recovers before 07:00: never announced, nothing to say.
    reset();
    setting = CORRUPT;
    await request(ISR_0200);
    setting = GOOD;
    await request(ISR_0300);
    assert.equal(state.get(), null);
    assert.equal(pending.get(), null);
    assert.equal(await tick(ISR_0700), 0);
    await request(ISR_0700 + MIN);
    assert.equal(sent.length, 0, "never announced → no « readable again » either");
  }
  console.log("ok: quiet hours — warnings and « readable again » wait for 07:00; a new transition drops the pending one; an unannounced one recovers silently");

  // A state write failure: logged, never a throw; the ledger still bounds it to one per UTC hour.
  await quiet(async () => {
    reset();
    setting = CORRUPT;
    const broken = {
      read: async () => null,
      write: async () => {
        throw new Error("write failed");
      },
      clear: async () => undefined,
    };
    const T = Date.UTC(2026, 11, 7, 9, 31);
    for (let i = 0; i < 60; i++) {
      const now = T + i * MIN;
      assert.deepEqual(
        await mod.getStyleOpened({ read: async () => ({ setting, state: null }), alert: alertAt(now), now: () => now, store: broken, pending }),
        {},
      );
    }
    assert.equal(sent.length, 2, "09:xx and 10:xx: one per UTC hour");
    // The alert sink throwing never fails the read.
    assert.deepEqual(
      await mod.getStyleOpened({
        read: async () => ({ setting: CORRUPT, state: null }),
        alert: async () => {
          throw new Error("sink down");
        },
        store: memStore<State>(),
        pending: memStore<Pending>(),
      }),
      {},
    );
    assert.deepEqual(
      await mod.getStyleOpened({
        read: async () => ({ setting: GOOD, state: JSON.stringify({ unreadableSince: 1, lastAlertAt: 1, lastReminderDay: null }) }),
        alert: async () => {
          throw new Error("sink down");
        },
        store: memStore<State>(),
        pending: memStore<Pending>(),
        now: () => Date.UTC(2026, 11, 7, 10, 0),
      }),
      { openai: ["warmth"] },
    );
  })();
  console.log("ok: a state write or an alert sink failing never throws");

  // ── styleControls fed getStyleOpened(): warmth only after opening that engine ──
  {
    const tenantKeys = async (engine: string, stored: string | null) =>
      styleControls(engine, "tenant", await resolveOnce(stored)).map((c) => c.key);
    // Voice v2 (tamara-voice 0.6.0): the speed control on every engine; warmth / emotion follow the opened gate.
    assert.deepEqual(await tenantKeys("openai", null), ["speed"]);
    assert.deepEqual(await tenantKeys("gemini", null), ["speed"]);
    const opened = JSON.stringify({ gemini: ["warmth"] });
    assert.deepEqual(await tenantKeys("gemini", opened), ["speed", "warmth"], "gemini warmth opened");
    assert.deepEqual(await tenantKeys("openai", opened), ["speed"], "openai still closed");
    assert.deepEqual(await tenantKeys("xai", opened), ["speed"], "xai still closed");
    assert.deepEqual(await tenantKeys("gemini", CORRUPT), ["speed"], "unreadable → closed");
    // An admin always sees them, inTest until opened.
    const admin = styleControls("gemini", "admin", await resolveOnce(opened)).map((c) => [c.key, c.inTest]);
    assert.deepEqual(admin, [
      ["speed", false],
      ["warmth", false],
      ["emotion", true],
    ]);
  }
  console.log("ok: styleControls(engine, 'tenant', getStyleOpened()) shows warmth only once that engine is opened");

  // ── The audit event is admin-only ────────────────────────────────────────
  assert.equal(mod.STYLE_OPENED_EVENT, "voice_style_opened_changed");
  assert.equal(isAdminOnlyEvent("voice_style_opened_changed"), true);
  assert.equal(isAdminOnlyEvent("voice_style_anything_new"), true, "the whole family");
  console.log("ok: voice_style_opened_changed is admin-only (prefix voice_style_)");

  // ── The admin form: the boxes and each one's last flip (who / when) ──────
  {
    const AT = "2026-12-07T12:03:00.000Z"; // 14:03 Israel
    assert.equal(lastFlipText(null), "jamais");
    assert.equal(
      lastFlipText({ at: AT, adminId: "admin-1", adminEmail: "admin@example.com", to: "open" }),
      "ouvert le 07/12/2026 14:03 par admin@example.com",
    );
    assert.equal(
      lastFlipText({ at: AT, adminId: "admin-1", adminEmail: null, to: "closed" }),
      "fermé le 07/12/2026 14:03 par admin-1",
      "a deleted admin account → its id",
    );
    const flips: Record<string, unknown> = {};
    for (const e of policy.STYLE_OPENED_ENGINES) for (const k of policy.STYLE_OPENED_KEYS) flips[policy.styleFlipSlot(e, k)] = null;
    flips["openai:warmth"] = { at: AT, adminId: "admin-1", adminEmail: "admin@example.com", to: "open" };
    const html = renderToStaticMarkup(
      createElement(VoiceStyleOpenedForm, {
        initialOpened: { openai: ["warmth"] },
        initialLastFlips: flips as never,
        currentAdmin: { id: "admin-1", email: "admin@example.com" },
      }),
    );
    assert.equal((html.match(/ouvert aux clients/g) ?? []).length, 6, "two boxes per engine");
    for (const label of ["Chaleur", "Expressivité", "OpenAI", "Gemini", "xAI (Grok)"]) assert.ok(html.includes(label), label);
    const box = (slot: string) => html.match(new RegExp(`<input[^>]*data-slot="${slot}"[^>]*>`))?.[0] ?? "";
    assert.match(html.replace(/<!-- -->/g, ""), /Dernier changement : ouvert le 07\/12\/2026 14:03 par admin@example\.com/);
    assert.ok(/checked=""/.test(box("openai:warmth")), "openai warmth checked");
    for (const slot of ["openai:emotion", "gemini:warmth", "gemini:emotion", "xai:warmth", "xai:emotion"]) {
      assert.ok(!/checked=""/.test(box(slot)), `${slot} unchecked`);
      assert.ok(html.replace(/<!-- -->/g, "").includes(`data-last-flip="${slot}">Dernier changement : jamais<`), `${slot} jamais`);
    }
  }
  console.log("ok: the admin form renders the last flip (who / when) and « jamais »");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
