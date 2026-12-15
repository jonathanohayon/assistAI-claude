/**
 * Set-Cookie lines as a response reports them, REJOINED where an engine split one header at the comma
 * inside its HTTP date: WebKit's Playwright returns « name=v; Path=/; Expires=Tue » and
 * « 15 Dec 2026 08:46:55 GMT; HttpOnly; … » as TWO lines (seen 15/12). A piece that doesn't start with
 * `name=` (a cookie name, then "=") continues the previous line, after ", ".
 */
export function rejoinSetCookies(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const startsACookie = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+=/.test(line);
    if (!startsACookie && out.length > 0) out[out.length - 1] += `, ${line}`;
    else out.push(line);
  }
  return out;
}

/** A Set-Cookie line's Expires as epoch seconds, or NaN when absent / unparseable. */
export function setCookieExpires(line: string): number {
  const m = /;\s*expires=([^;]+)/i.exec(line);
  return m ? Math.floor(Date.parse(m[1]) / 1000) : NaN;
}
