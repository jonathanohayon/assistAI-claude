// #723: the admin's NUMBER STANDING block (/admin/users/[userId]/agent): why
// an account can or cannot take a phone number, and the fresh-trial button.
//   1. the pure view-model (lib/admin/number-standing-view.ts) over facts
//      whose verdict is the REAL gate's (numberStanding), per account state;
//   2. the fresh-trial words (lib/admin/fresh-trial-copy.ts);
//   3. the block's render: the tenant's sentence comes from
//      messages/vox/fr.json, the button present / absent;
//   4. admin-only: the loader and the block are reached only from admin
//      pages behind requireAdminPage; the route keeps the shared rule.
// No DB. Mock data only. Run with:
//   npx tsx scripts/tests/admin-number-standing.test.ts
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { NumberStandingBlock, tenantNumberSentence } from "../../app/admin/users/[userId]/NumberStandingBlock";
import { adminInstant, freshTrialConfirmText, freshTrialOutcomeText } from "../../lib/admin/fresh-trial-copy";
import { numberStandingView, type NumberStandingView } from "../../lib/admin/number-standing-view";
import { numberStanding, type NumberStandingFacts } from "../../lib/connectors/number-cost";
import voxFr from "../../messages/vox/fr.json";

const ROOT = path.resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const NOW = new Date("2026-12-15T10:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const WIZ = voxFr.Vox.account.wizard.number;

type Acc = {
  role: string | null;
  subscriptionStatus: string;
  site?: string;
  trialEndsAt: Date | null;
  trialRestartedAt?: Date | null;
  products?: unknown;
};

/** Facts as the loader builds them: the verdict is the gate's own numberStanding. */
function facts(a: Acc, counts: { lifetime: number; held: number }): NumberStandingFacts {
  const products = a.products ?? null;
  return {
    role: a.role,
    subscriptionStatus: a.subscriptionStatus,
    site: a.site ?? "vox",
    trialEndsAt: a.trialEndsAt,
    trialRestartedAt: a.trialRestartedAt ?? null,
    counts,
    standing: numberStanding({ role: a.role, subscriptionStatus: a.subscriptionStatus, trialEndsAt: a.trialEndsAt, products }, counts, NOW),
  };
}
const line = (v: NumberStandingView, label: string | RegExp) => v.lines.find((l) => (typeof label === "string" ? l.label === label : label.test(l.label)))?.value;

const inFuture = new Date(NOW.getTime() + 10 * DAY);

// ── 1. The view-model ───────────────────────────────────────────────────
// Running trial, no claim yet: entitled, the trial cost line, the button.
const fresh0 = numberStandingView(facts({ role: "user", subscriptionStatus: "trialing", trialEndsAt: inFuture }, { lifetime: 0, held: 0 }));
assert.deepEqual(fresh0.verdict, { kind: "entitled", cost: "trial" });
assert.equal(fresh0.tenantKey, "cost.trial");
assert.equal(fresh0.freshTrial, true);
assert.equal(line(fresh0, "Rôle"), "user");
assert.equal(line(fresh0, "Statut"), "trialing");
assert.equal(line(fresh0, "Fin d'essai"), "2026-12-25 10:00 UTC");
assert.equal(line(fresh0, "Essai relancé par un admin"), "jamais");
assert.equal(line(fresh0, "Numéros pris (depuis toujours)"), "0");
assert.equal(line(fresh0, "Numéros détenus"), "0");

// Running trial, ONE lifetime claim: refused trial_used, the button (one more number).
const used = numberStandingView(facts({ role: "user", subscriptionStatus: "trialing", trialEndsAt: inFuture }, { lifetime: 1, held: 0 }));
assert.deepEqual(used.verdict, { kind: "refused", code: "number_entitlement_trial_used" });
assert.equal(used.tenantKey, "claim.number_entitlement_trial_used");
assert.match(used.verdictText, /essai a déjà servi son numéro/);
assert.equal(used.freshTrial, true);
assert.equal(line(used, /^Numéros pris/), "1");

// After an admin fresh trial: the lifetime counts from the restart (0 here),
// the old number still held: entitled again; the counter says "since the restart".
const restarted = new Date(NOW.getTime() - DAY);
const after = numberStandingView(
  facts({ role: "user", subscriptionStatus: "trialing", trialEndsAt: inFuture, trialRestartedAt: restarted }, { lifetime: 0, held: 1 }),
);
assert.deepEqual(after.verdict, { kind: "entitled", cost: "trial" });
assert.equal(line(after, "Essai relancé par un admin"), "2026-12-14 10:00 UTC");
assert.equal(line(after, "Numéros pris depuis la relance"), "0");
assert.equal(line(after, "Numéros pris (depuis toujours)"), undefined, "the counter's label follows the restart");
assert.equal(line(after, "Numéros détenus"), "1");

// Trialing past its end (the cron has not paused it yet): account_inactive; the route accepts (trialing).
const pastEnd = numberStandingView(
  facts({ role: "user", subscriptionStatus: "trialing", trialEndsAt: new Date(NOW.getTime() - 1000) }, { lifetime: 0, held: 0 }),
);
assert.deepEqual(pastEnd.verdict, { kind: "refused", code: "account_inactive" });
assert.equal(pastEnd.tenantKey, "claim.account_inactive");
assert.equal(pastEnd.freshTrial, true);

// Active reception plan: no connect plan → number_entitlement_none; a paid account → no button.
const reception = numberStandingView(
  facts({ role: "user", subscriptionStatus: "active", site: "reception", trialEndsAt: null, products: { base: "reception", addons: [] } }, { lifetime: 0, held: 0 }),
);
assert.deepEqual(reception.verdict, { kind: "refused", code: "number_entitlement_none" });
assert.equal(reception.freshTrial, false);

// Admin role (even trialing, even with a used number): the gate is skipped, no tenant sentence, no button.
const admin = numberStandingView(facts({ role: "admin", subscriptionStatus: "trialing", trialEndsAt: inFuture }, { lifetime: 3, held: 2 }));
assert.deepEqual(admin.verdict, { kind: "skipped" });
assert.match(admin.verdictText, /Compte admin : la vérification des numéros ne s'applique pas/);
assert.equal(admin.tenantKey, null);
assert.equal(admin.freshTrial, false);
assert.equal(line(admin, "Rôle"), "admin");

// Paused trial: account_inactive; the route accepts trial_paused → the button.
const paused = numberStandingView(
  facts({ role: "user", subscriptionStatus: "trial_paused", trialEndsAt: new Date(NOW.getTime() - 3 * DAY) }, { lifetime: 1, held: 1 }),
);
assert.deepEqual(paused.verdict, { kind: "refused", code: "account_inactive" });
assert.equal(paused.freshTrial, true);

// Canceled: no button. Unknown site: the route refuses → no button.
assert.equal(numberStandingView(facts({ role: "user", subscriptionStatus: "canceled", trialEndsAt: null }, { lifetime: 0, held: 0 })).freshTrial, false);
assert.equal(
  numberStandingView(facts({ role: "user", subscriptionStatus: "trialing", site: "elsewhere", trialEndsAt: inFuture }, { lifetime: 0, held: 0 })).freshTrial,
  false,
);
// A null role reads as a tenant.
assert.equal(numberStandingView(facts({ role: null, subscriptionStatus: "trialing", trialEndsAt: inFuture }, { lifetime: 0, held: 0 })).freshTrial, true);

// ── 2. The fresh-trial words ────────────────────────────────────────────
{
  const confirm = freshTrialConfirmText("Vox Tamara");
  assert.match(confirm, /minutes d'essai/, "the confirm says the trial minutes restart too");
  assert.match(confirm, /un numéro de plus/);
  assert.match(confirm, /du site Vox Tamara/, "SITE8: the account's site");
  assert.equal(adminInstant(null), "—");
  const end = (iso: string) => adminInstant(new Date(iso));
  assert.equal(freshTrialOutcomeText(200, { ok: true, trialEndsAt: "2026-12-29T10:00:00.000Z" }, end), "Essai relancé : il se termine le 2026-12-29 10:00 UTC.");
  assert.match(freshTrialOutcomeText(409, { error: "not_a_trial_account" }, end), /^Refusé : ce n'est pas un compte d'essai/);
  assert.equal(freshTrialOutcomeText(404, { error: "user_not_found" }, end), "Échec : ce compte n'existe plus.");
  assert.match(freshTrialOutcomeText(401, { error: "unauthorized" }, end), /session admin a expiré/);
  assert.equal(freshTrialOutcomeText(500, {}, end), "Échec : erreur 500.");
  assert.match(freshTrialOutcomeText(null, null, end), /connexion a été interrompue/);
}

// ── 3. The block's render ───────────────────────────────────────────────
{
  const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
  const render = (view: NumberStandingView) =>
    renderToStaticMarkup(
      createElement(
        AppRouterContext.Provider,
        { value: ROUTER as never },
        createElement(NumberStandingBlock, { userId: "00000000-0000-4000-8000-000000000001", siteName: "Vox Tamara", view }),
      ),
    );
  const text = (html: string) =>
    html
      .replace(/<[^>]+>/g, " ")
      .replace(/&#x27;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " ");

  // The refusal sentence is the wizard's own message (no copied text).
  assert.equal(tenantNumberSentence("claim.number_entitlement_trial_used"), WIZ.claim.number_entitlement_trial_used);
  assert.equal(tenantNumberSentence("cost.trial"), WIZ.cost.trial);
  assert.equal(tenantNumberSentence(null), null);
  assert.equal(tenantNumberSentence("claim.no_such_code"), null);

  const usedHtml = render(used);
  assert.ok(text(usedHtml).includes(`« ${WIZ.claim.number_entitlement_trial_used} »`), "the tenant's refusal sentence, from messages/vox/fr.json");
  assert.match(usedHtml, /data-verdict="number_entitlement_trial_used"/);
  assert.match(usedHtml, /data-fresh-trial=""/, "presence: a used trial shows the button");
  assert.ok(text(usedHtml).includes("Relancer un essai complet"));

  const inactiveHtml = render(pastEnd);
  assert.ok(text(inactiveHtml).includes(WIZ.claim.account_inactive));

  const freshHtml = render(fresh0);
  assert.ok(text(freshHtml).includes(WIZ.cost.trial), "entitled: the cost line the tenant sees");

  const adminHtml = render(admin);
  assert.match(adminHtml, /data-number-standing="skipped"/);
  assert.ok(text(adminHtml).includes("Compte admin : la vérification des numéros ne s'applique pas"));
  assert.doesNotMatch(adminHtml, /data-fresh-trial/, "absence: an admin account has no button");
  assert.doesNotMatch(adminHtml, /data-tenant-sentence/);
  assert.doesNotMatch(render(reception), /data-fresh-trial/, "absence: a paid account has no button");
  // The facts are on the page.
  assert.ok(text(usedHtml).includes("trialing") && text(usedHtml).includes("2026-12-25 10:00 UTC"));
}

// ── 4. Admin-only, and one rule with the route ──────────────────────────
{
  const code = (rel: string) => read(rel).replace(/^\s*(\/\/|\*|\/\*).*$/gm, "");
  const importers = (needle: RegExp): string[] => {
    const out: string[] = [];
    for (const dir of ["app", "components", "lib"]) {
      for (const e of readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })) {
        if (!e.isFile() || !/\.(ts|tsx)$/.test(e.name)) continue;
        const rel = path.relative(ROOT, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join("/");
        if (needle.test(code(rel))) out.push(rel);
      }
    }
    return out.sort();
  };
  // Presence control: the sensor sees the admin page that uses both.
  assert.deepEqual(importers(/\bloadAdminNumberStanding\b/), ["app/admin/users/[userId]/agent/page.tsx", "lib/connectors/number-cost.ts"]);
  assert.deepEqual(importers(/from "\.\.?\/(?:\.\.\/)?NumberStandingBlock"/), ["app/admin/users/[userId]/agent/page.tsx"]);
  assert.deepEqual(importers(/\bFreshTrialControl\b/), ["app/admin/users/[userId]/FreshTrialControl.tsx", "app/admin/users/[userId]/NumberStandingBlock.tsx"]);
  const page = code("app/admin/users/[userId]/agent/page.tsx");
  const guard = page.indexOf("await requireAdminPage()");
  assert.ok(guard > 0 && guard < page.indexOf("loadAdminNumberStanding(userId)"), "the admin guard runs before the loader");
  // The route keeps the ONE acceptance rule the button follows.
  const route = code("lib/trial-override.ts");
  assert.match(route, /freshTrialSite\(\{ role: u\.role, subscriptionStatus: u\.subscription_status, site: u\.site \}\)/);
  assert.doesNotMatch(route, /TRIAL_PAUSED_STATUS|isSite\(/, "no second copy of the rule in the route");
}

console.log("admin-number-standing: passed");
