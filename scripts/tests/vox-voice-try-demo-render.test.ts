// VP 16/12: the vox try card's voice row ITSELF says « demo + AI voice »
// (Vox.tryAgent.voice.demo), so the disclosure never depends on the model's
// opening line. scripts/tests/vox-voice-try.test.ts pins the sentences as
// message TEXT; this file pins the RENDERING:
//   - the `[data-vx-try-voice-demo]` paragraph exists and its text is EXACTLY
//     VP's sentence for the locale (fr + en);
//   - the start button's aria-describedby names that paragraph's id;
//   - the demo line comes before the limit line in document order;
// in the IDLE state (the real <VoiceTry>, its own hook, and <VoiceTryView>)
// and the LIVE state (<VoiceTryView> on a live face: the face the hook hands
// the view while a try runs; the hook's live transition itself is driven in
// vox-voice-try.test.ts).
// Presence control: the same checks on messages where the key is emptied, and
// where it is removed, MUST report problems (the test can see the absence).
// Network: fetch and every socket connect are blocked BEFORE any component is
// imported; every attempt is recorded and the test fails if there is one.
// Provoked states (declared): globalThis.window is a stub with no-op
// addEventListener / removeEventListener (the hook's pagehide), as in
// vox-voice-try.test.ts. Mock data only.
// Run with:  npx tsx scripts/tests/vox-voice-try-demo-render.test.ts   (and under TZ=UTC)
import assert from "node:assert/strict";
import net from "node:net";

// ── The network block: BEFORE any driver or component is imported ──────────
const attempts: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  attempts.push(`fetch ${String(input instanceof Request ? input.url : input)}`);
  throw new Error("network blocked in this test");
}) as typeof fetch;
const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function blocked(this: net.Socket, ...args: unknown[]) {
  attempts.push(`socket ${JSON.stringify(args[0])}`);
  throw new Error("network blocked in this test");
} as typeof net.Socket.prototype.connect;
void realConnect;

// VP's wording, verbatim (not read back from the catalogue: a changed catalogue is RED here).
const VP_DEMO = {
  fr: "Démo : vous parlez à Tamara, une voix d'intelligence artificielle, qui répond au téléphone pour un spécialiste fictif des machines à café.",
  en: "Demo: you're talking to Tamara, an AI voice answering the phone for a fictional coffee machine specialist.",
} as const;
type L = keyof typeof VP_DEMO;

const dec = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ");
const textOf = (html: string) => dec(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

/** Every reason the rendered row fails the disclosure; [] = it discloses. */
function demoProblems(html: string, expected: string): string[] {
  const problems: string[] = [];
  const demos = [...html.matchAll(/<p([^>]*\bdata-vx-try-voice-demo=""[^>]*)>([\s\S]*?)<\/p>/g)];
  if (demos.length !== 1) problems.push(`expected ONE [data-vx-try-voice-demo] paragraph, found ${demos.length}`);
  const demo = demos[0];
  if (!demo) return problems;
  const text = textOf(demo[2]);
  if (text !== expected) problems.push(`demo text ${JSON.stringify(text)} ≠ ${JSON.stringify(expected)}`);
  const demoId = /\bid="([^"]+)"/.exec(demo[1])?.[1];
  if (!demoId) problems.push("the demo paragraph has no id");
  const button = /<button([^>]*\bdata-vx-try-voice-go=""[^>]*)>/.exec(html);
  if (!button) problems.push("no start button");
  const describedBy = (button && /\baria-describedby="([^"]*)"/.exec(button[1])?.[1]) ?? "";
  const ids = describedBy.split(/\s+/).filter(Boolean);
  if (demoId && !ids.includes(demoId)) problems.push(`aria-describedby "${describedBy}" does not name the demo id "${demoId}"`);
  // The limit line: the OTHER paragraph the button names (the « 60 s at most » line).
  const limitId = ids.find((i) => i !== demoId && i.endsWith("-limit"));
  if (!limitId) problems.push(`aria-describedby "${describedBy}" names no limit line`);
  const limitAt = limitId ? html.search(new RegExp(`<p[^>]*\\bid="${limitId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`)) : -1;
  if (limitId && limitAt < 0) problems.push(`no limit paragraph with id "${limitId}"`);
  if (limitAt >= 0 && !(demo.index! < limitAt)) problems.push("the demo line is not before the limit line");
  return problems;
}

