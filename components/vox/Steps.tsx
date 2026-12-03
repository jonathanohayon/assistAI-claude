// Steps (C3 .steps): numbered steps, big display numeral (decorative; the
// list order carries the number for screen readers), a heading, a text and an
// optional specimen under it. Specimens (C3 .field / .radio / .num-big) are
// PICTURES of the product's controls, not controls: they are not focusable.
import type { ReactNode } from "react";

export type Step = { title: ReactNode; text: ReactNode; specimen?: ReactNode };

/**
 * `rail` (J2, F4 .rail): a line drawn through the steps as the page scrolls
 * (components/vox/motion). The server render draws it in full (final frame);
 * the motion redraws it from the top only when the list enters from below.
 */
export function Steps({ items, rail = false }: { items: readonly Step[]; rail?: boolean }) {
  if (rail) {
    return (
      <div className="vx-steps-w">
        <span className="vx-steps__rail" aria-hidden="true">
          <i data-vx-rail="" />
        </span>
        <Steps items={items} />
      </div>
    );
  }
  return (
    <ol className="vx-steps">
      {items.map((s, i) => (
        <li key={i}>
          <span className="vx-steps__k" aria-hidden="true">
            {i + 1}
          </span>
          <div>
            <h3>{s.title}</h3>
            <p>{s.text}</p>
          </div>
          {s.specimen ? <div className="vx-steps__in">{s.specimen}</div> : null}
        </li>
      ))}
    </ol>
  );
}

/** A read-only value in a white field (C3 .field): label over a mono value. */
export function SpecimenField({ label, value }: { label: string; value: string }) {
  return (
    <span className="vx-specimen-field">
      <small>{label}</small>
      <span dir="ltr">{value}</span>
    </span>
  );
}

/** A choice list with one option selected (C3 .radio), as a picture. */
export function SpecimenChoice({ options, selected, selectedLabel }: { options: readonly string[]; selected: number; selectedLabel: string }) {
  return (
    <ul className="vx-specimen-choice">
      {options.map((o, i) => (
        <li key={o} className={i === selected ? "vx-specimen-choice__on" : undefined}>
          {o}
          {i === selected ? <span className="vx-sr"> ({selectedLabel})</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** A big mono value (C3 .num-big), e.g. a mock phone number. */
export function SpecimenNumber({ children }: { children: ReactNode }) {
  return (
    <span className="vx-specimen-number" dir="ltr">
      {children}
    </span>
  );
}

/**
 * A test's outcome line (F4 .res.ok): a drawn check mark, the words, then a
 * mono "exemple" label beside them, so the still line never reads as a live
 * result. A picture, not a status.
 */
export function SpecimenResult({ children, note }: { children: ReactNode; note: string }) {
  return (
    <span className="vx-specimen-result">
      <span>{children}</span>
      <small className="vx-specimen-result__note">{note}</small>
    </span>
  );
}
