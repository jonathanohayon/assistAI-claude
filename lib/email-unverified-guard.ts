// The mount side of the verified gate's client backstop
// (lib/email-unverified-client.ts). installEmailUnverifiedRedirect() wraps
// window.fetch each time it is called; this counts the mounts per window so
// the fetch is wrapped ONCE however many guards are mounted (nested layouts,
// React StrictMode's mount -> unmount -> mount), and unwrapped when the last
// one goes. Pure and injectable: no React, no Next, no server import (it is
// part of the client bundle).
import { installEmailUnverifiedRedirect } from "@/lib/email-unverified-client";

type WindowLike = Parameters<typeof installEmailUnverifiedRedirect>[0];

const mounts = new WeakMap<object, { count: number; uninstall: () => void }>();

/**
 * Installs the redirect on `win` unless a guard already did; returns this
 * mount's release. The first mount's `href` is the one used (one tree, one
 * signed-in account).
 */
export function mountEmailUnverifiedRedirect(win: WindowLike, href: string): () => void {
  const current = mounts.get(win);
  if (current) current.count += 1;
  else mounts.set(win, { count: 1, uninstall: installEmailUnverifiedRedirect(win, href) });
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const m = mounts.get(win);
    if (!m) return;
    m.count -= 1;
    if (m.count === 0) {
      mounts.delete(win);
      m.uninstall();
    }
  };
}
