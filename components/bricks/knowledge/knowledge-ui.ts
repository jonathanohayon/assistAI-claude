// Knowledge brick — pure helpers for the one "what the agent knows" screen.
// Tenant-safe (no supplier word): imported by tenant pages.
//
// The company sheet belongs to the ACCOUNT (shared by every agent) and is
// saved through GET/PUT /api/dashboard/company-sheet (#202): top-level keys
// REPLACE (whole arrays), `identity` merges key by key, the response is the
// normalized sheet to keep. The agent's instructions stay on the agent.

import type { BusinessConfig } from "@/lib/business";
import { sheetFromBusiness } from "@/lib/knowledge/adapters";
import { isEmailShaped } from "@/lib/email-shape";
import type { CompanySheet } from "@/lib/knowledge/contract";
import { sheetFieldIdOf } from "@/lib/knowledge/field-ids";
import { capScannedLocations } from "@/lib/locations-cap";

export { businessFromSheet, sheetFromBusiness } from "@/lib/knowledge/adapters";

type SheetKey = Exclude<keyof CompanySheet, "version">;
const SHEET_KEYS: SheetKey[] = ["identity", "locations", "services", "locationRules", "notes", "faq", "sources"];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The PUT body for what changed: each changed top-level key whole, and only
 * the changed identity fields. Empty object = nothing to save.
 */
export function sheetPatch(base: CompanySheet, next: CompanySheet): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of SHEET_KEYS) {
    if (k === "identity") {
      const id: Record<string, string> = {};
      for (const f of Object.keys(next.identity) as (keyof CompanySheet["identity"])[]) {
        if (next.identity[f] !== base.identity[f]) id[f] = next.identity[f];
      }
      if (Object.keys(id).length) out.identity = id;
    } else if (!same(base[k], next[k])) {
      out[k] = next[k];
    }
  }
  return out;
}

