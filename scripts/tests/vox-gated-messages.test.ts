// Issue #692: a gated feature's strings must not reach the client while its
// gate is off. The voice row's copy (Vox.tryAgent.voice) is picked into the
// client messages only with `voiceTry` on (components/vox/client-messages.ts
// VOX_GATED / withoutGated); the layout always ships it off, the home nests a
// gate-on provider around the try card when its ONE computed `voiceTry` is on.
//   1. the pick: gate off → no key under Vox.tryAgent.voice; gate on → the
//      namespace equals messages/vox/<l>.json exactly; every other namespace
//      equal in both cases; gate on = the pre-#692 pick, byte for byte;
//      mutants (always including, dropping another namespace) are RED;
//   2. withoutGated: only the dropped path is copied, gate on returns the input;
//   3. the page: env off → no provider, the layout's messages hold no voice
//      key; env on → one nested provider whose messages are the pre-#692 public
//      scope byte for byte, and the row renders every string (no raw key);
//   4. the response check (scripts/check-gated-messages.mjs) on PLANTED
//      payloads: gate-off messages pass "off", gate-on messages fail "off" and
//      pass "on", no presence string fails; the sensors are distinctive; a
//      blinded sensor fails the canary.
// Mock data only, no DB, no app. Run with:  npx tsx scripts/tests/vox-gated-messages.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import VoxRootLayout from "../../app/vox-site/[locale]/layout";
import HomePage from "../../app/vox-site/[locale]/page";
import { VOX_CLIENT_SCOPES, VOX_GATED, voxClientMessages, withoutGated, type VoxClientGates, type VoxClientMessages, type VoxClientScope } from "../../components/vox/client-messages";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { VoiceTryView } from "../../components/vox/VoiceTry";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { SITE_HEADER } from "../../lib/site-from-headers";
import * as check from "../check-gated-messages.mjs";
import { setRequestHeaders } from "./lib/site-render-harness";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const params = (locale: string) => Promise.resolve({ locale });
const ROUTER = {
  push() {},
  replace() {},
  refresh() {},
  back() {},
  forward() {},
  prefetch() {},
};
type AnyObj = Record<string, unknown>;
/** The source the app ships, read from disk (not through the module under test). */
const source = (l: VoxLocale) => JSON.parse(readFileSync(path.join(ROOT, "messages", "vox", `${l}.json`), "utf8")) as { Vox: AnyObj };
/** The pre-#692 pick, rebuilt from the source: the scope's namespaces, whole. */
const before = (l: VoxLocale, scope: VoxClientScope) => ({
  Vox: Object.fromEntries(VOX_CLIENT_SCOPES[scope].map((ns) => [ns, source(l).Vox[ns]])),
});
const leaves = (o: unknown): string[] => (typeof o === "string" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(leaves) : []);
const ok = (name: string) => console.log(`  ✓ ${name}`);

