// SERVER ONLY. The web server's console gets the same phone / e-mail masking
// as the `events` rows (lib/pii-mask.ts maskPii, the ONE rule set that
// lib/event-pii.ts eventForStorage applies): installConsoleMask() wraps
// console.log / info / warn / error / debug / trace ONCE for the whole
// process, so a call site that forgets to mask cannot leak a number or an
// address into the server log. Installed by instrumentation.ts register()
// (Node.js runtime only); never imported by client code (node:util).
//
// Each call's arguments are formatted exactly as console would
// (util.format: %s / %d / %o, objects through util.inspect: Errors with
// their stack and cause, nested objects, arrays, Maps, cycles shown as
// [Circular]), THEN masked as one line, THEN written by the original method.
//
// MASKED (lib/pii-mask.ts):
//   - e-mail addresses → "[email]";
//   - international numbers with a "+" (E.164, spaced / dashed / dotted /
//     parenthesised, optional "whatsapp:" prefix) → "…1234";
//   - Israeli numbers in LOCAL form (05x / 07x / 02-09 / 1700 / 1800) → "…1234".
// NOT MASKED: names, postal addresses, a number with no "+" outside the
// Israeli local forms ("15550001234", "(555) 000-1234", "06 12 34 56 78"),
// URLs, tokens / keys, supplier text. Those must still never be logged:
// log a code or a class name instead (lib/connectors/release-failure.ts
// errorClassName / classifyReleaseFailure).
// Not covered: console.dir / console.table and direct process.stdout /
// process.stderr writes (none in the server code today).
//
// Never throws, never drops a line: an argument that cannot be formatted
// (a throwing inspect / getter / toString) is formatted again without custom
// inspection, else replaced by "[unprintable]"; the rest of the line is kept.

import { format, inspect } from "node:util";

import { maskPii } from "@/lib/pii-mask";

export const MASKED_CONSOLE_METHODS = ["log", "info", "warn", "error", "debug", "trace"] as const;
type Method = (typeof MASKED_CONSOLE_METHODS)[number];

/** Marks a console already wrapped (Symbol.for: survives module duplication). */
const INSTALLED = Symbol.for("aitamara.console-mask.installed");

function safeArg(arg: unknown): string {
  if (typeof arg === "string") return arg;
  try {
    return inspect(arg);
  } catch {
    // A throwing [inspect.custom] / getter: inspect again without them.
  }
  try {
    return inspect(arg, { customInspect: false, getters: false });
  } catch {
    return "[unprintable]";
  }
}

/** One console call's arguments, formatted as console would, then masked. Never throws. */
export function maskConsoleArgs(args: readonly unknown[]): string {
  let line: string;
  try {
    line = format(...args);
  } catch {
    line = args.map(safeArg).join(" ");
  }
  try {
    return maskPii(line);
  } catch {
    return "[log line could not be masked]";
  }
}

/** Whether `target` (default: the global console) already carries the mask. */
export function consoleMaskInstalled(target: Console = console): boolean {
  return Boolean((target as unknown as Record<symbol, unknown>)[INSTALLED]);
}

/**
 * Wraps `target`'s log methods so every line is masked before it is written.
 * Idempotent: a second call changes nothing and returns false.
 */
export function installConsoleMask(target: Console = console): boolean {
  if (consoleMaskInstalled(target)) return false;
  const t = target as unknown as Record<Method, (...a: unknown[]) => void>;
  for (const m of MASKED_CONSOLE_METHODS) {
    const original = t[m];
    if (typeof original !== "function") continue;
    t[m] = function maskedConsole(...args: unknown[]) {
      // "%s": the masked line is written as is (a "%" in it is not a format directive).
      original.call(target, "%s", maskConsoleArgs(args));
    };
  }
  Object.defineProperty(target, INSTALLED, { value: true, enumerable: false, configurable: false });
  return true;
}