/** Same site, whatever the scheme, case of the host or trailing slash. */
export function sameSite(a: string, b: string): boolean {
  const norm = (u: string) =>
    u
      .trim()
      .replace(/^https?:\/\//i, "")
      .replace(/^www\./i, "")
      .replace(/\/+$/, "")
      .toLowerCase();
  return norm(a) === norm(b);
}

export const SOURCES_MAX = 20;

/** Record a learned site: refresh its date, or add it (newest first, capped). */
export function withSource(sources: CompanySheet["sources"], url: string, learnedAt: string): CompanySheet["sources"] {
  const clean = url.trim();
  if (!clean) return sources;
  const rest = sources.filter((s) => !sameSite(s.url, clean));
  return [{ url: clean, learnedAt }, ...rest].slice(0, SOURCES_MAX);
}

/**
 * The website-scan result (a business, as the review step built it) back
 * into the sheet: facts from the business, FAQ kept, the site recorded.
 */
export function applyScan(sheet: CompanySheet, business: BusinessConfig, url: string, learnedAt: string): CompanySheet {
  return { ...withFacts(sheet, business), sources: withSource(sheet.sources, url, learnedAt) };
}

/** An edit made in the business-shaped editors (locations, services) → the sheet; FAQ and sources kept. */
export function withFacts(sheet: CompanySheet, business: BusinessConfig): CompanySheet {
  return { ...sheetFromBusiness(business), faq: sheet.faq, sources: sheet.sources };
}

/** A server 400 field → a translatable message (key + params). */
export type SheetIssue =
  | { key: "duplicateLocation" | "duplicateService"; params: { id: string } }
  | { key: "unknownLocation"; params: { service: string; id: string } }
  | { key: "locationCap"; params: { cap: number } }
  | { key: "invalidEmail" | "notesTooLong" | "invalid"; params: Record<string, string> };

/** The sheet's contact address would be refused by the save route
 *  (lib/knowledge/store.ts calls the same isEmailShaped; a parity test
 *  holds the two together). Checked before the settings save sends
 *  anything: the form is noValidate, so the browser's own email check no
 *  longer stops it. Empty = no address, which the route accepts (optional). */
export function sheetEmailInvalid(sheet: CompanySheet): boolean {
  const v = sheet.identity.email.trim();
  return v !== "" && !isEmailShaped(v);
}

/** The issues of a refused company-sheet save (its JSON body): the 403 location cap, or the 400 fields. */
export function sheetSaveIssues(
  body: { error?: string; cap?: number; fields?: string[] } | null,
  sheet: CompanySheet,
): SheetIssue[] {
  if (body?.error === "location_cap") return [{ key: "locationCap", params: { cap: body.cap ?? 1 } }];
  return sheetIssues(body?.fields ?? [], sheet);
}

/** The first id that appears twice (the save route's own check, lib/knowledge/store.ts). */
function firstDuplicate(ids: string[]): string | undefined {
  return ids.find((id, i) => ids.indexOf(id) !== i);
}

/** Every service row that points at a location the sheet does not have, with the first such id (as the route checks). */
function unknownLocationRows(sheet: CompanySheet): { service: string; id: string }[] {
  const known = new Set(sheet.locations.map((l) => l.id));
  const out: { service: string; id: string }[] = [];
  for (const s of sheet.services) {
    if (s.locationIds === "all") continue;
    const bad = s.locationIds.find((id) => !known.has(id));
    if (bad !== undefined) out.push({ service: s.name, id: bad });
  }
  return out;
}

/**
 * The 400 `fields` of a refused company-sheet save → translatable messages.
 * The field is read with sheetFieldIdOf, which accepts both wire forms: the
 * neutral id an owner gets (« companySheet.services.locationIds », no index,
 * no value) and the full text an admin gets. The message itself is REBUILT
 * from the sheet this client sent (the server no longer names the duplicated
 * id, the service or the unknown location to an owner); when that sheet does
 * not show the fault, the generic message. An unknown or root id → generic.
 */
export function sheetIssues(fields: string[], sheet: CompanySheet): SheetIssue[] {
  const out: SheetIssue[] = [];
  const seen = new Set<string>();
  const push = (issue: SheetIssue) => {
    const k = JSON.stringify(issue);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(issue);
    }
  };
  const invalid: SheetIssue = { key: "invalid", params: {} };
  for (const raw of fields) {
    const f = typeof raw === "string" ? raw : "";
    const id = sheetFieldIdOf(f);
    // The pre-#781 admin text named the array, not its id field.
    const dupText = /: duplicate id /.test(f);
    if (id === "locations.id" || (id === "locations" && dupText)) {
      const dup = firstDuplicate(sheet.locations.map((l) => l.id));
      push(dup !== undefined ? { key: "duplicateLocation", params: { id: dup } } : invalid);
    } else if (id === "services.id" || (id === "services" && dupText)) {
      const dup = firstDuplicate(sheet.services.map((s) => s.id));
      push(dup !== undefined ? { key: "duplicateService", params: { id: dup } } : invalid);
    } else if (id === "services.locationIds") {
      const rows = unknownLocationRows(sheet);
      if (rows.length === 0) push(invalid);
      for (const r of rows) push({ key: "unknownLocation", params: r });
    } else if (id === "identity.email") {
      push({ key: "invalidEmail", params: {} });
    } else if (id === "notes") {
      push({ key: "notesTooLong", params: {} });
    } else {
      push(invalid);
    }
  }
  return out;
}

/** Locale date of a learned site ("" when unknown). */
export function learnedDate(iso: string | null, locale: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(d);
}

// ── Readable hours ("Mon–Thu 9:00–19:00, Fri 9:00–14:00, Sat–Sun closed") ──