type Pick = (l: VoxLocale, scope: VoxClientScope, gates?: VoxClientGates) => VoxClientMessages;
/** The pick's rules; returns the broken ones (empty = all hold). */
function pickProblems(pick: Pick): string[] {
  const out: string[] = [];
  for (const l of VOX_LOCALES) {
    const src = source(l);
    // The voice sentences no other namespace also holds (a shared sentence, e.g. the account's mic
    // wording, is that namespace's copy, not a leak).
    const elsewhere = leaves({
      ...src.Vox,
      tryAgent: { ...(src.Vox.tryAgent as AnyObj), voice: {} },
    });
    const voiceLeaves = leaves((src.Vox.tryAgent as AnyObj).voice).filter((s) => s.length >= 24 && !elsewhere.some((e) => e.includes(s)));
    if (voiceLeaves.length < 15) out.push(`${l}: the voice probe sees only ${voiceLeaves.length} sentences`);
    for (const scope of Object.keys(VOX_CLIENT_SCOPES) as VoxClientScope[]) {
      const off = pick(l, scope);
      const offExplicit = pick(l, scope, { voiceTry: false });
      const on = pick(l, scope, { voiceTry: true });
      const offTry = off.Vox.tryAgent as AnyObj | undefined;
      // off: no key under Vox.tryAgent.voice, and none of its sentences anywhere in the messages
      if (offTry && "voice" in offTry) out.push(`${l} ${scope}: gate off holds Vox.tryAgent.voice`);
      if (JSON.stringify(offExplicit) !== JSON.stringify(off)) out.push(`${l} ${scope}: { voiceTry: false } differs from the default`);
      const offJson = JSON.stringify(off);
      if (voiceLeaves.some((s) => offJson.includes(JSON.stringify(s).slice(1, -1)))) out.push(`${l} ${scope}: gate off holds a voice sentence`);
      // on: the namespace exactly the source's; the whole pick = the pre-#692 one, byte for byte
      if (VOX_CLIENT_SCOPES[scope].includes("tryAgent" as never)) {
        try {
          assert.deepEqual((on.Vox.tryAgent as AnyObj).voice, (src.Vox.tryAgent as AnyObj).voice);
        } catch {
          out.push(`${l} ${scope}: gate on, Vox.tryAgent.voice is not the source's`);
        }
      }
      if (JSON.stringify(on) !== JSON.stringify(before(l, scope))) out.push(`${l} ${scope}: gate on is not the pre-#692 pick byte for byte`);
      // every other namespace (and tryAgent minus voice) equal in both cases
      for (const ns of VOX_CLIENT_SCOPES[scope]) {
        const want = ns === "tryAgent" ? Object.fromEntries(Object.entries(src.Vox.tryAgent as AnyObj).filter(([k]) => k !== "voice")) : src.Vox[ns];
        for (const [name, m] of [
          ["off", off],
          [
            "on",
            ns === "tryAgent"
              ? {
                  Vox: {
                    tryAgent: Object.fromEntries(Object.entries(on.Vox.tryAgent as AnyObj).filter(([k]) => k !== "voice")),
                  },
                }
              : on,
          ],
        ] as const) {
          try {
            assert.deepEqual((m.Vox as AnyObj)[ns], want);
          } catch {
            out.push(`${l} ${scope}: gate ${name}, Vox.${ns} differs from the source`);
          }
        }
      }
    }
  }
  return out;
}

/** Every VoxIntlProvider element in a tree (props and plain prop objects such as Hero's `extras` walked, components not called). */
function providersIn(node: unknown, out: { props: AnyObj }[] = []) {
  if (Array.isArray(node)) node.forEach((n) => providersIn(n, out));
  else if (isValidElement(node)) {
    const props = node.props as AnyObj;
    if (node.type === VoxIntlProvider) out.push({ props });
    for (const [k, v] of Object.entries(props)) if (k !== "messages") providersIn(v, out);
  } else if (node && typeof node === "object" && Object.getPrototypeOf(node) === Object.prototype) {
    for (const v of Object.values(node)) providersIn(v, out);
  }
  return out;
}

