// One function writes the amounts (lib/money.ts): the reader's language decides, paid amounts are written exactly, and no
// other file puts a "€" or a "₪" beside a number by hand. Run with: npx tsx scripts/tests/money-writing.test.ts
import { sentEmails } from "./lib/email-render-harness";

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

import { sendSubscriptionConfirmationEmail } from "../../lib/email";
import { formatMoney } from "../../lib/money";
import { formatOrderAmount } from "../../lib/order-email";
import { DEFAULT_PLAN_PRICING, resolvePrice } from "../../lib/plan-pricing";
import { PLANS } from "../../lib/plans";
import { formatRate } from "../../lib/usage-warnings";

const root = new URL("../../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), "utf8");

async function main() {
  // 1. Exact writing, invisible marks included.
  for (const [amount, currency, locale, want] of [
    [1690, "EUR", "fr", "1\u202f690\u00a0€"],
    [1690, "EUR", "en", "€1,690"],
    [1690, "ILS", "he", "\u200f1,690\u00a0\u200f₪"],
    [89.9, "EUR", "fr", "89,90\u00a0€"],
    [89.9, "EUR", "en", "€89.90"],
    [349.9, "ILS", "he", "\u200f349.90\u00a0\u200f₪"],
    [349, "ILS", "fr", "349\u00a0₪"],
    [0, "EUR", "en", "€0"],
  ] as const)
    assert.equal(formatMoney(amount, currency, locale), want, `${amount} ${currency} ${locale}`);
  assert.equal(formatMoney(1.5, "ILS", "fr", true), "1,50\u00a0₪");
  assert.equal(formatMoney(2, "EUR", "en", true), "€2.00");
  assert.equal(formatMoney(89, "EUR", "xx"), formatMoney(89, "EUR", "fr"));

  // 2. What is written is what is charged (lib/hyp.ts sends `toFixed(2)`), in every language.
  const back = (s: string, l: string) => Number((l === "fr" ? s.replace(/[^\d,]/g, "").replace(",", ".") : s.replace(/[^\d.]/g, ""))).toFixed(2);
  for (const l of ["fr", "en", "he"])
    for (const { key } of PLANS)
      for (const period of ["monthly", "annual"] as const)
        for (const currency of ["EUR", "ILS"] as const)
          for (const extra of [0, 0.9, 0.05, 0.99, 1000.5]) {
            const n = resolvePrice(DEFAULT_PLAN_PRICING, key, period, currency) + extra;
            assert.equal(back(formatMoney(n, currency, l), l), n.toFixed(2), `${l} ${n} ${currency}`);
          }

  // 3. The e-mails: exact amount, in the text and in the HTML; right-to-left in Hebrew.
  assert.equal(formatOrderAmount(227.5, "EUR", "en"), "€227.50");
  assert.equal(formatRate(0.9, "ILS", "he"), "\u200f0.90\u00a0\u200f₪");
  process.env.EMAIL_FROM = "Test <noreply@example.com>";
  for (const [locale, currency, want] of [["fr", "EUR", "1\u202f690,50\u00a0€"], ["en", "EUR", "€1,690.50"], ["he", "ILS", "\u200f1,690.50\u00a0\u200f₪"]] as const) {
    const before = sentEmails.length;
    await sendSubscriptionConfirmationEmail("a@example.com", { planKey: "global", period: "annual", amount: 1690.5, currency, locale, site: "reception" });
    const mail = sentEmails.at(-1) as unknown as { text: string; html: string };
    assert.equal(sentEmails.length, before + 1);
    assert.ok(mail.text.includes(` ${want}\n`) && mail.html.includes(`>${want}</td>`), `${locale}: ${want}`);
    assert.ok(mail.html.includes(`dir="${locale === "he" ? "rtl" : "ltr"}"`), locale);
  }

  // 4. Nowhere else. Each exception says why; one that no longer writes a sign must leave the list.
  const EXCEPT: Record<string, string> = {
    "app/[locale]/dashboard-preview/page.tsx": "a sample business's own price list",
    "app/[locale]/dashboard/website-scan-wizard.tsx": "a customer's own services, in shekels",
    "app/[locale]/dashboard/config/formatting.ts": "a customer's own services, in shekels",
    "lib/business.ts": "a customer's own services, read by the agent",
    "lib/knowledge/outbound-sheet.ts": "a customer's own services, read by the agent",
    "lib/knowledge/learn.ts": "instructions to a model",
    "lib/website-scan/agents.ts": "instructions to a model",
    "lib/sample-agent-coffee.ts": "reads prices, writes none",
    "app/[locale]/dashboard/campaigns/upsell-modal.tsx": "the campaigns window",
    "lib/landing-currency.ts": "the currency menu's signs",
    "components/marketing/CurrencyContext.tsx": "the currency menu's signs",
  };
  const files = ["app", "components", "lib"].flatMap((d) => (readdirSync(new URL(d, root), { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => `${d}/${f}`));
  assert.ok(files.length > 500);
  const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "");
  const hand = (s: string) => /[€₪]|style: ?["']currency["']/.test(code(s));
  assert.ok(hand('`${n} ₪`') && hand('{ style: "currency" }') && !hand("// 89 €\n/* 9 ₪ */"), "the control sees a sign, and only outside comments");
  const found = files.filter((f) => !/^(app\/admin|app\/api\/admin|lib\/admin)/.test(f) && f !== "lib/money.ts" && hand(read(f))).sort();
  assert.deepEqual(found, Object.keys(EXCEPT).sort(), "amounts are written by formatMoney (lib/money.ts)");
  for (const f of ["messages/fr.json", "messages/en.json", "messages/he.json", "messages/vox/fr.json", "messages/vox/en.json"]) {
    const signs = [...read(f).matchAll(/"([^"]+)": "[^"]*(?:\} ?[€₪]|[€₪] ?\{)[^"]*"/g)].map((m) => m[1]);
    assert.deepEqual(signs, f.startsWith("messages/vox/") ? [] : ["price"], `${f}: only a customer's own services keep a sign in the text`);
  }
  console.log("money-writing: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
