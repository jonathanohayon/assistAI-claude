// Reception « Ask your agent » brick (ClientAgentBrick): the sample agent is
// PROPOSED under an empty address field (one tap, « Utiliser »), never
// prefilled and never saved by itself; once the field holds the sample (tapped
// OR typed) a note says it is a try-out agent that the live calls would ask;
// a saved row on the sample carries the « Agent d'exemple » marker (vox's
// editor pattern). Renders the REAL ClientAgentRow and the REAL settings hook
// to static HTML. Mock data only, no network.
// Run with:  npx tsx scripts/tests/client-agent-sample-address.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DEFAULT_MATRIX } from "../../lib/plan-features";
import { toolsFromTileToggles } from "../../lib/tools/adapters";
import { effectiveCapabilities, publicTools, type Tools } from "../../lib/tools/contract";
import { ClientAgentRow } from "../../components/bricks/client-agent/ClientAgentBrick";
import {
  sampleAgentHint,
  useClientAgentSettings,
  type UseClientAgentSettings,
} from "../../components/bricks/client-agent/use-client-agent-editor";
import type { ScreenTools, ToolsResponse } from "../../components/bricks/tools/tools-ui";
import { SAMPLE_AGENT_URL, VOX_SAMPLE_AGENT_LIVE } from "../../components/vox/sample-agent";

type ProviderProps = ComponentProps<typeof NextIntlClientProvider>;

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const messages = (l: string) => JSON.parse(read(`messages/${l}.json`));
const LOCALES = ["fr", "en", "he"] as const;
// React escapes ' in text: compare against what it renders.
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const OTHER_URL = "https://agent.example.com/ask";

function stored(over: Partial<Tools["clientAgent"]> = {}): Tools {
  const base = toolsFromTileToggles({ calendar: true, customers: true, orders: false });
  return { ...base, clientAgent: { ...base.clientAgent, ...over } };
}

function served(tools: Tools): ToolsResponse {
  const capabilities = effectiveCapabilities(
    { recipe: "receptionist", tools, clientAgentUrlOk: tools.clientAgent.url.startsWith("https://") },
    { transferNumber: "+33199000001", googleConnected: true, clientAgentEnabled: true },
    DEFAULT_MATRIX.premium,
  );
  return {
    tools: publicTools(tools),
    capabilities,
    account: { googleConnected: true, transferNumberSet: true, transferNumber: "+33199000001" },
    upgrade: {},
    clientAgentTool: { visible: true },
  };
}

const wrap = (locale: string, el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, { locale, messages: messages(locale), timeZone: "UTC" } as ProviderProps, el));

/** The brick's row: `saved` is what the server has, `draft` what is on screen. */
function render(saved: Tools, draft: Tools, { locale = "fr", sampleAgent = undefined as boolean | undefined, onChange = ((): void => {}) as (next: ScreenTools) => void } = {}) {
  return wrap(locale, createElement(ClientAgentRow, { served: served(saved), tools: publicTools(draft) as ScreenTools, onChange, refused: null, sampleAgent }));
}

const inputValue = (html: string) => html.match(/<input[^>]*type="url"[^>]*value="([^"]*)"/)?.[1];

// No request may leave from anything here (nothing is saved, nothing tested).
const realFetch = globalThis.fetch;
let fetches = 0;
globalThis.fetch = (async () => {
  fetches += 1;
  throw new Error("no request expected");
}) as typeof fetch;

