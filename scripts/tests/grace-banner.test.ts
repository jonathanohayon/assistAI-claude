// The grace banner's pure part (lib/grace-banner.ts) and its strings (VP 18/12, verbatim).
import assert from "node:assert/strict";

import { graceAction, graceEndsLabel } from "../../lib/grace-banner";
import en from "../../messages/en.json";
import fr from "../../messages/fr.json";
import he from "../../messages/he.json";
import voxEn from "../../messages/vox/en.json";
import voxFr from "../../messages/vox/fr.json";

// 1. {date} in the ACCOUNT's zone: 23:30 UTC on 20/12 is already 21/12 at 01:30 in Asia/Jerusalem (UTC+2).
const AT = "2026-12-20T23:30:00.000Z";
const jer = graceEndsLabel(AT, "fr", "Asia/Jerusalem");
assert.ok(jer.includes("21 décembre") && jer.includes("01:30"), `fr, Jerusalem: the next day (${jer})`);
// Presence: the server's UTC reads the previous day → the check above would fail on it.
const utc = graceEndsLabel(AT, "fr", "UTC");
assert.ok(utc.includes("20 décembre") && utc.includes("23:30"), `presence: UTC is the previous day (${utc})`);
assert.notEqual(jer, utc);
// Another account zone is honoured too (a reception account set to Europe/Paris: 00:30 on the 21st).
assert.ok(graceEndsLabel(AT, "fr", "Europe/Paris").includes("21 décembre"), "Europe/Paris: the 21st");
for (const l of ["en", "he"] as const) assert.ok(graceEndsLabel(AT, l, "Asia/Jerusalem").length > 0, `${l}: formats`);
// A Date and its ISO string give the same label.
assert.equal(graceEndsLabel(new Date(AT), "en", "Asia/Jerusalem"), graceEndsLabel(AT, "en", "Asia/Jerusalem"));

// 2. The action is TRUE for the account: online checkout open → the billing page; closed → the support
//    contact (never a « Renouveler » link to a page with no pay button); closed and no contact → none.
assert.deepEqual(graceAction(true, "/fr/dashboard/billing", "https://wa.me/33199000123"), { kind: "renew", href: "/fr/dashboard/billing" });
assert.deepEqual(graceAction(false, "/fr/dashboard/billing", "https://wa.me/33199000123"), { kind: "contact", href: "https://wa.me/33199000123" });
assert.equal(graceAction(false, "/fr/dashboard/billing", null), null);

// 3. VP's wording, verbatim (he plural, « תוקף המנוי שלכם פג »); vox = the same fr / en.
const W = {
  fr: {
    graceText: "Votre abonnement a expiré. Votre assistant répond encore aux appels entrants jusqu'au {date} : renouvelez-le pour qu'ils ne s'interrompent pas.",
    graceRenew: "Renouveler l'abonnement",
    graceContact: "Contactez-nous pour le renouveler",
  },
  en: { graceText: "Your subscription has expired. Your assistant still answers incoming calls until {date}: renew it so they don't stop.", graceRenew: "Renew the subscription", graceContact: "Contact us to renew it" },
  he: { graceText: "תוקף המנוי שלכם פג. העוזר שלכם עדיין עונה לשיחות נכנסות עד {date}: חדשו אותו כדי שלא ייפסקו.", graceRenew: "חידוש המנוי", graceContact: "צרו איתנו קשר כדי לחדש אותו" },
} as const;
const RECEPTION = { fr: fr.DashboardBilling, en: en.DashboardBilling, he: he.DashboardBilling };
for (const l of ["fr", "en", "he"] as const) for (const k of ["graceText", "graceRenew", "graceContact"] as const) assert.equal(RECEPTION[l][k], W[l][k], `reception ${l} ${k}`);
const VOX = { fr: voxFr.Vox.account.billing.plan, en: voxEn.Vox.account.billing.plan };
for (const l of ["fr", "en"] as const) for (const k of ["graceText", "graceRenew", "graceContact"] as const) assert.equal(VOX[l][k], W[l][k], `vox ${l} ${k}`);
assert.ok(!RECEPTION.he.graceText.includes("שלך "), "he: plural throughout");

console.log("grace-banner: the account's zone across a day boundary (UTC presence), the true action in both checkout states, VP's wording");
