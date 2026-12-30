// Field (label + help + error around ONE control), Input and Select.
// C3 fields: white field, 1 px ultramarine border (v1 decision 11), rounded
// (direction C, 13/12: radius 14, a soft ring on hover; focus = the kit's
// ring). Field wires the control itself: it clones its child with id,
// aria-describedby and aria-invalid, so a caller cannot forget them.
import { cloneElement, type InputHTMLAttributes, type ReactElement, type ReactNode, type SelectHTMLAttributes } from "react";

type ControlProps = { id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean | "true" | "false" };

export function fieldIds(id: string, has: { help?: boolean; error?: boolean; also?: string }) {
  const ids = [has.also ?? "", has.help ? `${id}-help` : "", has.error ? `${id}-error` : ""].filter(Boolean);
  return ids.length ? ids.join(" ") : undefined;
}

export function Field({
  id,
  label,
  help,
  error,
  describedBy,
  children,
}: {
  id: string;
  label: ReactNode;
  help?: ReactNode;
  error?: ReactNode;
  /** The id of a text elsewhere on the page the control is described by too. */
  describedBy?: string;
  children: ReactElement<ControlProps>;
}) {
  const control = cloneElement(children, {
    id,
    "aria-describedby": fieldIds(id, { help: !!help, error: !!error, also: describedBy }),
    "aria-invalid": error ? true : undefined,
  });
  return (
    <div className="vx-field">
      <label className="vx-field__label" htmlFor={id}>
        {label}
      </label>
      {control}
      {help ? (
        <p className="vx-field__help" id={`${id}-help`}>
          {help}
        </p>
      ) : null}
      {error ? (
        <p className="vx-field__error" id={`${id}-error`}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** A text input. `mono` for URLs, secrets and ids: Plex Mono, always LTR. */
export function Input({ mono, className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }) {
  return (
    <input
      dir={mono ? "ltr" : undefined}
      className={["vx-input", mono ? "vx-input--mono" : "", className ?? ""].filter(Boolean).join(" ")}
      {...rest}
    />
  );
}

export type SelectOption = { value: string; label: string };

/** A native select with C2's caret at the inline end. */
export function Select({
  options,
  className,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & { options: readonly SelectOption[] }) {
  return (
    <span className={["vx-select", className ?? ""].filter(Boolean).join(" ")}>
      <select {...rest}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </span>
  );
}
