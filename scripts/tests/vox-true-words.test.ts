// Sentences that must be true on vox (walk-through 25/12, points 16, 17, 18, 21): the live test card is quoted by its
// own title, the secret is where the page says, a refused address says why, a deleted agent without a number mentions none.
// Mock data only, no network.   npx tsx scripts/tests/vox-true-words.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const ROOT = path.resolve(__dirname, "..", "..");
const FAKE = path.join(ROOT, "scripts/tests/lib/vox-refused-store-hook.ts");
const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const next = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  return req === "@/lib/connectors/client/use-connector-editor" ? FAKE : next.call(this, req, ...rest);
};

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const src = (f: string) => readFileSync(path.join(ROOT, f), "utf8");
const dec = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

async function main() {
  const { shown } = await import("./lib/vox-refused-store-hook");
  const { AgentEditor } = await import("../../components/vox/AgentEditor");
  const { voxMessages } = await import("../../components/vox/i18n");
  const { VOX_LOCALES } = await import("../../components/vox/locales");
  const { ToastProvider } = await import("../../components/vox/Toast");
  const { voxTestCardTitle } = await import("../../components/vox/test-card-title");
  const { VoxIntlProvider } = await import("../../components/vox/VoxIntlProvider");
  const { TEST_CARD_MESSAGES } = await import("../../components/voice-module/test-messages");

  const AGENT = {
    id: "22222222-2222-4222-8222-222222222222", name: "agent-mock", derived: false, number: null, numberLine: "none", mainNumber: null, state: "off", pill: "setup_incomplete",
    setupLine: "no_number", resume: true, unreachable: false, mode: "voice", enabled: true, secretSet: true, deletable: true, deleteReleasesNumber: false, lastCallAt: null, lastTestAt: null, lastTestOk: null,
  };
  const page = (l: "fr" | "en", props: object = {}) =>
    renderToStaticMarkup(
      h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, h(ToastProvider, null,
        h(AgentEditor, { locale: l, timeZone: "Europe/Paris", agent: AGENT, write: true, lastCallText: null, lastTestText: null, savedUrl: "https://agent.example.test/x", voiceChoice: null, allowedPorts: [443, 8443], ...props })))),
    );

  for (const l of VOX_LOCALES) {
    const V = voxMessages(l).Vox as unknown as { account: Record<string, never>; start: never; help: never };
    const get = (k: string) => k.split(".").reduce<unknown>((o, x) => (o as Record<string, unknown>)[x], V) as string;

    // ── 18. A refused address: why, from what was typed; the help's section, in a new tab ──
    const SAYS = {
      fr: { local: "Cette adresse n'est pas accessible depuis internet. Donnez une adresse publique.", not_found: "Nous ne trouvons pas d'adresse publique à ce nom. Vérifiez-la.", not_https: "L'adresse doit commencer par https://.", link: "Adresses acceptées" },
      en: { local: "This address can't be reached from the internet. Give a public one.", not_found: "We can't find a public address under this name. Check it.", not_https: get("account.wizard.details.problem.url.not_https"), link: "Accepted addresses" },
    }[l];
    const status = (html: string) => /<p class="vx-editor__status[^>]*data-status="[^"]*"[^>]*>([\s\S]*?)<\/p>/.exec(html)![1];
    for (const [url, why] of [["https://localhost/x", "local"], ["https://192.168.1.4/x", "local"], ["https://unknown.example.test/x", "not_found"], ["https://leads-to-private.example.test/x", "not_found"], ["http://agent.example.test/x", "not_https"]] as const) {
      Object.assign(shown, { url, status: { kind: "refused", refused: "unsafe_url" } });
      const html = page(l);
      assert.equal(dec(status(html)), `${SAYS[why]} ${SAYS.link}`, `${l} ${url}`);
      assert.match(status(html), new RegExp(`<a class="vx-lnk" href="/${l}/aide#address" target="_blank" rel="noopener noreferrer"`), `${l} ${url}: the help's own section, a new tab`);
      assert.ok(html.includes(`value="${url}"`), `${l} ${url}: what was typed stays`);
    }
    Object.assign(shown, { url: "https://agent.example.test:9000/x" });
    assert.ok(dec(status(page(l))).includes("8443") && !status(page(l)).includes("<a"), `${l}: a port: the ports, no link`);
    assert.equal(dec(status(page(l, { allowedPorts: undefined }))), get("account.agent.refused.unsafe_url"), `${l}: ports unknown → the general sentence`);
    Object.assign(shown, { url: "https://localhost/x", status: { kind: "refused", refused: "generic" } });
    assert.ok(!page(l).includes("data-address-help"), `${l}: another refusal → no such link`);
    Object.assign(shown, { status: null });

    // ── 16. The card is quoted by what is written on it, and « en haut de la page » is gone ──
    const title = voxTestCardTitle(l);
    assert.equal(title, TEST_CARD_MESSAGES[l].title);
    const mic = /<p class="vx-note" data-calls-mic="">([\s\S]*?)<\/p>/.exec(page(l, { micOn: true, testCardTitle: title }))![1];
    assert.equal(dec(mic).replace(/\u202f/g, " "), l === "fr" ? "En attendant, parlez-lui dans « Tester en direct », sur cette page." : 'Meanwhile, talk to it in "Test it live", on this page.');
    assert.ok(!page(l, { micOn: true, testCardTitle: title, agent: { ...AGENT, number: "+33199000001", numberLine: "own" } }).includes("data-calls-mic"), `${l}: not beside a number to dial`);

    // ── 17. The secret: copied at the agent's creation, never « shown on the agent's page » ──
    for (const k of ["start.guide.path2.s4", "help.server.provisionalComment"]) {
      assert.doesNotMatch(get(k), /affiché sur la page|shown on the agent/, `${l} ${k}`);
      assert.match(get(k), l === "fr" ? /copié à la création de l'agent/ : /copied when the agent was created/, `${l} ${k}`);
    }
    // ── 21. No number → no word of one ──
    assert.equal(get("account.agents.deletedOnly"), l === "fr" ? "{name} est supprimé." : "{name} is deleted.");
  }
  assert.match(src("components/vox/AgentEditor.tsx"), /kept === false \? "account\.agents\.deletedReleased" : number \? "account\.agents\.deleted" : "account\.agents\.deletedOnly"/);
  assert.match(src("app/vox-site/[locale]/compte/render.tsx"), /allowedPorts=\{\[\.\.\.ALLOWED_PORTS\]\}/, "the page hands the server's own ports");
  assert.match(src("app/vox-site/[locale]/aide/HelpContent.tsx"), /<Section id="address"/, "the link's section exists");
  console.log("vox-true-words: all passed");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
