// V0b: SecretField, secrets are write-only (components/vox/SecretField.tsx).
//   - state="set" renders the label, "Défini"/"Set" and "Régénérer"/"Regenerate",
//     and NO value: the type has no value in that mode (the @ts-expect-error
//     lines below fail `tsc` if it ever accepts one);
//   - state="revealed" renders the CopyField with the value and the one-time line;
//   - both locales.
// Mock data only (whsec_mock_…). Run with:  npx tsx scripts/tests/vox-secret-field.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";

import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { voxMessages, VOX_MESSAGES } from "../../components/vox/i18n";
import { VOX_LOCALES } from "../../components/vox/locales";
import { SecretField, type SecretFieldProps } from "../../components/vox/SecretField";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const noop = () => {};
const MOCK = "whsec_mock_7c1e9a40b2d85f63e04a";

// ── Types: no value in state="set" ──────────────────────────────────────────
const okSet: SecretFieldProps = { state: "set", label: "Secret", onRegenerate: noop };
const okRevealed: SecretFieldProps = { state: "revealed", label: "Secret", value: MOCK };
// @ts-expect-error state="set" has no value prop
const badSet: SecretFieldProps = { state: "set", label: "Secret", onRegenerate: noop, value: MOCK };
// @ts-expect-error state="set" has no value even through a spread
const badSpread: SecretFieldProps = { ...{ state: "set" as const, label: "Secret", onRegenerate: noop }, ...{ value: MOCK } };
// @ts-expect-error state="revealed" requires the value
const badRevealed: SecretFieldProps = { state: "revealed", label: "Secret" };
// @ts-expect-error state="set" requires onRegenerate
const badNoRegen: SecretFieldProps = { state: "set", label: "Secret" };
void [badSet, badSpread, badRevealed, badNoRegen];

const render = (locale: (typeof VOX_LOCALES)[number], props: SecretFieldProps) =>
  renderToStaticMarkup(h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(SecretField, props)));

for (const locale of VOX_LOCALES) {
  const K = VOX_MESSAGES[locale].Vox.kit;
  // set: label + status + button, nothing that looks like a value.
  const set = render(locale, okSet);
  assert.match(set, /^<div class="vx-field vx-field--wide" data-state="set"><span class="vx-field__label" id="([^"]+)-label">Secret<\/span>/);
  assert.ok(set.includes(`>${K.secretSet}</output>`), `${locale}: set status`);
  assert.match(set, new RegExp(`<button type="button" class="vx-btn vx-btn--secondary vx-btn--sm" aria-describedby="[^"]+-label">${K.regenerate}</button>`), `${locale}: regenerate button`);
  assert.doesNotMatch(set, /whsec|vx-copy__value|Copier|>Copy</, `${locale}: no value, no copy button`);
  assert.doesNotMatch(set, new RegExp(K.secretOnce.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "&#x27;")), `${locale}: no one-time line in set`);
  // Even a value smuggled past the type (as any) is never rendered.
  const smuggled = render(locale, { ...okSet, value: MOCK } as unknown as SecretFieldProps);
  assert.doesNotMatch(smuggled, /whsec/, `${locale}: set never renders a value`);
  // revealed: the CopyField with the value + the one-time line, no regenerate.
  const rev = render(locale, okRevealed);
  assert.match(rev, /^<div data-state="revealed"><div class="vx-field vx-field--wide">/);
  assert.ok(rev.includes(`>${MOCK}</output>`), `${locale}: value shown once`);
  assert.ok(rev.includes(`>${K.copy}</button>`), `${locale}: copy button`);
  assert.ok(rev.includes(`<p class="vx-field__help">${K.secretOnce.replace(/'/g, "&#x27;")}</p>`), `${locale}: one-time line`);
  assert.ok(!rev.includes(`>${K.regenerate}<`), `${locale}: no regenerate in revealed`);
  assert.doesNotMatch(rev, /MISSING_MESSAGE|Vox\.kit\./);
}
assert.equal(VOX_MESSAGES.fr.Vox.kit.secretSet, "Défini");
assert.equal(VOX_MESSAGES.fr.Vox.kit.regenerate, "Régénérer");
assert.equal(VOX_MESSAGES.fr.Vox.kit.secretOnce, "Copiez-le maintenant : il ne sera plus affiché.");
assert.equal(VOX_MESSAGES.en.Vox.kit.secretSet, "Set");
assert.equal(VOX_MESSAGES.en.Vox.kit.regenerate, "Regenerate");
assert.equal(VOX_MESSAGES.en.Vox.kit.secretOnce, "Copy it now: it won't be shown again.");

console.log("vox-secret-field: all assertions passed");
