"use client";

// The DESCRIBED admin fields (types.ts AdminField, VP 16/12): the module draws exactly five field types from the
// site's descriptors, with its own markup and --vm-* tokens. No site JSX, no HTML string: a label / text is shown as
// text. An unknown type is NEVER rendered: it is skipped and reported in development (console.warn).
// Every edit: onChange(sameDraft, { kind: "adminField", id, value }) or { kind: "adminAction", id }; the site maps it.
import { useId } from "react";

import { describedKey, NO_FIELD_ERRORS, type FieldErrorInfo, type FieldErrorMap } from "../field-errors";
import { describedBy, FieldErrorLine } from "../FieldErrorLine";
import { Switch } from "../Switch";
import { FOCUS } from "../style-classes";
import type { AdminField, AdminFieldSet, AdminFieldType, VoiceModuleDraft, VoiceModuleEdit } from "../types";
import { FIELD_HINT, FIELD_INPUT, FIELD_LABEL } from "./fields";

/** The five types the module draws (the union, closed). */
export const ADMIN_FIELD_TYPES: readonly AdminFieldType[] = ["select", "text", "toggle", "action", "note"];

/**
 * A note's link is drawn only for a SAME-ORIGIN path: « /… » but not « //… » (protocol-relative) and no backslash;
 * an absolute URL, `javascript:` or anything else is refused (the note's text still shows, without the link).
 */
export function safeHref(href: unknown): string | null {
  return typeof href === "string" && href.startsWith("/") && !href.startsWith("//") && !href.includes("\\") ? href : null;
}

/** The descriptors the module will draw: the known types only; each unknown one is reported (dev) and dropped. */
export function drawableAdminFields(set: AdminFieldSet | AdminField[] | null | undefined, report: (msg: string) => void = devWarn): AdminField[] {
  const out: AdminField[] = [];
  for (const f of Array.isArray(set) ? set : (set?.fields ?? [])) {
    if (f && typeof f === "object" && (ADMIN_FIELD_TYPES as readonly string[]).includes((f as { type?: unknown }).type as string)) out.push(f);
    else report(`voice-module: unknown admin field type ${JSON.stringify((f as { type?: unknown } | null)?.type)} (id ${JSON.stringify((f as { id?: unknown } | null)?.id)}) ignored`);
  }
  return out;
}

function devWarn(msg: string) {
  if (process.env.NODE_ENV !== "production") console.warn(msg);
}

export interface DescribedFieldsProps {
  /** A descriptor set (its `fields`) or a list (e.g. its `tail`). */
  set: AdminFieldSet | AdminField[];
  value: VoiceModuleDraft;
  onChange(next: VoiceModuleDraft, edit: VoiceModuleEdit): void;
  disabled?: boolean;
  /** A refused save's errors per control (../field-errors.ts): a field carrying `fieldId` shows its id's error. */
  errors?: FieldErrorMap;
}

export function DescribedFields({ set, value, onChange, disabled, errors = NO_FIELD_ERRORS }: DescribedFieldsProps) {
  const fields = drawableAdminFields(set);
  // Several fields may edit one id (one voice override per engine): all invalid, the sentence under the first.
  const drawn = new Set<string>();
  const errorOf = (f: AdminField): { error?: FieldErrorInfo; line: boolean } => {
    const id = "fieldId" in f && typeof f.fieldId === "string" ? f.fieldId : null;
    const error = id ? errors[describedKey(id)] : undefined;
    if (!error) return { line: false };
    const line = !drawn.has(error.domId);
    drawn.add(error.domId);
    return { error, line };
  };
  const field = (id: string, v: string | boolean) => onChange(value, { kind: "adminField", id, value: v });
  return (
    <div data-vm-admin-described className="flex flex-col gap-3">
      {fields.map((f) => {
        switch (f.type) {
          case "select":
            return <SelectField key={f.id} f={f} disabled={disabled} onPick={(v) => field(f.id, v)} {...errorOf(f)} />;
          case "text":
            return <TextField key={f.id} f={f} disabled={disabled} onText={(v) => field(f.id, v)} {...errorOf(f)} />;
          case "toggle":
            return <ToggleField key={f.id} f={f} disabled={disabled} onToggle={(v) => field(f.id, v)} {...errorOf(f)} />;
          case "action":
            return <ActionField key={f.id} f={f} disabled={disabled} onRun={() => onChange(value, { kind: "adminAction", id: f.id })} />;
          case "note":
            return <NoteLine key={f.id} f={f} />;
        }
      })}
    </div>
  );
}

/** Each note tone's colour token (a site theme sets its value: reception keeps its exact hex per line). */
export const NOTE_TONE_TOKEN = {
  muted: "--vm-muted",
  warning: "--vm-warning-text",
  warningStrong: "--vm-warning-strong-text",
  danger: "--vm-status-danger-text",
} as const;
const NOTE_TONE = {
  muted: "text-[var(--vm-muted)]",
  warning: "font-semibold text-[var(--vm-warning-text)]",
  warningStrong: "font-semibold text-[var(--vm-warning-strong-text)]",
  danger: "text-[var(--vm-status-danger-text)]",
} as const;

