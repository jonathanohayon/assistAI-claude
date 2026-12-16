// The control-order helpers of the voice « nothing lost » units (moved here from
// scripts/tests/voice-module-reception-order.test.ts, unchanged, so the three surfaces share them):
//   controls(html): every control's role + accessible name, in document order;
//   sections(list): split at the two disclosures (top / « Plus de réglages » / « Réglages développeur »);
//   compare(today, module): the lost controls, whether the kept ones keep today's order, the module's additions.
import assert from "node:assert/strict";

export interface Control {
  role: string;
  name: string;
}
const strip = (s: string) =>
  s
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
export function controls(html: string): Control[] {
  const labelFor = new Map<string, string>();
  for (const m of html.matchAll(/<label[^>]*\bfor="([^"]+)"[^>]*>([\s\S]*?)<\/label>/g)) labelFor.set(m[1], strip(m[2]));
  const textOfId = (id: string) => {
    const m = new RegExp(`<([a-z0-9]+)[^>]*\\bid="${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>([\\s\\S]*?)</\\1>`).exec(html);
    return m ? strip(m[2]) : "";
  };
  const out: Control[] = [];
  for (const m of html.matchAll(/<(select|input|textarea|button|a)\b([^>]*)>/g)) {
    const [, tag, attrs] = m;
    const at = (k: string) => new RegExp(`\\b${k}="([^"]*)"`).exec(attrs)?.[1];
    const type = at("type");
    if (tag === "input" && type === "hidden") continue;
    let name = at("aria-label") ?? "";
    if (!name && at("aria-labelledby")) name = at("aria-labelledby")!.split(/\s+/).map(textOfId).join(" ").trim();
    if (!name && at("id") && labelFor.has(at("id")!)) name = labelFor.get(at("id")!)!;
    if (!name && (tag === "button" || tag === "a")) {
      const end = html.indexOf(`</${tag}>`, m.index!);
      name = strip(html.slice(m.index! + m[0].length, end));
    }
    if (!name) {
      // An input inside its <label> (implicit label).
      const before = html.slice(0, m.index!);
      const open = before.lastIndexOf("<label");
      if (open >= 0 && before.indexOf("</label>", open) < 0) name = strip(html.slice(open, html.indexOf("</label>", m.index!)).replace(/<label[^>]*>/, ""));
    }
    const role =
      at("role") ??
      (tag === "select"
        ? "combobox"
        : tag === "textarea"
          ? "textbox"
          : tag === "a"
            ? "link"
            : tag === "button"
              ? "button"
              : type === "range"
                ? "slider"
                : type === "number"
                  ? "spinbutton"
                  : type === "checkbox"
                    ? "checkbox"
                    : "textbox");
    out.push({ role, name });
  }
  return out;
}
export const key = (c: Control) => `${c.role} « ${c.name} »`;

/**
 * Splits a control list at the two disclosure buttons: top / more / developer. `developer: "absent"` (a viewer
 * with no « Réglages développeur »): the developer disclosure must NOT be there, and that section is empty.
 */
export function sections(list: Control[], opts: { developer?: "present" | "absent" } = {}): Record<"top" | "more" | "developer", Control[]> {
  const i = list.findIndex((c) => c.role === "button" && c.name === "Plus de réglages");
  const j = list.findIndex((c) => c.role === "button" && c.name === "Réglages développeur");
  if (opts.developer === "absent") {
    assert.ok(i >= 0 && j < 0, `« Plus de réglages » found and no « Réglages développeur » (${i}, ${j})`);
    return { top: list.slice(0, i), more: list.slice(i + 1), developer: [] };
  }
  assert.ok(i >= 0 && j > i, `both disclosures found (${i}, ${j})`);
  return { top: list.slice(0, i), more: list.slice(i + 1, j), developer: list.slice(j + 1) };
}

/** Today's controls vs the module's in one section: the lost ones, whether the kept ones keep today's order, the additions. */
export function compare(today: Control[], mod: Control[]): { lost: string[]; order: boolean; added: string[] } {
  const pool = mod.map(key);
  const lost: string[] = [];
  for (const k of today.map(key)) {
    const at = pool.indexOf(k);
    if (at < 0) lost.push(k);
    else pool.splice(at, 1);
  }
  const todayKeys = today.map(key);
  const counts = new Map<string, number>();
  for (const k of todayKeys) counts.set(k, (counts.get(k) ?? 0) + 1);
  const kept: string[] = [];
  for (const k of mod.map(key)) {
    const n = counts.get(k) ?? 0;
    if (n > 0) {
      kept.push(k);
      counts.set(k, n - 1);
    }
  }
  const expected = todayKeys.filter((k) => !lost.includes(k));
  return { lost, order: JSON.stringify(kept) === JSON.stringify(expected), added: pool };
}

/** The frozen record of TODAY's VoiceBrick controls (scripts/tests/fixtures/voice-brick-controls/today.json). */
export interface TodayRecord {
  recordedFrom: string;
  fixtures: Record<string, Control[]>;
}
