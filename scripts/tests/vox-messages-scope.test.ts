// J1: each vox page hands its client components ONLY the Vox namespaces they
// read (components/vox/client-messages.ts). A client provider's messages ride
// in the page's HTML (the RSC payload): before J1 the landing carried the
// whole catalogue, auth strings ("Continuer avec Google") included.
//   - each scope = exactly its declared namespaces;
//   - the root layout provides the public scope; auth pages nest "auth",
//     /compte nests "account" (compte/layout.tsx);
//   - every client component's namespaces ⊆ the scope of every page kind
//     that reaches it through imports (so a missing namespace cannot ship);
//   - the landing's and /tarifs' messages and HTML hold no auth.* / account.*
//     string (J3's flagged blocks ON: scripts/tests/vox-landing-j3.test.ts);
//   - each rule is shown to fail on a mutant.
// Mock data only, no DB. Run with:  npx tsx scripts/tests/vox-messages-scope.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { renderForgotPage, renderResetPage } from "../../app/vox-site/[locale]/auth-render";
import VoxAccountLayout from "../../app/vox-site/[locale]/compte/layout";
import VoxRootLayout from "../../app/vox-site/[locale]/layout";
import HomePage from "../../app/vox-site/[locale]/page";
import PricingPage from "../../app/vox-site/[locale]/tarifs/page";
import { VOX_CLIENT_SCOPES, voxClientMessages, type VoxClientScope } from "../../components/vox/client-messages";
import { VOX_MESSAGES } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { VoxMessagesScope } from "../../components/vox/MessagesScope";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { setRequestHeaders } from "./lib/site-render-harness";
import { UNROUTED_ACCOUNT } from "./lib/vox-class-spaces";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const SITE = path.join(ROOT, "app", "vox-site", "[locale]");
const params = (locale: string) => Promise.resolve({ locale });
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const NAMESPACES = Object.keys(VOX_MESSAGES.fr.Vox);

function leaves(o: unknown): string[] {
  if (typeof o === "string") return [o];
  if (typeof o !== "object" || o === null) return [];
  return Object.values(o).flatMap(leaves);
}