function NoteLine({ f }: { f: Extract<AdminField, { type: "note" }> }) {
  const href = f.link ? safeHref(f.link.href) : null;
  if (f.link && !href) devWarn(`voice-module: admin note ${JSON.stringify(f.id)}: link refused (not a same-origin path)`);
  return (
    <p data-vm-admin-note={f.id} role={f.role} aria-live={f.live} className={`m-0 text-xs ${NOTE_TONE[f.tone ?? "muted"]}`}>
      {f.text}
      {href && f.link && (
        <a href={href} data-vm-admin-link="" className={`vm-admin-link font-semibold text-[var(--vm-accent)] underline underline-offset-2 ${FOCUS}`}>
          {f.link.label}
        </a>
      )}
      {f.after}
    </p>
  );
}

function Hint({ id, text }: { id: string; text?: string }) {
  return text ? (
    <p id={id} className={FIELD_HINT}>
      {text}
    </p>
  ) : null;
}

type FieldError = { error?: FieldErrorInfo; line?: boolean };

function SelectField({ f, disabled, onPick, error, line }: { f: Extract<AdminField, { type: "select" }>; disabled?: boolean; onPick: (v: string) => void } & FieldError) {
  const id = useId();
  return (
    <div data-vm-admin-field={f.id}>
      <label htmlFor={id} className={FIELD_LABEL}>
        {f.label}
      </label>
      <select
        id={id}
        value={f.value}
        disabled={disabled}
        aria-describedby={describedBy(f.hint ? `${id}-hint` : null, error?.domId)}
        aria-invalid={error ? true : undefined}
        data-vm-invalid={error ? "" : undefined}
        onChange={(e) => onPick(e.target.value)}
        className={`vm-select mt-1 cursor-pointer ${FIELD_INPUT}`}
      >
        {f.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <Hint id={`${id}-hint`} text={f.hint} />
      {line && <FieldErrorLine error={error} />}
    </div>
  );
}

function TextField({ f, disabled, onText, error, line }: { f: Extract<AdminField, { type: "text" }>; disabled?: boolean; onText: (v: string) => void } & FieldError) {
  const id = useId();
  return (
    <div data-vm-admin-field={f.id}>
      <label htmlFor={id} className={FIELD_LABEL}>
        {f.label}
      </label>
      <input
        id={id}
        value={f.value}
        maxLength={f.maxLength}
        disabled={disabled}
        aria-describedby={describedBy(f.hint ? `${id}-hint` : null, error?.domId)}
        aria-invalid={error ? true : undefined}
        data-vm-invalid={error ? "" : undefined}
        onChange={(e) => onText(e.target.value)}
        className={`mt-1 ${FIELD_INPUT}`}
      />
      <Hint id={`${id}-hint`} text={f.hint} />
      {line && <FieldErrorLine error={error} />}
    </div>
  );
}

function ToggleField({ f, disabled, onToggle, error, line }: { f: Extract<AdminField, { type: "toggle" }>; disabled?: boolean; onToggle: (v: boolean) => void } & FieldError) {
  const id = useId();
  return (
    <div data-vm-admin-field={f.id} className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <span id={`${id}-label`} className={FIELD_LABEL}>
          {f.label}
        </span>
        <Hint id={`${id}-hint`} text={f.hint} />
        {line && <FieldErrorLine error={error} />}
      </div>
      <Switch
        aria-labelledby={`${id}-label`}
        aria-describedby={describedBy(f.hint ? `${id}-hint` : null, error?.domId)}
        {...(error ? { "aria-invalid": true as const } : {})}
        checked={f.value}
        disabled={disabled}
        onCheckedChange={onToggle}
      />
    </div>
  );
}

function ActionField({ f, disabled, onRun }: { f: Extract<AdminField, { type: "action" }>; disabled?: boolean; onRun: () => void }) {
  // Only `busy` and the site's own `disabled` disable it: « done » shows the status, the button stays clickable.
  const off = disabled === true || f.disabled === true || f.status.kind === "busy";
  return (
    <div data-vm-admin-field={f.id} data-vm-admin-status={f.status.kind} className="flex flex-col items-start gap-2 @sm:flex-row @sm:items-center @sm:justify-between @sm:gap-3">
      <p aria-live={f.status.live} className={`m-0 min-w-0 text-xs @sm:flex-1 ${f.status.kind === "error" ? "font-semibold text-[var(--vm-danger-text)]" : "text-[var(--vm-muted)]"}`}>
        {f.status.text ?? ""}
      </p>
      <button
        type="button"
        onClick={onRun}
        disabled={off}
        aria-busy={f.status.kind === "busy"}
        className={`vm-admin-action min-h-11 shrink-0 cursor-pointer rounded-[var(--vm-radius-field)] bg-[var(--vm-accent)] px-4 text-sm font-semibold text-[var(--vm-accent-ink)] disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`}
      >
        {f.label}
      </button>
    </div>
  );
}
