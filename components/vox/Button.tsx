// Button (C3 .btn / .btn.sm / .btn.y) and TextLink (C3 .lnk).
// `danger` (V6): the confirm of a destructive, unrecoverable action only
// (red, white text: 5.38, the sheet's allowed pair); never a default focus.
// Small buttons are 44 px (v1 decision 12). The signal (yellow) variant only
// exists on an accent or inverse ground (v1: ultramarine or ink; on-signal
// rule, sheet 1.4.6): the type makes `ground` required for it, so a yellow
// button on a surface does not compile.
import Link from "next/link";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type DarkGround = "accent" | "inverse";

type Look =
  | { variant?: ButtonVariant; ground?: never; size?: "md" | "sm" }
  | { variant: "signal"; ground: DarkGround; size?: "md" | "sm" };

type AsButton = Look & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> & { href?: never; className?: string; /** Its own action is running: it looks off and does nothing, but keeps the keyboard's focus (`disabled` would drop it). */ waiting?: boolean };
type AsLink = Look & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "className" | "href"> & { href: string; className?: string };
export type ButtonProps = AsButton | AsLink;

export function buttonClass(variant: ButtonVariant | "signal" = "primary", size: "md" | "sm" = "md", extra?: string) {
  return ["vx-btn", `vx-btn--${variant}`, size === "sm" ? "vx-btn--sm" : "", extra ?? ""].filter(Boolean).join(" ");
}

export function Button(props: ButtonProps) {
  const { variant = "primary", size = "md", ground, className, ...rest } = props;
  void ground;
  const cls = buttonClass(variant, size, className);
  if (typeof rest.href === "string") {
    const { href, children, ...a } = rest as AsLink;
    return (
      <Link href={href} className={cls} {...a}>
        {children}
      </Link>
    );
  }
  const { type = "button", waiting, onClick, ...b } = rest as AsButton;
  // preventDefault: a waiting submit button sends no form either (Enter in its field goes through it).
  return <button type={type} className={cls} {...b} {...(waiting ? { "aria-disabled": true } : {})} onClick={waiting ? (ev) => ev.preventDefault() : onClick} />;
}

export function TextLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <Link href={href} className={["vx-lnk", className ?? ""].filter(Boolean).join(" ")}>
      {children}
    </Link>
  );
}