// ── Pure helpers (mutation-tested below) ────────────────────────────────────
/** The top-level Vox namespaces a client module reads (useTranslations + key literals). */
export function namespacesOf(src: string): string[] {
  if (!/^["']use client["'];?/m.test(src)) return [];
  const out = new Set<string>();
  for (const m of src.matchAll(/useTranslations\(\s*["']Vox(?:\.([a-zA-Z]+))?[^"']*["']\s*\)/g)) {
    if (m[1]) out.add(m[1]);
    else for (const k of src.matchAll(/["'`]([a-zA-Z]+)\.[a-zA-Z$]/g)) if (NAMESPACES.includes(k[1])) out.add(k[1]);
  }
  return [...out].sort();
}

/** A module's local imports, resolved to files. */
function importsOf(file: string): string[] {
  const src = readFileSync(file, "utf8");
  const out: string[] = [];
  for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g)) {
    const spec = m[1];
    const base = spec.startsWith("@/") ? path.join(ROOT, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(file), spec) : null;
    if (!base) continue;
    const hit = [base, `${base}.tsx`, `${base}.ts`, path.join(base, "index.ts"), path.join(base, "index.tsx")].find((p) => existsSync(p) && /\.tsx?$/.test(p));
    if (hit) out.push(hit);
  }
  return out;
}
function reach(entries: string[]): Set<string> {
  const seen = new Set<string>();
  const todo = [...entries];
  while (todo.length) {
    const f = todo.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    // Stay in the vox tree (lib/ holds no vox client component).
    for (const n of importsOf(f)) if (/app\/vox-site|components\/vox/.test(n)) todo.push(n);
  }
  return seen;
}
function scopeOffenders(scope: VoxClientScope, files: Iterable<string>, read = (f: string) => readFileSync(f, "utf8")): string[] {
  const allowed: readonly string[] = VOX_CLIENT_SCOPES[scope];
  const out: string[] = [];
  for (const f of files) for (const ns of namespacesOf(read(f))) if (!allowed.includes(ns)) out.push(`${scope}: ${path.relative(ROOT, f)} reads ${ns}`);
  return out;
}

/** Every VoxIntlProvider / VoxMessagesScope element in a tree (props walked, components not called). */
function providersIn(node: unknown, out: { type: unknown; props: Record<string, unknown> }[] = []) {
  if (Array.isArray(node)) node.forEach((n) => providersIn(n, out));
  else if (isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    if (node.type === VoxIntlProvider || node.type === VoxMessagesScope) out.push({ type: node.type, props });
    for (const v of Object.values(props)) providersIn(v, out);
  }
  return out;
}

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });

  // ── 1. A scope = exactly its namespaces ───────────────────────────────────
  for (const l of VOX_LOCALES) {
    for (const s of Object.keys(VOX_CLIENT_SCOPES) as VoxClientScope[]) {
      const m = voxClientMessages(l, s);
      assert.deepEqual(Object.keys(m), ["Vox"]);
      assert.deepEqual(Object.keys(m.Vox), [...VOX_CLIENT_SCOPES[s]], `${l} ${s}: only the declared namespaces`);
      // Gates on: each namespace is the catalogue's own object. Gates off (the default) drops only the
      // gated copy (#692): scripts/tests/vox-gated-messages.test.ts.
      const on = voxClientMessages(l, s, { voiceTry: true });
      assert.deepEqual(Object.keys(on.Vox), [...VOX_CLIENT_SCOPES[s]], `${l} ${s}: only the declared namespaces, gates on`);
      for (const ns of VOX_CLIENT_SCOPES[s]) assert.equal(on.Vox[ns], VOX_MESSAGES[l].Vox[ns]);
    }
  }
  assert.deepEqual(
    [...VOX_CLIENT_SCOPES.public],
    ["kit", "status", "testResult", "tryAgent", "listen"],
    "public pages: the kit + the 404/error copy + the landing's flagged blocks (J3: the test sentences, the tester, the player) only",
  );
  // J3: the test sentences are shared with the account (one mapping), the rest of the account copy is not.
  assert.ok((VOX_CLIENT_SCOPES.account as readonly string[]).includes("testResult"), "the account reads the shared test sentences");
  // The 404 / error boundaries (StatusPage) may render under any scope.
  for (const s of Object.keys(VOX_CLIENT_SCOPES) as VoxClientScope[]) assert.ok((VOX_CLIENT_SCOPES[s] as readonly string[]).includes("status"), `${s}: carries status`);

  // ── 2. Who provides which scope ───────────────────────────────────────────
  const layout = (await VoxRootLayout({ children: h("p", null, "x"), params: params("fr") })) as ReactElement;
  const rootProviders = providersIn(layout);
  assert.equal(rootProviders.length, 1, "the root layout has one provider");
  assert.deepEqual(rootProviders[0].props.messages, voxClientMessages("fr", "public"), "root layout = the public scope");
  const account = (await VoxAccountLayout({ children: h("p", null, "x"), params: params("en") })) as ReactElement;
  assert.equal(account.type, VoxMessagesScope);
  assert.equal((account.props as { scope: string }).scope, "account", "/compte nests the account scope");
  for (const l of VOX_LOCALES) {
    for (const page of [await renderForgotPage(l, { resetLinkMinutes: 30 }), await renderResetPage(l, () => `/${l}/mock-reset-path`)]) {
      assert.equal((page as ReactElement).type, VoxMessagesScope);
      assert.equal(((page as ReactElement).props as { scope: string }).scope, "auth", `${l}: auth pages nest the auth scope`);
      // Rendered under the layout's public scope, the nested one is complete.
      const html = renderToStaticMarkup(
        h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale: l, messages: voxClientMessages(l, "public") }, page as ReactElement)),
      );
      assert.doesNotMatch(html, /MISSING_MESSAGE|Vox\.[a-z]+\.[a-zA-Z.]+/, `${l}: the auth scope is complete`);
    }
  }
  // Every auth page goes through auth-render (which nests the scope): the
  // auth forms are imported there only.
  const authPages = readdirSync(SITE).filter((d) => existsSync(path.join(SITE, d, "page.tsx")) && /from "\.\.\/auth-render"/.test(readFileSync(path.join(SITE, d, "page.tsx"), "utf8")));
  assert.equal(authPages.length, 5, "five auth pages render through auth-render");
  const AUTH_FORMS = /import \{[^}]*\b(?:SignInForm|SignUpForm|ForgotPasswordForm|ResetPasswordForm|VerifyEmailForm|GoogleButton)\b[^}]*\} from/;
  const authRender = readFileSync(path.join(SITE, "auth-render.tsx"), "utf8");
  assert.equal((authRender.match(/^export async function render[A-Z]\w*Page\(/gm) ?? []).length, (authRender.match(/^ {4}<VoxMessagesScope locale=\{l\} scope="auth">$/gm) ?? []).length, "every auth render nests the auth scope");
  // Nothing else builds a client provider from the full catalogue.
  const voxTsx = (dir: string): string[] =>
    readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.tsx?$/.test(e.name)).map((e) => path.join(e.parentPath, e.name));
  const files = [...voxTsx(path.join(ROOT, "app", "vox-site")), ...voxTsx(path.join(ROOT, "components", "vox"))];
  for (const f of files.filter((x) => !x.endsWith(path.join("components", "vox", "i18n.ts")))) assert.doesNotMatch(readFileSync(f, "utf8"), /\bvoxMessages\(/, `${path.relative(ROOT, f)}: no full catalogue handed to a client provider`);
  assert.deepEqual(
    files.filter((f) => f.startsWith(SITE) && AUTH_FORMS.test(readFileSync(f, "utf8"))).map((f) => path.relative(SITE, f)),
    ["auth-render.tsx"],
    "the auth forms are rendered by auth-render only",
  );

  // ── 3. Client components ⊆ the scope of every page kind that reaches them ──
  // Public = every route file of the vox tree (page, layout, not-found, error)
  // outside /compte and the auth pages: a new public page is checked on arrival.
  const ROUTE_FILE = /(?:^|\/)(?:page|layout|not-found|error)\.tsx$/;
  const PUBLIC = files.filter(
    (f) => f.startsWith(SITE + path.sep) && ROUTE_FILE.test(path.relative(SITE, f)) && !path.relative(SITE, f).startsWith("compte/") && !authPages.some((d) => path.relative(SITE, f).startsWith(`${d}/`)),
  );
  assert.ok(PUBLIC.some((f) => f.endsWith("not-found.tsx")) && PUBLIC.some((f) => f.endsWith("error.tsx")), "the 404 and error pages are public route files");
  const AUTH = [path.join(SITE, "auth-render.tsx")];
  // + the reviewed account components no route renders yet (lib/vox-class-spaces
  // UNROUTED_ACCOUNT): checked against the account scope they will ship in.
  const ACCOUNT = [...files.filter((f) => f.startsWith(path.join(SITE, "compte") + path.sep)), ...UNROUTED_ACCOUNT.map((f) => path.join(ROOT, f))];
  const reached = { public: reach(PUBLIC), auth: reach(AUTH), account: reach(ACCOUNT) };
  const clientFiles = files.filter((f) => namespacesOf(readFileSync(f, "utf8")).length > 0);
  assert.ok(clientFiles.length >= 15, "the check sees the client components");
  for (const f of clientFiles) assert.ok(Object.values(reached).some((s) => s.has(f)), `${path.relative(ROOT, f)}: reached by a page kind`);
  for (const s of Object.keys(reached) as VoxClientScope[]) assert.deepEqual(scopeOffenders(s, reached[s]), [], `${s}: client namespaces covered`);
  assert.ok(reached.auth.has(path.join(ROOT, "components/vox/SignInForm.tsx")) && reached.account.has(path.join(ROOT, "components/vox/AgentEditor.tsx")));
  assert.ok(!reached.public.has(path.join(ROOT, "components/vox/SignInForm.tsx")), "the landing does not reach the auth forms");

  // ── 4. Landing and /tarifs: no auth / account string in messages or HTML ──
  for (const l of VOX_LOCALES) {
    const secret = [...leaves(VOX_MESSAGES[l].Vox.auth), ...leaves(VOX_MESSAGES[l].Vox.account)].filter((s) => s.length >= 16 && !/^\{/.test(s));
    assert.ok(secret.includes(l === "fr" ? "Continuer avec Google" : VOX_MESSAGES.en.Vox.auth.google), "the probe holds the Google button");
    // A sentence the public copy ALSO holds (same words in another namespace) is not a leak.
    const elsewhere = new Set(Object.entries(VOX_MESSAGES[l].Vox).filter(([k]) => k !== "auth" && k !== "account").flatMap(([, v]) => leaves(v)));
    const probe = secret.filter((s) => ![...elsewhere].some((e) => e.includes(s)));
    assert.ok(probe.length > 50, `${l}: the probe sees the auth/account copy`);
    // The widest public messages that ship (#692: gate on = + the voice row's copy).
    const pub = JSON.stringify(voxClientMessages(l, "public", { voiceTry: true }));
    assert.deepEqual(probe.filter((s) => pub.includes(JSON.stringify(s).slice(1, -1))), [], `${l}: public messages hold no auth/account string`);
    for (const page of [HomePage, PricingPage]) {
      const tree = (await page({ params: params(l) })) as ReactElement;
      assert.deepEqual(providersIn(tree), [], `${l}: the public page adds no provider (gates off; on: vox-gated-messages.test.ts)`);
      const html = renderToStaticMarkup((await VoxRootLayout({ children: tree, params: params(l) })) as ReactElement);
      const text = html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
      assert.deepEqual(probe.filter((s) => text.includes(s)), [], `${l}: no auth/account string in the HTML`);
      assert.ok(!text.includes(l === "fr" ? "Continuer avec Google" : VOX_MESSAGES.en.Vox.auth.google));
    }
  }

  // ── 5. Mutants ────────────────────────────────────────────────────────────
  assert.deepEqual(namespacesOf(`"use client";\nconst t = useTranslations("Vox");\nt("auth.signIn.h1");`), ["auth"]);
  assert.deepEqual(namespacesOf(`"use client";\nconst t = useTranslations("Vox.kit.pill");`), ["kit"]);
  assert.deepEqual(namespacesOf(`"use client";\nconst t = useTranslations("Vox");\nt(\`account.x.\${k}\`); const k = "roles.lead";`), ["account", "roles"]);
  assert.deepEqual(namespacesOf(`const t = voxT(l); t("auth.x");`), [], "a server module is not a client reader");
  const fake = path.join(ROOT, "components/vox/Fake.tsx");
  assert.equal(scopeOffenders("public", [fake], () => `"use client";\nconst t = useTranslations("Vox");\nt("auth.google");`).length, 1, "auth read on a public page caught");
  assert.equal(scopeOffenders("auth", [fake], () => `"use client";\nconst t = useTranslations("Vox");\nt("account.x");`).length, 1, "account read on an auth page caught");
  assert.deepEqual(scopeOffenders("account", [fake], () => `"use client";\nconst t = useTranslations("Vox");\nt("account.x"); t("roles.lead");`), []);
  assert.equal(providersIn(h("div", null, h(VoxMessagesScope, { locale: "fr" as VoxLocale, scope: "auth" }, "x"))).length, 1, "a provider in a public page is seen");

  console.log("vox-messages-scope: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
