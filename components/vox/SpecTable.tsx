// SpecTable: C3's spec sheet (.sheet). Optional reference column (R1, R2…),
// a row heading, the admitted values in mono (tabular-nums), an optional
// meta column ("par agent", or "fixe" in red 600). Reflows into grid rows
// under 900 px; the head stays for screen readers.
import type { ReactNode } from "react";

export type SpecRow = {
  ref?: string;
  key: ReactNode;
  value: ReactNode;
  meta?: ReactNode;
  /** The meta reads as a fixed limit (C3 .fx: red 600 on paper/white). */
  fixed?: boolean;
};

export function SpecTable({
  label,
  head,
  rows,
}: {
  /** Accessible name of the table. */
  label: string;
  head: { ref?: string; key: string; value: string; meta?: string };
  rows: readonly SpecRow[];
}) {
  const withRef = head.ref !== undefined;
  const withMeta = head.meta !== undefined;
  return (
    <table className="vx-spec" aria-label={label}>
      <thead>
        <tr>
          {withRef ? <th scope="col">{head.ref}</th> : null}
          <th scope="col">{head.key}</th>
          <th scope="col">{head.value}</th>
          {withMeta ? (
            <th scope="col" className="vx-spec__m">
              {head.meta}
            </th>
          ) : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.ref ?? i}>
            {withRef ? <td className="vx-spec__ref">{r.ref}</td> : null}
            <th scope="row">{r.key}</th>
            <td className="vx-spec__v">{r.value}</td>
            {withMeta ? <td className={r.fixed ? "vx-spec__m vx-spec__fixed" : "vx-spec__m"}>{r.meta}</td> : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
