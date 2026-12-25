// Panel (C2 .panel structure): the kit's card (direction C, 13/12): white,
// radius 24, a soft shadow, no border; a head (title, meta, actions at the inline
// end) and key/value rows (stacked under 900 px, 168 px key column above).
import { useId, type ReactNode } from "react";

export function Panel({
  title,
  meta,
  actions,
  note,
  children,
}: {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  /** A line of its own under the title and its actions (what the action answered). */
  note?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="vx-panel" aria-labelledby={id}>
      <div className="vx-panel__head">
        <span className="vx-panel__title" id={id}>
          {title}
        </span>
        {meta ? <span>{meta}</span> : null}
        {actions ? <span className="vx-panel__actions">{actions}</span> : null}
        {note}
      </div>
      <dl className="vx-panel__rows">{children}</dl>
    </section>
  );
}

export function PanelRow({ label, hint, children, ...data }: { label: ReactNode; hint?: ReactNode; children: ReactNode } & { [k: `data-${string}`]: string | boolean | undefined }) {
  return (
    <div className="vx-panel__row" {...data}>
      <dt>
        {label}
        {hint ? <small>{hint}</small> : null}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

/**
 * The kit's card (the same .vx-panel: radius card, shadow card, no border)
 * with a head and a free body (no key/value rows): the wizard's number
 * summary and its claimed number.
 */
export function Card({ title, children, className, id: anchor, ...data }: { title: ReactNode; children: ReactNode; className?: string; id?: string } & { [k: `data-${string}`]: string | boolean | undefined }) {
  const id = useId();
  return (
    <section className={className ? `vx-panel ${className}` : "vx-panel"} id={anchor} aria-labelledby={id} {...data}>
      <div className="vx-panel__head">
        <span className="vx-panel__title" id={id}>
          {title}
        </span>
      </div>
      <div className="vx-panel__body">{children}</div>
    </section>
  );
}

/**
 * A row's label and its « i » on ONE inline row: the label's words wrap
 * inside their own box, the « i » stays beside them (never alone on a
 * line). No tip → the label alone.
 */
export function LabelTip({ label, tip }: { label: ReactNode; tip?: ReactNode }) {
  if (!tip) return <>{label}</>;
  return (
    <span className="vx-labeltip" data-labeltip="">
      <span className="vx-labeltip__text">{label}</span>
      {tip}
    </span>
  );
}
