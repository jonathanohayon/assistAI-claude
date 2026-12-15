// Section (C3 .sec / .sec-h / .sec-n): a numbered section with its rail
// ("§ 2  Fonctionnement", columns 1–2 from 900 px) and its heading (columns
// 3–10). The number is generated here, so the copy carries no figure.
// PageHead: the same rail over a page's one h1 and its lede (sub-pages).
import { useId, type ReactNode } from "react";

import { Band, type Ground } from "./Band";

export function Section({
  id,
  n,
  label,
  title,
  ground = "surface",
  flush = false,
  children,
}: {
  id?: string;
  /** Section number in the page (§ n). */
  n: number;
  label: string;
  title: ReactNode;
  ground?: Ground;
  /** No top padding: follows a section on the same ground (C3 does this from § 3 on). */
  flush?: boolean;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <Band ground={ground} id={id} className={flush ? "vx-sec vx-sec--flush" : "vx-sec"} aria-labelledby={headingId}>
      <div className="vx-wrap">
        <div className="vx-grid vx-sec__h">
          <p className="vx-sec__n">
            <b>§ {n}</b>
            {label}
          </p>
          {/* J2: rises into place when it enters from below (components/vox/motion). */}
          <h2 id={headingId} data-vx-reveal="">
            {title}
          </h2>
        </div>
        {children}
      </div>
    </Band>
  );
}

/** `title` absent: the page draws its own h1 (the agent page's header card). `label` absent (#725: inside the app shell): no rail label. */
export function PageHead({ label, title, lede }: { label?: string; title?: ReactNode; lede?: ReactNode }) {
  return (
    <div className={title ? "vx-wrap vx-pagehead" : "vx-wrap vx-pagehead vx-pagehead--bare"}>
      <div className="vx-grid vx-sec__h">
        {label !== undefined ? <p className="vx-sec__n">{label}</p> : null}
        {title ? <h1 className="vx-pagehead__h1">{title}</h1> : null}
        {lede ? <p className="vx-pagehead__lede">{lede}</p> : null}
      </div>
    </div>
  );
}
