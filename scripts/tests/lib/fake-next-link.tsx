// Test fake for "next/link" (the voice STATES unit renders client-side, with no app router mounted): a plain <a>
// with the same href and children, as next/link draws it. Mock data only.
import { createElement, type ReactNode } from "react";

export default function Link({ href, children, ...rest }: { href: string; children?: ReactNode; [k: string]: unknown }) {
  const attrs = { ...rest };
  delete attrs.prefetch;
  return createElement("a", { href, ...attrs }, children);
}
