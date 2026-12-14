// Panel (C2 .panel structure): the kit's card (direction C, 13/12): white,
// radius 24, a soft shadow, no border; a head (title, meta, actions at the inline
// end) and key/value rows (stacked under 900 px, 168 px key column above).
import { useId, type ReactNode } from "react";

export function Panel({
  title,
  meta,
  actions,
  children,
}: {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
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
