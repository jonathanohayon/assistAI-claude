// Test fake for "next/dynamic": the component loads through React.lazy + Suspense, so a prerender
// (react-dom/static, which WAITS for Suspense) draws it as the browser would after its chunk arrives
// (next/dynamic's ssr:false would draw nothing on the server). `fakeDynamicProps` lets a test hand a loaded
// component extra props by its name (by its component name; VoiceAdminFields used it before the voice module).
import { createElement, lazy, Suspense, type ComponentType } from "react";

export const fakeDynamicProps: Record<string, Record<string, unknown>> = {};

export default function dynamic<P extends object>(loader: () => Promise<ComponentType<P> | { default: ComponentType<P> }>) {
  const L = lazy(async () => {
    const m = await loader();
    const C = (typeof m === "function" ? m : (m as { default: ComponentType<P> }).default) as ComponentType<P>;
    const extra = fakeDynamicProps[C.name] ?? {};
    const Loaded = (p: P) => createElement(C, { ...p, ...extra });
    Loaded.displayName = `FakeDynamicLoaded(${C.name})`;
    return { default: Loaded };
  });
  const Dynamic = (p: P) => createElement(Suspense, { fallback: null }, createElement(L as unknown as ComponentType<P>, p));
  Dynamic.displayName = "FakeDynamic";
  return Dynamic;
}