type Week = CompanySheet["locations"][number]["hours"];
type Day = keyof Week;
const DAYS_FROM_SUNDAY: Day[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
// A fixed week (2026-11-01 is a Sunday) to name days in the viewer's language.
const SUNDAY = Date.UTC(2026, 10, 1);

export interface HoursRun {
  from: Day;
  to: Day;
  /** null = closed. */
  span: { open: string; close: string } | null;
}

/** Consecutive days with the same hours, in the week order of the locale (Hebrew: from Sunday). */
export function hoursRuns(hours: Week, locale: string): HoursRun[] {
  const order = locale === "he" ? DAYS_FROM_SUNDAY : [...DAYS_FROM_SUNDAY.slice(1), "sun" as Day];
  const runs: HoursRun[] = [];
  for (const d of order) {
    const h = hours[d];
    const span = h.open ? { open: h.openTime, close: h.closeTime } : null;
    const last = runs.at(-1);
    if (last && JSON.stringify(last.span) === JSON.stringify(span)) last.to = d;
    else runs.push({ from: d, to: d, span });
  }
  return runs;
}

export function dayName(d: Day, locale: string): string {
  const i = DAYS_FROM_SUNDAY.indexOf(d);
  const name = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(new Date(SUNDAY + i * 86_400_000));
  // Hebrew short days read "יום א׳": the letter alone is how a week is written.
  return locale === "he" ? name.replace(/^יום\s+/, "") : name;
}

/** One line; `closed` is the translated word. */
export function hoursSummary(hours: Week, locale: string, closed: string): string {
  return hoursRuns(hours, locale)
    .map((r) => {
      const days = r.from === r.to ? dayName(r.from, locale) : `${dayName(r.from, locale)}–${dayName(r.to, locale)}`;
      // The time range is isolated left-to-right (U+2066…U+2069): in a
      // right-to-left line "09:00–19:00" would otherwise read "19:00–09:00".
      // Word joiners (U+2060) keep the range on one line: split across two
      // lines inside a right-to-left paragraph it reads scrambled.
      return `${days} ${r.span ? `\u2066${r.span.open}\u2060–\u2060${r.span.close}\u2069` : closed}`;
    })
    .join(", ");
}

// ── Learning from a site: a proposal, never a silent overwrite ──────────
//
// The scan's draft is merged into the sheet as a PROPOSAL the customer
// confirms (Apply / Cancel): new locations and services are added; a fact
// the customer already has and the site states differently is listed as a
// change; an empty field is filled; nothing is ever removed.

/** A value before and after the learn ("" / 0 = empty before). */
export interface Diff<T> {
  before: T;
  after: T;
}

/**
 * Every change carries the values themselves, so the customer approves what
 * they see, and a stable `id` so each line can be left out (planScan's skip).
 */
export type ScanChange = { id: string } & (
  | { kind: "identity"; field: "name" | "tagline" | "email"; before: string; after: string }
  | { kind: "locationAdded"; name: string; address: string; hours: Week }
  | { kind: "locationChanged"; name: string; address?: Diff<string>; hours?: Diff<Week> }
  | {
      kind: "serviceAdded";
      name: string;
      durationMinutes: number;
      priceILS: number;
      /**
       * The ids of the ADDED locations (their change ids) this service is
       * offered at, when it isn't offered everywhere. If all of them are left
       * out and it has no existing location either, it is offered at every
       * location (`widensIfSkipped`).
       */
      dependsOn: string[];
      widensIfSkipped: boolean;
    }
  | { kind: "serviceChanged"; name: string; price?: Diff<number>; duration?: Diff<number>; description?: Diff<string> }
  | { kind: "notesAdded" }
);

const key = (s: string) => s.trim().toLocaleLowerCase().replace(/\s+/g, " ");

/**
 * The scan's draft as a proposal. `changes` always lists EVERY change the
 * site suggests (the review's lines); `next` applies all of them except the
 * ids in `skip` (the lines the customer unticked).
 */
export function planScan(
  sheet: CompanySheet,
  draft: BusinessConfig,
  skip: ReadonlySet<string> = new Set(),
  /**
   * The plan's location cap (the scan result's `locationCap`). Given: only
   * the NEW locations that fit in the room left under it are proposed (in
   * the site's order); the others are left out, `locationsTruncated` is
   * true and `locationsDropped` says how many (the review says it). Existing locations are never removed, whatever the cap.
   */
  locationCap?: number,
): { next: CompanySheet; changes: ScanChange[]; locationsTruncated: boolean; locationsDropped: number } {
  const scanned = sheetFromBusiness(draft);
  let locationsTruncated = false;
  let locationsDropped = 0;
  if (locationCap !== undefined) {
    const capped = capScannedLocations(sheet.locations, scanned.locations, locationCap);
    locationsTruncated = capped.truncated;
    locationsDropped = capped.dropped.length;
    scanned.locations = capped.kept;
  }
  const changes: ScanChange[] = [];
  const take = (id: string) => !skip.has(id);

  const identity = { ...sheet.identity };
  for (const f of ["name", "tagline", "email"] as const) {
    const after = scanned.identity[f].trim();
    if (!after || after === identity[f].trim()) continue;
    const id = `identity:${f}`;
    changes.push({ id, kind: "identity", field: f, before: identity[f], after });
    if (take(id)) identity[f] = after;
  }

  const locations = sheet.locations.map((l) => ({ ...l }));
  const locationIdMap = new Map<string, string>(); // scanned id → id in the sheet (kept locations only)
  const addedChangeId = new Map<string, string>(); // scanned id → its locationAdded change id
  scanned.locations.forEach((l, i) => {
    const mine = locations.find((x) => key(x.name) === key(l.name));
    if (!mine) {
      const cid = `location+:${i}`;
      changes.push({ id: cid, kind: "locationAdded", name: l.name, address: l.address, hours: l.hours });
      addedChangeId.set(l.id, cid);
      if (take(cid)) {
        const id = uniqueId(l.id, locations.map((x) => x.id));
        locations.push({ ...l, id });
        locationIdMap.set(l.id, id);
      }
      return;
    }
    locationIdMap.set(l.id, mine.id);
    const cid = `location~:${mine.id}`;
    const change: Extract<ScanChange, { kind: "locationChanged" }> = { id: cid, kind: "locationChanged", name: mine.name };
    if (l.address.trim() && l.address.trim() !== mine.address.trim()) change.address = { before: mine.address, after: l.address };
    if (JSON.stringify(l.hours) !== JSON.stringify(mine.hours)) change.hours = { before: mine.hours, after: l.hours };
    if (!change.address && !change.hours) return;
    changes.push(change);
    if (take(cid)) {
      if (change.address) mine.address = change.address.after;
      if (change.hours) mine.hours = change.hours.after;
    }
  });

  const services = sheet.services.map((s) => ({ ...s }));
  scanned.services.forEach((s, i) => {
    const mine = services.find((x) => key(x.name) === key(s.name));
    if (!mine) {
      const cid = `service+:${i}`;
      const dependsOn = s.locationIds === "all" ? [] : s.locationIds.map((id) => addedChangeId.get(id)).filter((x): x is string => !!x);
      const existingRefs = s.locationIds === "all" ? [] : s.locationIds.filter((id) => !addedChangeId.has(id) && locationIdMap.has(id));
      changes.push({
        id: cid,
        kind: "serviceAdded",
        name: s.name,
        durationMinutes: s.durationMinutes,
        priceILS: s.priceILS,
        dependsOn,
        widensIfSkipped: s.locationIds !== "all" && dependsOn.length > 0 && existingRefs.length === 0,
      });
      if (take(cid)) {
        const kept = s.locationIds === "all" ? ("all" as const) : s.locationIds.map((id) => locationIdMap.get(id)).filter((id): id is string => !!id);
        services.push({ ...s, id: uniqueId(s.id, services.map((x) => x.id)), locationIds: kept === "all" || kept.length ? kept : "all" });
      }
      return;
    }
    const cid = `service~:${mine.id}`;
    const change: Extract<ScanChange, { kind: "serviceChanged" }> = { id: cid, kind: "serviceChanged", name: mine.name };
    if (s.priceILS > 0 && s.priceILS !== mine.priceILS) change.price = { before: mine.priceILS, after: s.priceILS };
    if (s.durationMinutes > 0 && s.durationMinutes !== mine.durationMinutes) change.duration = { before: mine.durationMinutes, after: s.durationMinutes };
    if (s.description.trim() && !mine.description.trim()) change.description = { before: mine.description, after: s.description };
    if (!change.price && !change.duration && !change.description) return;
    changes.push(change);
    if (take(cid)) {
      if (change.price) mine.priceILS = change.price.after;
      if (change.duration) mine.durationMinutes = change.duration.after;
      if (change.description) mine.description = change.description.after;
    }
  });

  let notes = sheet.notes;
  const scannedNotes = scanned.notes.trim();
  if (scannedNotes && !notes.includes(scannedNotes)) {
    changes.push({ id: "notes", kind: "notesAdded" });
    if (take("notes")) notes = [notes.trim(), scannedNotes].filter(Boolean).join("\n\n");
  }

  return { next: { ...sheet, identity, locations, services, notes }, changes, locationsTruncated, locationsDropped };
}

/** A service added at locations that are all left out: it'd be offered everywhere. */
export function widened(c: ScanChange, skip: ReadonlySet<string>): boolean {
  return c.kind === "serviceAdded" && !skip.has(c.id) && c.widensIfSkipped && c.dependsOn.every((d) => skip.has(d));
}

function uniqueId(id: string, taken: string[]): string {
  if (!taken.includes(id)) return id;
  let n = 2;
  while (taken.includes(`${id}-${n}`)) n++;
  return `${id}-${n}`;
}

/** The one-line count ("3 services added, 1 location changed"), as message params. */
export function scanCounts(changes: ScanChange[]) {
  return {
    servicesAdded: changes.filter((c) => c.kind === "serviceAdded").length,
    servicesChanged: changes.filter((c) => c.kind === "serviceChanged").length,
    locationsAdded: changes.filter((c) => c.kind === "locationAdded").length,
    locationsChanged: changes.filter((c) => c.kind === "locationChanged").length,
    identityChanged: changes.filter((c) => c.kind === "identity").length,
    notesAdded: changes.some((c) => c.kind === "notesAdded") ? 1 : 0,
  };
}
