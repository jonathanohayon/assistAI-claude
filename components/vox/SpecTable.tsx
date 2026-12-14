// SpecTable: C3's spec sheet (.sheet). Optional reference column (R1, R2…),
// a row heading, the admitted values in mono (tabular-nums), an optional
// meta column ("par agent", or "fixe" as the kit's neutral .vx-tag: a fact,
// never an alert). Reflows into grid rows under 900 px; the head stays for
// screen readers.
import type { ReactNode } from "react";

export type SpecRow = {
  ref?: string;
  key: ReactNode;
  value: ReactNode;
  meta?: ReactNode;
  /** The meta reads as a fixed limit: the kit's neutral tag (.vx-tag), never red. */
  fixed?: boolean;
  /** The row's own anchor (e.g. /aide's outcome rows, linked from /aide/demarrer). */
  id?: string;
};

export function SpecTable({
  label,
  head,
  rows,
  metaProse = false,
}: {
  /** Accessible name of the table. */
  label: string;
  head: { ref?: string; key: string; value: string; meta?: string };
  rows: readonly SpecRow[];
  /** The meta column holds sentences, not short values: it wraps (and takes a
   *  full row under 900 px) instead of the one-line 9em column (#526: the help
   *  page's outcomes table was cut off at the right edge). */
  metaProse?: boolean;
}) {
  const withRef = head.ref !== undefined;
  const withMeta = head.meta !== undefined;
  const metaClass = metaProse ? "vx-spec__m vx-spec__m--prose" : "vx-spec__m";
  return (
    <table className="vx-spec" aria-label={label}>
      <thead>
        <tr>
          {withRef ? <th scope="col">{head.ref}</th> : null}
          <th scope="col">{head.key}</th>
          <th scope="col">{head.value}</th>
          {withMeta ? (
            <th scope="col" className={metaClass}>
              {head.meta}
            </th>
          ) : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.ref ?? i} id={r.id}>
            {withRef ? <td className="vx-spec__ref">{r.ref}</td> : null}
            <th scope="row">{r.key}</th>
            <td className="vx-spec__v">{r.value}</td>
            {withMeta ? (
              <td className={metaClass}>
                {r.fixed ? (
                  <span className="vx-tag" data-fixed-tag="">
                    {r.meta}
                  </span>
                ) : (
                  r.meta
                )}
              </td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