async function main() {
  // The block's own control: an attempt IS recorded (and refused), then the log is cleared.
  await assert.rejects(fetch("https://blocked.invalid/"), /network blocked/);
  assert.throws(() => new net.Socket().connect(443, "blocked.invalid"), /network blocked/);
  assert.equal(attempts.length, 2, "the block records attempts");
  attempts.length = 0;
  // Only now: the render harness, React, next-intl, the components.
  await import("./lib/site-render-harness");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { voxClientMessages } = await import("../../components/vox/client-messages");
  const { VoxIntlProvider } = await import("../../components/vox/VoxIntlProvider");
  const { VoiceTry, VoiceTryView } = await import("../../components/vox/VoiceTry");
  const { VOICE_TRY_LIMIT_MS } = await import("../../components/vox/voice-try");
  type Face = import("../../components/vox/voice-try").VoiceTryFace;
  type Messages = ReturnType<typeof voxClientMessages>;

  // The browser the hook sees: pagehide listeners only.
  (globalThis as unknown as { window: unknown }).window = { addEventListener() {}, removeEventListener() {} };

  const h = createElement as unknown as (type: unknown, props?: object | null, ...children: unknown[]) => import("react").ReactElement;
  const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
  // As the page nests it: the public scope WITH the voice-try gated copy.
  const messagesOf = (l: L) => voxClientMessages(l, "public", { voiceTry: true });
  const render = (l: L, messages: Messages, node: unknown) => {
    const errors: unknown[] = [];
    const realError = console.error;
    console.error = (...a: unknown[]) => void errors.push(a);
    try {
      return renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale: l, messages, children: node })));
    } finally {
      console.error = realError;
    }
  };
  const IDLE: Face = { face: "idle" };
  const LIVE: Face = { face: "live", elapsedMs: 12_000, limitMs: VOICE_TRY_LIMIT_MS, level: 0.5 };
  const view = (face: Face) => h(VoiceTryView, { face, signupHref: "/inscription", onStart() {}, onStop() {} });
  const realCard = (l: L) => h(VoiceTry, { locale: l, signupHref: `/${l}/inscription` });

  const cases: [string, (l: L) => unknown, string][] = [
    ["idle (the real <VoiceTry>, its own hook)", realCard, "idle"],
    ["idle (<VoiceTryView>)", () => view(IDLE), "idle"],
    ["live (<VoiceTryView>)", () => view(LIVE), "live"],
  ];

  let passed = 0;
  for (const l of ["fr", "en"] as const) {
    for (const [name, node, face] of cases) {
      const html = render(l, messagesOf(l), node(l));
      assert.match(html, new RegExp(`data-vx-try-voice="${face}"`), `${l} ${name}: rendered the ${face} face`);
      if (face === "live") assert.match(html, /role="timer"/, `${l} ${name}: the live row (timer) is on screen`);
      assert.deepEqual(demoProblems(html, VP_DEMO[l]), [], `${l} ${name}`);
      passed++;
      console.log(`  ✓ ${l} ${name}: the demo line, exact, described-by, before the limit`);
    }
  }

  // ── Presence control: the key emptied, then removed → the checks MUST see it ──
  const withDemo = (l: L, demo: string | undefined): Messages => {
    const m = structuredClone(messagesOf(l)) as unknown as { Vox: { tryAgent: { voice: Record<string, unknown> } } };
    if (demo === undefined) delete m.Vox.tryAgent.voice.demo;
    else m.Vox.tryAgent.voice.demo = demo;
    return m as unknown as Messages;
  };
  for (const l of ["fr", "en"] as const) {
    for (const [variant, demo] of [["emptied", ""], ["removed", undefined]] as const) {
      for (const [name, node] of cases) {
        const html = render(l, withDemo(l, demo), node(l));
        const p = demoProblems(html, VP_DEMO[l]);
        assert.ok(p.length > 0, `${l} ${name} (${variant}): the absence must be detected`);
        assert.ok(p.some((x) => x.startsWith("demo text ")), `${l} ${name} (${variant}): reported as a text problem: ${p.join(" | ")}`);
      }
      passed++;
      console.log(`  ✓ ${l} key ${variant}: every state reports the missing disclosure`);
    }
  }
  // …and the order / aria sensors see a planted mutant too.
  {
    const good = render("fr", messagesOf("fr"), view(IDLE));
    const swapped = good.replace(/(<p[^>]*data-vx-try-voice-demo=""[^>]*>[\s\S]*?<\/p>)(<p[^>]*id="[^"]*-limit"[^>]*>[\s\S]*?<\/p>)/, "$2$1");
    assert.notEqual(swapped, good, "the order mutant was planted");
    assert.ok(demoProblems(swapped, VP_DEMO.fr).includes("the demo line is not before the limit line"), "order mutant → RED");
    const noAria = good.replace(/aria-describedby="[^"]*-demo /, 'aria-describedby="');
    assert.notEqual(noAria, good, "the aria mutant was planted");
    assert.ok(demoProblems(noAria, VP_DEMO.fr).some((x) => x.includes("does not name the demo id")), "aria mutant → RED");
    passed++;
    console.log("  ✓ order and aria-describedby mutants are RED");
  }

  // ── No network attempt at all ──
  assert.deepEqual(attempts, [], `network attempts: ${attempts.join(" | ")}`);
  passed++;
  console.log("  ✓ no network attempt");
  console.log(`\nvox-voice-try-demo-render: ${passed} checks passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
