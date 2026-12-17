// A refused save's sentence ON its control (./field-errors.ts): the control carries aria-invalid and is described
// by this line (its id). Hook-free; colour: the module's error token (--vm-danger-text, voice-module.css).
import type { FieldErrorInfo } from "./field-errors";

export const FIELD_ERROR_LINE = "m-0 mt-1 text-xs font-semibold text-[var(--vm-danger-text)]";

export function FieldErrorLine({ error }: { error?: FieldErrorInfo | null }) {
  if (!error) return null;
  return (
    <p id={error.domId} data-vm-field-error={error.fieldId} className={FIELD_ERROR_LINE}>
      {error.text}
    </p>
  );
}

/** aria-describedby over the given ids (absent ones dropped); undefined when none. */
export const describedBy = (...ids: Array<string | null | undefined>): string | undefined => ids.filter((x): x is string => !!x).join(" ") || undefined;

/** aria-invalid of a control: true only when in error (absent otherwise, never "false"). Written as a literal
 *  attribute on each control (scripts/tests/config-form-native-validation.test.ts reads it). */
export const ariaInvalid = (error: FieldErrorInfo | null | undefined): true | undefined => (error ? true : undefined);
