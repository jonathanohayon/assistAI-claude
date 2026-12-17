// Owner pages never print a raw enum as text (VP 18/12): the settings page's « · trialing » (the raw
// subscription status) and its « Rôle » row (the raw `user` / `admin`). Renders the page's two lines for
// every status × fr / en / he × owner / admin; a source guard pins that the page uses them and prints
// no raw `{me.role}` / `{me.subscriptionStatus}`. Presence: today's rendering (the raw values) → red.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { STATUS_LABEL_KEY, statusLabelKey } from "../../app/[locale]/dashboard/billing/status-label";
import { RoleRow, SubscriptionLine } from "../../app/[locale]/dashboard/settings/account-lines";
import en from "../../messages/en.json";
import fr from "../../messages/fr.json";
import he from "../../messages/he.json";

const CAT = { fr, en, he } as const;
const STATUSES = Object.keys(STATUS_LABEL_KEY);
// Every raw value that must never be owner TEXT (HTML tags / attributes stripped before the check).
const RAW = [...STATUSES, "user", "admin", "owner", "monthly", "annual", "whatsapp", "global", "premium"];
const text = (html: string) => html.replace(/<[^>]+>/g, " ");
// A raw value is flagged unless the rendered word IS the locale's own catalogue word (English « Active »).
const rawIn = (html: string, ownWords: readonly string[] = []) => {
  const t = ownWords.reduce((acc, w) => acc.split(w).join(" "), text(html));
  return RAW.filter((r) => new RegExp(`(^|[^\\p{L}_])${r}($|[^\\p{L}_])`, "iu").test(t));
};

let rendered = 0;
for (const l of ["fr", "en", "he"] as const) {
  const billing = CAT[l].DashboardBilling as Record<string, string>;
  const settings = CAT[l].DashboardSettings as Record<string, string>;
  for (const status of [...STATUSES, "some_future_status", null]) {
    const html = renderToStaticMarkup(
      createElement(SubscriptionLine, { currentPlanLabel: settings.currentPlan, planName: "Réceptionniste", status, statusWord: (k) => billing[k] }) as ReactElement,
    );
    assert.deepEqual(rawIn(html, Object.values(STATUS_LABEL_KEY).map((k) => billing[k])), [], `${l} status=${status}: no raw value (${text(html).trim()})`);
    const key = statusLabelKey(status);
    if (key) assert.ok(html.includes(billing[key]), `${l} ${status}: its catalogue word « ${billing[key]} »`);
    else assert.ok(!html.includes("·"), `${l} ${status}: an unknown status is omitted (no « · »)`);
    rendered++;
  }
  // The role row: owners never see it; an admin does.
  assert.equal(renderToStaticMarkup(createElement(RoleRow, { role: "user", label: settings.profileRole }) as ReactElement), "", `${l}: no role row for an owner`);
  assert.equal(renderToStaticMarkup(createElement(RoleRow, { role: null, label: settings.profileRole }) as ReactElement), "", `${l}: no role row with no role`);
  assert.ok(renderToStaticMarkup(createElement(RoleRow, { role: "admin", label: settings.profileRole }) as ReactElement).includes("admin"), `${l}: an admin keeps it`);
}
// Presence: today's line (« · trialing ») and today's role row (« user ») are caught.
assert.deepEqual(rawIn(`<p>Formule actuelle : <span>Réceptionniste</span> · trialing</p>`), ["trialing"], "presence: today's « · trialing » → red");
assert.deepEqual(rawIn(`<dd class="capitalize">user</dd>`), ["user"], "presence: today's role row → red");
// The check reads TEXT, not markup: an attribute value is not owner text.
assert.deepEqual(rawIn(`<p data-x="trialing">Essai</p>`), [], "an attribute value is not text");

// Source guard: the page uses the two lines and prints no raw value.
const page = readFileSync("app/[locale]/dashboard/settings/page.tsx", "utf8");
assert.match(page, /<RoleRow role=\{me\.role\}/, "settings: the role row goes through RoleRow");
assert.match(page, /<SubscriptionLine [^>]*status=\{me\.subscriptionStatus\}/, "settings: the status goes through SubscriptionLine");
// A JSX CHILD (not an attribute value: `role={me.role}` passes the value to a component that words it).
const RAW_CHILD = /(?<!=)\{\s*me\.(role|subscriptionStatus|subscriptionPlan)\s*\}/;
assert.doesNotMatch(page, RAW_CHILD, "settings: no raw {me.role} / {me.subscriptionStatus} / {me.subscriptionPlan} as text");
assert.match("<dd>\n  {me.role}\n</dd>", RAW_CHILD, "presence: today's {me.role} child → red");
assert.doesNotMatch("<RoleRow role={me.role} />", RAW_CHILD, "an attribute value is not a child");
// Billing shares the one map (no second copy).
const client = readFileSync("app/[locale]/dashboard/billing/client.tsx", "utf8");
assert.match(client, /import \{ STATUS_LABEL_KEY \} from "\.\/status-label"/, "billing: the shared map");
assert.doesNotMatch(client, /const STATUS_LABEL_KEY = \{/, "billing: no local copy of the map");

console.log(`settings-no-raw-enums: ${rendered} subscription lines (every status + an unknown + none × fr / en / he), the role row owner / admin; no raw enum as text; presence: today's « · trialing » / « user » → red`);