async function withEnv<T>(env: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(env))
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(saved))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  }
}

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });

  // ── 1. The pick ───────────────────────────────────────────────────────────
  assert.deepEqual(VOX_GATED, { voiceTry: "Vox.tryAgent.voice" });
  assert.deepEqual(pickProblems(voxClientMessages), [], "the pick holds every rule");
  // mutant: always including (the gate ignored) → RED
  const always: Pick = (l, s) => voxClientMessages(l, s, { voiceTry: true });
  assert.ok(
    pickProblems(always).some((p) => p.includes("gate off holds Vox.tryAgent.voice")),
    "mutant always-including is RED",
  );
  // mutant: the gate also drops another namespace → RED
  const dropsListen: Pick = (l, s, g) => withoutGated(voxClientMessages(l, s, g), { "Vox.listen": false });
  assert.ok(
    pickProblems(dropsListen).some((p) => p.includes("Vox.listen differs")),
    "mutant dropping another namespace is RED",
  );
  // mutant: the gate drops the whole tryAgent namespace → RED
  const dropsTry: Pick = (l, s, g) =>
    withoutGated(voxClientMessages(l, s, g), {
      "Vox.tryAgent": g?.voiceTry === true,
    });
  assert.ok(
    pickProblems(dropsTry).some((p) => p.includes("Vox.tryAgent differs")),
    "mutant dropping all of tryAgent is RED",
  );
  ok("1. pick: off → no Vox.tryAgent.voice; on → the source's namespace, the pre-#692 pick byte for byte; others equal; 3 mutants RED");

  // ── 2. withoutGated ───────────────────────────────────────────────────────
  {
    const kit = { a: "1" };
    const m = { Vox: { kit, tryAgent: { label: "x", voice: { start: "y" } } } };
    assert.equal(withoutGated(m, { "Vox.tryAgent.voice": true }), m, "gate on → the input itself");
    const off = withoutGated(m, { "Vox.tryAgent.voice": false });
    assert.deepEqual(off, { Vox: { kit, tryAgent: { label: "x" } } });
    assert.equal(off.Vox.kit, kit, "an untouched branch keeps its object");
    assert.deepEqual(m.Vox.tryAgent.voice, { start: "y" }, "the input is not mutated");
    assert.equal(withoutGated(m, { "Vox.nothing.here": false }).Vox.kit, kit, "a missing path changes nothing");
    assert.deepEqual(withoutGated(m, { "Vox.nothing.here": false }), m);
  }
  ok("2. withoutGated: only the dropped path copied; gate on = the input; input not mutated");

  // ── 3. The page ───────────────────────────────────────────────────────────
  for (const l of VOX_LOCALES) {
    const layout = (await VoxRootLayout({
      children: h("p", null, "x"),
      params: params(l),
    })) as ReactElement;
    const root = providersIn(layout);
    assert.equal(root.length, 1);
    assert.ok(!("voice" in ((root[0].props.messages as VoxClientMessages).Vox.tryAgent as AnyObj)), `${l}: the layout's messages hold no voice key`);
    for (const tester of [undefined, "on"]) {
      const off = await withEnv({ PUBLIC_AGENT_TEST: tester, VOICE_TRY: undefined }, async () => (await HomePage({ params: params(l) })) as ReactElement);
      assert.deepEqual(providersIn(off), [], `${l} tester ${tester ?? "unset"}: VOICE_TRY unset → no provider added`);
    }
    const onTree = await withEnv({ PUBLIC_AGENT_TEST: "on", VOICE_TRY: "on" }, async () => (await HomePage({ params: params(l) })) as ReactElement);
    const nested = providersIn(onTree);
    assert.equal(nested.length, 1, `${l}: VOICE_TRY on → one nested provider`);
    assert.equal(JSON.stringify(nested[0].props.messages), JSON.stringify(before(l, "public")), `${l}: its messages are the pre-#692 public scope, byte for byte`);
    assert.equal(nested[0].props.timeZone, undefined, `${l}: it inherits the layout's display zone`);
    // VOICE_TRY on but no tester → no card, no provider (the gate is the page's one value)
    const noTester = await withEnv({ PUBLIC_AGENT_TEST: undefined, VOICE_TRY: "on" }, async () => (await HomePage({ params: params(l) })) as ReactElement);
    assert.deepEqual(providersIn(noTester), [], `${l}: VOICE_TRY on without the tester → no provider`);
    const html = await withEnv({ PUBLIC_AGENT_TEST: "on", VOICE_TRY: "on" }, async () =>
      renderToStaticMarkup(
        (await VoxRootLayout({
          children: (await HomePage({ params: params(l) })) as ReactElement,
          params: params(l),
        })) as ReactElement,
      ),
    );
    assert.match(html, /data-vx-try-voice="idle"/, `${l}: the voice row renders with the gate on`);
    assert.doesNotMatch(html, /Vox\.tryAgent\.voice\./, `${l}: every voice string resolved`);
    // presence control of that raw-key sensor: the row under the gate-OFF messages shows a raw key
    // (use-intl logs each MISSING_MESSAGE: the expected noise of this control is silenced)
    const err = console.error;
    console.error = () => {};
    let bare = "";
    try {
      bare = renderToStaticMarkup(
        h(
          AppRouterContext.Provider,
          { value: ROUTER },
          h(
            VoxIntlProvider,
            { locale: l, messages: voxClientMessages(l, "public") },
            h(VoiceTryView, {
              face: { face: "idle" },
              remaining: null,
              signupHref: "/x",
              onStart() {},
              onStop() {},
            }),
          ),
        ),
      );
    } finally {
      console.error = err;
    }
    assert.match(bare, /Vox\.tryAgent\.voice\./, `${l}: the raw-key sensor sees a missing voice string`);
  }
  // the page passes the gate's one computed value (no second reading)
  const page = readFileSync(path.join(ROOT, "app", "vox-site", "[locale]", "page.tsx"), "utf8");
  assert.equal((page.match(/voxClientMessages\(/g) ?? []).length, 1);
  assert.match(page, /voiceTry \? \(\s*<VoxIntlProvider locale=\{locale\} messages=\{voxClientMessages\(locale, "public", \{ voiceTry \}\)\}>/);
  ok("3. page: VOICE_TRY unset → no provider, layout without voice; on → one nested provider = pre-#692 scope; the row resolves");

  // ── 4. The response check, on planted payloads ────────────────────────────
  for (const l of VOX_LOCALES) {
    const { sensors, presence } = check.sensorsOf(l);
    const src = source(l);
    // the sensors are the namespace's own sentences, found nowhere else; the presence string is not gated
    const outside = leaves({
      ...src.Vox,
      tryAgent: { ...(src.Vox.tryAgent as AnyObj), voice: {} },
    });
    for (const s of sensors) {
      assert.ok(leaves((src.Vox.tryAgent as AnyObj).voice).includes(s.text), `${l}: ${s.key} is a voice string`);
      assert.ok(!outside.some((o) => o.includes(s.text) || (s.text.includes(o) && o.length >= 12)), `${l}: ${s.key} is distinctive`);
    }
    assert.ok(!leaves((src.Vox.tryAgent as AnyObj).voice).some((v) => v.includes(presence.text)), `${l}: the presence string is not gated`);
    const offRead = await check.plantedRead(voxClientMessages(l, "public"), l);
    assert.deepEqual(check.problems(offRead, "off"), [], `${l}: gate-off messages pass "off"`);
    assert.deepEqual([offRead.html, offRead.inline, offRead.rsc], [[], [], []]);
    const onRead = await check.plantedRead(voxClientMessages(l, "public", { voiceTry: true }), l);
    assert.ok(check.problems(onRead, "off").length > 0, `${l}: gate-on messages FAIL "off" (the always-including mutant, at response level)`);
    assert.deepEqual(check.problems(onRead, "on"), [], `${l}: gate-on messages pass "on"`);
    assert.deepEqual(onRead.html, [], `${l}: the planted escapes keep the raw HTML blind: only the decoding reads see it`);
    const offAsOn = check.problems(offRead, "on");
    assert.ok(
      offAsOn.some((p: string) => p.includes("gate on, yet inline")),
      `${l}: gate-off messages FAIL "on"`,
    );
    const empty = await check.plantedRead({ Vox: {} }, l);
    assert.ok(
      check.problems(empty, "off").some((p: string) => p.includes("presence control MISSED")),
      `${l}: no presence → "off" FAILS (a PASS on nothing is a FAIL)`,
    );
  }
  const blind = async () => ({
    seen: false,
    r: { page: "/blind", status: 200, rscStatus: "HTTP 200 text/x-component", html: [], inline: [], rsc: [], presence: { inline: false, rsc: false } },
  });
  assert.equal((await check.runCanary()).seen, true, "the canary is seen");
  const blinded = await check.runCanary(async (m: unknown) =>
    check.plantedRead(m, "fr", {
      sensors: [{ key: "x", text: "a sentence nobody ever wrote here" }],
      presence: check.sensorsOf("fr").presence,
    }),
  );
  assert.equal(blinded.seen, false, "a blinded sensor fails the canary");
  const log = console.log;
  console.log = () => {};
  try {
    assert.equal(await check.main(["off", "http://127.0.0.1:1"], { canary: blind }), 1, "a canary not seen → exit 1 before any page");
  } finally {
    console.log = log;
  }
  ok('4. response check: planted off passes / on fails "off"; on passes "on"; no presence fails; distinctive sensors; blinded canary RED');

  console.log("vox-gated-messages: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
