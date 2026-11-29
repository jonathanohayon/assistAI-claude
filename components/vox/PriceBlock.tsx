// PriceBlock (C3 .price): the yellow block with the big monthly price, its
// period, and what it includes. The amount is passed in, already formatted
// from components/vox/pricing.ts (the one price source); this component has
// no amount of its own. `amount` null = the price could not be read: a
// placeholder dash, never a default.
import type { ReactNode } from "react";

import { Band } from "./Band";

export function PriceBlock({
  amount,
  period,
  items,
  unavailable,
}: {
  amount: string | null;
  period: string;
  items: readonly { label: ReactNode; value: ReactNode }[];
  /** Shown instead of the amount when it is null. */
  unavailable: string;
}) {
  return (
    <Band ground="signal" as="div" className="vx-price">
      {amount === null ? (
        <p className="vx-price__big vx-price__big--none">
          <span aria-hidden="true">—</span>
          <small>{unavailable}</small>
        </p>
      ) : (
        <p className="vx-price__big">
          <span dir="ltr">{amount}</span>
          <small>{period}</small>
        </p>
      )}
      <ul className="vx-price__list">
        {items.map((it, i) => (
          <li key={i}>
            {it.label}
            <span>{it.value}</span>
          </li>
        ))}
      </ul>
    </Band>
  );
}
