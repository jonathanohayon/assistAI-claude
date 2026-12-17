// Reception's full-screen gate: the SUBSCRIPTION variant (a paid account past its grace, VP 18/12) next
// to today's trial variant. Every gate kind × paused × checkout open / closed × fr / en / he, through the
// real catalogue. The subscription variant never says « essai » / trial, and promises nothing about the
// number (no release rule exists yet: tamaraVlad, from code), while « settings kept » is true (nothing
// purges an expired paid account).
import assert from "node:assert/strict";

import { gateHeadingKey, gateSubtitle, type GateKind } from "../../app/[locale]/dashboard/billing/trial-expired-gate";
import en from "../../messages/en.json";
import fr from "../../messages/fr.json";
import he from "../../messages/he.json";

const CAT = { fr: fr.DashboardBilling, en: en.DashboardBilling, he: he.DashboardBilling } as const;
type L = keyof typeof CAT;
const t = (l: L) => (k: string) => {
  const v = (CAT[l] as Record<string, string>)[k];
  assert.ok(typeof v === "string" && v.length > 0, `${l}: key ${k} exists`);
  return v;
};
const TRIAL_WORDS: Record<L, RegExp> = { fr: /essai/i, en: /\btrial\b/i, he: /ניסיון/ };
const NUMBER_WORDS: Record<L, RegExp> = { fr: /numéro/i, en: /\bnumber\b/i, he: /מספר/ };

// VP's wording, verbatim.
const W = {
  fr: ["Votre abonnement a expiré", "Votre assistant ne répond plus aux appels. Choisissez une formule pour le réactiver. Vos réglages sont conservés.", "Votre assistant ne répond plus aux appels. Vos réglages sont conservés."],
  en: ["Your subscription has expired", "Your assistant no longer answers calls. Choose a plan to reactivate it. Your settings are kept.", "Your assistant no longer answers calls. Your settings are kept."],
  he: ["תוקף המנוי שלכם פג", "העוזר שלכם כבר לא עונה לשיחות. בחרו חבילה כדי להפעיל אותו מחדש. ההגדרות שלכם נשמרות.", "העוזר שלכם כבר לא עונה לשיחות. ההגדרות שלכם נשמרות."],
} as const;

for (const l of ["fr", "en", "he"] as const) {
  for (const paused of [false, true]) {
    for (const open of [true, false]) {
      const where = `${l} paused=${paused} checkout=${open ? "open" : "closed"}`;
      // SUBSCRIPTION: its own heading + subtitle, whatever `paused` says.
      const heading = t(l)(gateHeadingKey(paused, "subscription"));
      const sub = gateSubtitle(paused, open, t(l), "subscription");
      assert.equal(heading, W[l][0], `${where}: subscription heading`);
      assert.equal(sub, open ? W[l][1] : W[l][2], `${where}: subscription subtitle`);
      for (const s of [heading, sub ?? ""]) {
        assert.doesNotMatch(s, TRIAL_WORDS[l], `${where}: never « essai » on a paid account`);
        assert.doesNotMatch(s, NUMBER_WORDS[l], `${where}: nothing promised about the number`);
      }
      // « Choose a plan » only while the checkout is open (never a pay push it can't honour).
      assert.equal(sub!.includes(W[l][1].split(". ")[1]), open, `${where}: « choose a plan » iff checkout open`);
      // TRIAL: today's behaviour, byte-identical (the default kind too).
      const trialHeading = t(l)(gateHeadingKey(paused, "trial"));
      assert.equal(trialHeading, t(l)(paused ? "gatePausedHeading" : "gateHeading"), `${where}: trial heading unchanged`);
      assert.equal(gateHeadingKey(paused), gateHeadingKey(paused, "trial"), `${where}: default kind = trial`);
      assert.equal(gateSubtitle(paused, open, t(l)), gateSubtitle(paused, open, t(l), "trial" as GateKind), `${where}: default subtitle = trial`);
      // Presence: the trial variant DOES speak of the trial, so the « no essai » check can see it.
      assert.match(trialHeading, TRIAL_WORDS[l], `presence ${where}: the trial heading says « essai »`);
    }
  }
}
console.log("gate-subscription-variant: subscription heading + subtitle in both checkout states (fr / en / he), no « essai », no number promise; trial unchanged");
