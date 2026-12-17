// Reception's account-deletion box states what survives a deletion (VP 18/12, with tamaraVlad's
// PR 1 + PR 2): payment and number records are kept, without the owner's name or e-mail address.
// Verbatim per locale; the Hebrew is SINGULAR like the box's other two sentences (VP's choice a).
import assert from "node:assert/strict";
import en from "../../messages/en.json";
import fr from "../../messages/fr.json";
import he from "../../messages/he.json";

const SENTENCE = {
  fr: "Les enregistrements de vos paiements et de vos numéros (montants, dates, références de transaction) sont conservés, sans votre nom ni votre adresse e-mail.",
  en: "Your payment and number records (amounts, dates, transaction references) are kept, without your name or e-mail address.",
  he: "רישומי התשלומים והמספרים שלך (סכומים, תאריכים ואסמכתאות עסקה) נשמרים, ללא שמך וללא כתובת האימייל שלך.",
} as const;
// VP 18/12: the e-mail fingerprint (trial_history keeps an HMAC of the address, no id: tamaraVlad's list),
// after the payment / number sentence, before the closing « irreversible » one.
const FINGERPRINT = {
  fr: "Une empreinte codée de votre adresse e-mail est conservée, uniquement pour qu'elle ne puisse pas ouvrir un nouvel essai.",
  en: "A coded fingerprint of your e-mail address is kept, only so that it can't start a new trial.",
  he: "טביעת אצבע מקודדת של כתובת האימייל שלך נשמרת, רק כדי שלא ניתן יהיה לפתוח איתה תקופת ניסיון חדשה.",
} as const;
const BOX = { fr: fr.DashboardSettings.dangerDesc, en: en.DashboardSettings.dangerDesc, he: he.DashboardSettings.dangerDesc };

for (const l of ["fr", "en", "he"] as const) {
  assert.ok(BOX[l].includes(SENTENCE[l]), `${l}: the deletion box states what is kept`);
  // Presence: the box without it → the check fails.
  assert.ok(!BOX[l].replace(SENTENCE[l], "").includes(SENTENCE[l]), `${l}: presence control`);
  assert.ok(BOX[l].includes(FINGERPRINT[l]), `${l}: the e-mail fingerprint sentence`);
  assert.ok(BOX[l].indexOf(SENTENCE[l]) < BOX[l].indexOf(FINGERPRINT[l]), `${l}: fingerprint AFTER the payment / number sentence`);
  // It sits before the box's closing « irreversible » sentence.
  assert.ok(BOX[l].indexOf(FINGERPRINT[l]) + FINGERPRINT[l].length < BOX[l].length, `${l}: the fingerprint is not the last sentence (the irreversible one closes the box)`);
  // No absolute claim the records can't support (VP: say what is NOT kept, never « no personal data »).
  for (const banned of ["aucune donnée personnelle", "no personal", "ללא פרטים אישיים"]) assert.ok(!BOX[l].includes(banned), `${l}: no « ${banned} »`);
}
// The Hebrew register: the box is singular throughout (« שלך »), never the plural « שלכם ».
assert.ok(!BOX.he.includes("שלכם"), "he: one register in the box (singular)");
assert.ok(BOX.he.replace("שלך", "שלכם").includes("שלכם"), "he: presence control for the register check");
console.log("deletion-retention-copy: reception's deletion box states the kept records in fr / en / he (singular he)");