try {
  // 0. The pure rule.
  {
    assert.equal(sampleAgentHint("", true), "offer");
    assert.equal(sampleAgentHint("  ", true), "offer");
    assert.equal(sampleAgentHint("", false), null, "not live → no offer");
    assert.equal(sampleAgentHint(SAMPLE_AGENT_URL, true), "note");
    assert.equal(sampleAgentHint(SAMPLE_AGENT_URL, false), "note", "the note says what the field holds, live or not");
    assert.equal(sampleAgentHint(` ${SAMPLE_AGENT_URL} `, true), "note", "typed with stray spaces → still the note");
    assert.equal(sampleAgentHint(OTHER_URL, true), null);
    assert.equal(sampleAgentHint(`${SAMPLE_AGENT_URL}x`, true), null, "exact match only");
    console.log("  ✓ sampleAgentHint: empty → offer, the sample → note, anything else → nothing");
  }

  // 1. Empty field → the one-tap row, the field stays empty (never prefilled), nothing changed on render.
  {
    const empty = stored({ url: "" });
    for (const l of LOCALES) {
      const m = messages(l).ToolsBrick.agent;
      let changes = 0;
      const html = render(empty, empty, { locale: l, onChange: () => void (changes += 1) });
      assert.ok(html.includes("data-sample-agent-slot"), `${l}: the row`);
      assert.ok(html.includes(esc(m.sampleOffer)) && html.includes(esc(m.sampleUse)), `${l}: its words`);
      assert.match(html, /<button type="button"[^>]*data-sample-agent-use[^>]*>/, `${l}: « Utiliser » is a button`);
      assert.equal(inputValue(html), "", `${l}: the field is NOT prefilled`);
      assert.ok(!html.includes(esc(SAMPLE_AGENT_URL)), `${l}: the sample's address is nowhere on screen before the tap`);
      assert.ok(!html.includes("data-sample-agent-note") && !html.includes("data-sample-agent-marker"), `${l}: no note, no marker`);
      assert.equal(changes, 0, `${l}: rendering changes nothing`);
    }
    console.log("  ✓ empty: the row, the field empty, nothing changed");
  }

  // 2. « Utiliser » → the field = SAMPLE_AGENT_URL through the setter; nothing saved, no request.
  {
    const empty = stored({ url: "" });
    let hook: UseClientAgentSettings | null = null;
    const changes: ScreenTools[] = [];
    function Probe() {
      hook = useClientAgentSettings({ tools: publicTools(empty) as ScreenTools, storedUrl: "", onChange: (n) => changes.push(n), generated: null, sampleAgent: true });
      return null;
    }
    renderToStaticMarkup(createElement(Probe));
    const h = hook as UseClientAgentSettings | null;
    assert.ok(h, "the probe ran");
    assert.equal(h.sampleHint, "offer");
    assert.equal(changes.length, 0, "no change before the tap");
    h.fillSample();
    assert.equal(changes.length, 1, "one draft change");
    const next = changes[0];
    assert.equal(next.clientAgent.url, SAMPLE_AGENT_URL, "the draft's address is the sample's");
    assert.deepEqual({ ...next.clientAgent, url: "" }, publicTools(empty).clientAgent, "only the address moved (mode, switch, secret untouched)");
    assert.equal(fetches, 0, "no request: nothing saved");
    // The draft after the tap, the server still empty: the field holds it, the note shows, no marker.
    for (const l of LOCALES) {
      const html = render(empty, { ...empty, clientAgent: { ...empty.clientAgent, url: next.clientAgent.url } }, { locale: l });
      assert.equal(inputValue(html), esc(SAMPLE_AGENT_URL), `${l}: the field holds the sample`);
      assert.ok(html.includes("data-sample-agent-note") && html.includes(esc(messages(l).ToolsBrick.agent.sampleNote)), `${l}: the note`);
      assert.ok(!html.includes("data-sample-agent-slot"), `${l}: the row is gone`);
      assert.ok(!html.includes("data-sample-agent-marker"), `${l}: not saved → no marker`);
    }
    console.log("  ✓ « Utiliser »: the field = SAMPLE_AGENT_URL via setUrl, nothing saved, the note");
  }

  // 3. Typed by hand → the same note (role="note", not an alert), described by the field.
  {
    const empty = stored({ url: "" });
    for (const typed of [SAMPLE_AGENT_URL, `${SAMPLE_AGENT_URL} `]) {
      for (const l of LOCALES) {
        const html = render(empty, stored({ url: typed }), { locale: l });
        const note = html.match(/<p id="([^"]+)" role="note"[^>]*data-sample-agent-note[^>]*>([^<]*)<\/p>/);
        assert.ok(note, `${l} "${typed}": the note, role="note"`);
        assert.equal(note[2], esc(messages(l).ToolsBrick.agent.sampleNote), `${l}: verbatim`);
        assert.match(html, new RegExp(`aria-describedby="[^"]*${note[1]}[^"]*"`), `${l}: the field is described by the note`);
        assert.ok(!/role="alert"[^>]*data-sample-agent-note/.test(html), `${l}: not an alert`);
      }
    }
    console.log("  ✓ typed by hand: the note");
  }

  // 4. Another address → no note, no row, no marker.
  {
    for (const l of LOCALES) {
      const html = render(stored({ url: OTHER_URL }), stored({ url: OTHER_URL }), { locale: l });
      assert.ok(!html.includes("data-sample-agent-slot") && !html.includes("data-sample-agent-note") && !html.includes("data-sample-agent-marker"), `${l}: nothing`);
    }
    console.log("  ✓ another address: no row, no note, no marker");
  }

  // 5. The saved row on the sample → the marker (vox's « Agent d'exemple » wording); replaced in the draft → marker stays (the STORED address), note gone.
  {
    const saved = stored({ url: SAMPLE_AGENT_URL, enabled: true });
    for (const l of LOCALES) {
      const m = messages(l).ToolsBrick.agent;
      const html = render(saved, saved, { locale: l });
      assert.ok(html.includes("data-sample-agent-marker") && html.includes(esc(m.sampleMarker)), `${l}: the marker`);
      assert.ok(html.includes("data-sample-agent-note"), `${l}: and the note (the field holds it)`);
      const replacing = render(saved, stored({ url: OTHER_URL, enabled: true }), { locale: l });
      assert.ok(replacing.includes("data-sample-agent-marker"), `${l}: the marker follows the saved address`);
      assert.ok(!replacing.includes("data-sample-agent-note"), `${l}: the draft is another address → no note`);
    }
    // Its own words (Jonathan 23/12: vox's marker no longer names the business; the reception's still does).
    assert.equal(messages("fr").ToolsBrick.agent.sampleMarker, "Agent d'exemple : un spécialiste des machines à café");
    assert.equal(messages("en").ToolsBrick.agent.sampleMarker, "Sample agent: a coffee machine specialist");
    console.log("  ✓ saved on the sample: the marker");
  }

  // 6. VOX_SAMPLE_AGENT_LIVE off → no row (the note and the marker still say what is there).
  {
    const empty = stored({ url: "" });
    for (const l of LOCALES) {
      assert.ok(!render(empty, empty, { locale: l, sampleAgent: false }).includes("data-sample-agent-slot"), `${l}: not live → no row`);
      assert.equal(render(empty, empty, { locale: l }).includes("data-sample-agent-slot"), VOX_SAMPLE_AGENT_LIVE, `${l}: default = the code constant`);
    }
    console.log(`  ✓ flag: not live → no row; default follows VOX_SAMPLE_AGENT_LIVE (${VOX_SAMPLE_AGENT_LIVE})`);
  }

  // 7. Never prefilled / never auto-saved, at the source too (SSR runs no effect):
  //    the sample's address enters the draft ONLY through the « Utiliser » click.
  {
    const hookSrc = read("components/bricks/client-agent/use-client-agent-editor.ts");
    const brickSrc = read("components/bricks/client-agent/ClientAgentBrick.tsx");
    assert.equal(hookSrc.match(/fillSampleAgent\(/g)?.length, 1, "the hook fills in one place");
    assert.match(hookSrc, /fillSample: \(\) => fillSampleAgent\(setUrl\),/, "…the « Utiliser » action, through setUrl");
    for (const [name, src] of [["hook", hookSrc], ["brick", brickSrc]] as const) {
      assert.doesNotMatch(src, /SAMPLE_AGENT_URL/, `${name}: never types or reads the sample's address itself`);
    }
    assert.equal(brickSrc.match(/fillSample\b/g)?.length, 2, "the brick reads it once and calls it once");
    assert.match(brickSrc, /onClick=\{fillSample\} data-sample-agent-use/, "…on the button's click only");
    console.log("  ✓ source: the sample enters the draft only on « Utiliser »");
  }

  // 8. Words: present in fr / en / he; the fr note verbatim; no address in the copy.
  {
    assert.equal(
      messages("fr").ToolsBrick.agent.sampleNote,
      "Agent d'exemple : pour essayer seulement. Tant qu'il est connecté, Tamara peut lui poser les questions de vos appelants ; remplacez-le par l'adresse de votre agent avant d'ouvrir vos appels.",
    );
    for (const l of LOCALES) {
      const m = messages(l).ToolsBrick.agent;
      for (const k of ["sampleOffer", "sampleUse", "sampleNote", "sampleMarker"]) {
        assert.ok(typeof m[k] === "string" && m[k].length > 0, `${l}.${k}`);
        assert.doesNotMatch(m[k], /https?:|\//, `${l}.${k}: no address in the words`);
      }
      assert.match(m.sampleNote, /Tamara/, `${l}: the note names Tamara (Latin, also in he)`);
    }
    console.log("  ✓ words: fr / en / he");
  }
} finally {
  globalThis.fetch = realFetch;
}
console.log("client-agent-sample-address: ok");
