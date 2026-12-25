// THE VOX APP SHELL (#725, components/vox/AppShell.tsx), signed in as a vox
// CUSTOMER on vox.localhost (ACCOUNTS["app-shell"]: browser-34 owns ONE mock
// agent, browser-35 none: the wizard captures). The shell is behind the
// CODE CONSTANT (lib/vox-app-shell-switch.ts VOX_APP_SHELL_SERVED). With it ON
// in this tree, the suite runs against the run's OWN app (CI: group switches,
// no second build). With it OFF, only against a SECOND app built from a
// throwaway copy with the constant flipped on, on the run's database
// (run-browser-suites.mjs --app-shell, or --app-shell-base-url;
// BROWSER_APP_SHELL_BASE_URL); without one, ONE line « app shell: not run … »
// and green. An app WITHOUT the shell where it is expected is RED.
//
// The pass (on the app-shell app), fr, one sign-in:
//   (a) 1280, « Mes agents » and the agent page: ONE <nav> landmark, named;
//       the skip link is the first Tab stop and lands in the shell's <main>
//       (the next Tab is inside it); aria-current="page" on exactly ONE item
//       (« Mes agents », then the open agent's row); the current bar is a
//       visible box (::before, width >= 2 px, opaque) + a heavier weight than
//       a non-current item: never colour alone (presence: the bar planted
//       away is RED); « Documentation » is in its own list, below every
//       destination by >= 24 px, above the account block, never current; the
//       trial line is not clipped (scrollWidth <= clientWidth, scrollHeight <=
//       clientHeight; presence: a planted 40 px nowrap box is RED); the e-mail
//       line's title = its text = the full address. The new-agent page
//       (expanded): aria-current on « Nouvel agent » only, « Mes agents »
//       neither current nor marked (data-ancestor). On the agent page (1280
//       AND 390): its first « i », opened by keyboard, has its note AT it
//       (inside the viewport, inline start within (button.x − note.width,
//       button.x + button.width), top / bottom <= 10 px from the button per
//       data-side); presence: a planted `.vx-app__main{container-type:
//       inline-size}` (position:fixed then resolves against the main, offset
//       by the rail) is RED; at 390 the LAST « i », centred, with the main's
//       top >= 200 px above the viewport asserted before each open (real and
//       planted), so the planted note lands >= 200 px off: deterministic.
//   (b) 1280, collapsed: every link / button of the rail has a NON-EMPTY name
//       from its content or aria-label (title excluded: the label must stay in
//       the accessibility tree; presence: the labels planted display:none are
//       RED); each control's label is its tooltip, shown on KEYBOARD focus (a
//       real Tab walk through the rail) and on hover; the state survives a
//       reload (localStorage), then expanded again.
//   932 × 430 (a landscape phone: the wide rail on a short screen), expanded
//       and collapsed: « Se déconnecter » starts below the fold and a wheel over
//       the rail brings it inside the viewport, on top at its centre
//       (presence: the rail planted overflow:hidden leaves it out of reach: RED).
//   (d) every agent row of the rail exposes « <prefix> <state word> » in its
//       accessible name, the word of its dot's data-state (presence: the
//       screen-reader word planted display:none is RED).
//   390: the drawer opens from « Menu »: named by its title, focus inside on
//       open, 10 PLAIN Tab + 10 PLAIN Shift+Tab stay inside (the trap is the
//       hook's keydown, so a plain Tab is the same path on every engine;
//       WebKit also runs Option-Tab, helpers TAB_KEY), Escape closes, focus
//       back on « Menu ». On every shell page (Mes agents, the agent page, the
//       new-agent page, Appels, Facturation, Paramètres): no horizontal
//       scroll, and THE LINUX-FONT WIDTH CHECK: every visible button / select /
//       pill / .vx-btn keeps its text inside its box with SHELL_FIT_HEADROOM
//       px to spare (a select: its option text + headroom <= its content box,
//       suite 93's selectFit; any other: a SHELL_FIT_HEADROOM-wide spacer
//       added after its text keeps the same line count, no clipping in it or
//       its text's own box, nothing past the viewport, no page overflow).
//       Linux fonts render wider than macOS (suite 93's select: 303 px for 296
//       on the CI runner), the headroom is that margin. Presence, on « Menu »:
//       its box planted 10 px wider than its content is RED, planted
//       SHELL_FIT_HEADROOM + 6 px wider is GREEN (the sensor both ways).
//   THE /compte 404 IN THE SHELL (#761), 390 then 1280: /fr/compte/agents/<random uuid> and
//       /fr/compte/nope (compte/[...rest]) → response.status() 404, the shell (1280: the rail's
//       nav; 390: « Menu » and the drawer), exactly ONE h1 (the 404's), ZERO aria-current in the
//       shell's nav after the 404's layout effect (and in the opened drawer), the link « Retour à
//       Mes agents » in the main; at 390 the top bar's height = « Mes agents »' ± 2 px (a short
//       page never stretches it; presence: `.vx-app{grid-template-rows:1fr 1fr}` planted → RED); the link → /fr/compte/agents, where aria-current is back on
//       « Mes agents » (presence: the zero-count sensor is live). Signed out (a fresh context):
//       /fr/compte/nope → the sign-in page by a redirect, as /fr/compte/agents, never a 404.
//   1280, browser-35 (the rail's re-read, #725 follow-up): the wizard's REAL
//       create → the new row in the rail with no reload (a window marker
//       survives); its row's link → the agent page; presence: a rename with
//       the shell's server actions aborted → the row keeps its old name (the
//       re-read was attempted) → RED; a rename → the new name; « Agent
//       activé » off (the agent first numbered by psql: a numberless agent is
//       « À terminer » whatever its on / off) → the mark setup_incomplete →
//       off; « English » in the account block → the same agent page under /en
//       (lang en, ONE <nav>); the delete of a SECOND, psql-written agent (the
//       plan's first one is never deletable) → its row gone. Rows and the
//       mock number removed in a finally.
// --captures only (with the pass above):
//   (c) 1280 × 720 with 5 agents with LONG names (4 seeded by psql, removed in
//       the finally): « Appels » inside the viewport with the rail unscrolled;
//       the agents sub-list holds ALL 5, ends above « Appels », overflows its
//       cap (scrollHeight > clientHeight, overflow-y auto) and a wheel over it
//       scrolls IT, not the rail (« Appels » unmoved); (d) again on the five
//       rows; the open agent's page with the rail's LAST row: that row is
//       current and scrolled into view inside the list. Presence: the
//       sub-list's cap planted away (no max height, visible overflow) is RED.
//       Captured fr + en.
//   captures fr × 390 + 1280: the shell 404 (the real routes); the shell ERROR page and the root
//       error page a failing /compte layout gets (public header + footer): no route reaches them
//       without a hook in product code, so their server render (./status-page-html.ts) is swapped
//       into a live page's <main> (/compte/appels: the shell; /tarifs: the public chrome).
//   captures fr + en × 390 + 1280: Mes agents, the agent page, Appels,
//       Facturation, Paramètres, the new-agent wizard (browser-35, no agent),
//       the drawer open (390), the collapsed rail (1280), 932 × 430 scrolled
//       to « Se déconnecter » (expanded, collapsed).
// WebKit (--engine webkit, the local HTTPS front): every section runs; the
// skip link's Tab is helpers TAB_KEY (Option-Tab), the drawer runs plain Tab
// AND Option-Tab.
// `timing: app-shell · <section> <s>` per section.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import type { BrowserContext, Locator, Page } from "playwright-core";

import { VOX_PATHS } from "../../../components/vox/routes";
import { VOX_APP_SHELL_SERVED } from "../../../lib/vox-app-shell-switch";
import { statusPageHtml } from "./status-page-html";
import { FIT_HEADROOM, fitCheck, fitLine } from "./width-fit";
import { ACCOUNTS, ENGINE, SHIFT_TAB_KEY, TAB_KEY, accountEmail, assert, captureForReview, networkQuiet, newSession, ok, psql, runSuite, signInVox, until, waitUntil, type Locale } from "./helpers";

/** The room a label keeps in its box for wider (Linux) fonts (the shared check: width-fit.ts). */
const SHELL_FIT_HEADROOM = FIT_HEADROOM;
/** « Documentation » sits apart: at least this far below the last destination. */
const DOCS_GAP_MIN = 24;
/** The seeded long agents' address: the marker the cleanup deletes by (example.com: the fixtures guard). */
const LONG_AGENT_URL = "https://agent.example.com/vox-long";
const LONG_AGENT_NAMES = [
  "Agent long 1 · accueil téléphonique du cabinet exemple, ligne principale du samedi matin",
  "Agent long 2 · prise de rendez-vous de l'atelier exemple pour les clients en dehors des heures",
  "Agent long 3 · standard de la maison exemple, renvoi des appels du service après-vente",
  "Agent long 4 · réponses aux questions fréquentes de la boutique exemple pendant les congés",
];

const CAPTURES = !!process.env.BROWSER_CAPTURES_DIR;
const secs = (t: number) => `${((Date.now() - t) / 1000).toFixed(1)}s`;
const timing = (what: string, t: number) => console.log(`timing: app-shell · ${what} ${secs(t)}`);

type ShellCopy = {
  nav: Record<"label" | "agents" | "calls" | "settings" | "billing" | "docs" | "menu", string>;
  shell: Record<"menuTitle" | "close" | "collapse" | "expand" | "statePrefix" | "newAgent", string>;
  pill: Record<"online" | "off" | "unreachable" | "setup_incomplete" | "check", string>;
  skip: string;
};
/** The shell's words of a locale, read from the vox messages (never typed here). */
function copy(l: Locale): ShellCopy {
  const m = (JSON.parse(readFileSync(path.join(__dirname, "..", "..", "..", "messages", "vox", `${l}.json`), "utf8")) as {
    Vox: { account: { nav: ShellCopy["nav"]; shell: ShellCopy["shell"] }; kit: { pill: ShellCopy["pill"] }; shell: { skip: string } };
  }).Vox;
  return { nav: m.account.nav, shell: m.account.shell, pill: m.kit.pill, skip: m.shell.skip };
}

type StatusCopy = { notFoundH1: string; back: string; agentsH1: string };
/** The /compte 404's words of a locale, read from the vox messages (Vox.status.account). */
function statusCopy(l: Locale): StatusCopy {
  const m = (JSON.parse(readFileSync(path.join(__dirname, "..", "..", "..", "messages", "vox", `${l}.json`), "utf8")) as {
    Vox: { status: { account: { notFound: { h1: string }; agents: string } }; account: { agents: { h1: string } } };
  }).Vox;
  return { notFoundH1: m.status.account.notFound.h1, back: m.status.account.agents, agentsH1: m.account.agents.h1 };
}
/** Every aria-current inside the shell's navs (the rail's, and the drawer's while open). */
const SHELL_CURRENT = "[data-app-shell] nav [aria-current]";

/**
 * The shell 404 at `url`: status 404 (response.status()), the shell there (1280: the rail's nav
 * visible; 390: the top bar's « Menu », and the drawer opened holds no current either), exactly ONE
 * h1 (the 404's), the link back to « Mes agents » in the main, and ZERO aria-current in the shell's
 * nav once the 404's layout effect has run (a destination the URL alone would mark: /compte/appels
 * reads « Appels »). Returns its time in ms.
 */
const barHeight = (page: Page) => page.locator(".vx-app__bar").evaluate((b) => b.getBoundingClientRect().height);
/** The 404's short content never stretches the 390 top bar: its height = « Mes agents »' (± 2 px). */
const BAR_SLACK_PX = 2;
async function proveShell404(page: Page, S: StatusCopy, href: string, agentsHref: string, what: string, w: 390 | 1280, barRef?: number): Promise<number> {
  const t0 = Date.now();
  const res = await until(`${what}: the page`, page.goto(href, { waitUntil: "load" }));
  assert.equal(res?.status(), 404, `${what}: the response is a 404 (got ${res?.status()})`);
  await until(`${what}: the 404's h1 in the shell's main`, page.locator("[data-app-shell] main#vx-main h1").waitFor());
  const h1s = (await page.locator("h1").allTextContents()).map((x) => x.trim());
  assert.deepEqual(h1s, [S.notFoundH1], `${what}: exactly one h1, the 404's`);
  await waitUntil(`${what}: no aria-current in the shell's nav (after the 404's effect)`, async () => (await page.locator(SHELL_CURRENT).count()) === 0);
  if (w === 1280) assert.ok(await page.locator(".vx-app__rail nav.vx-app__nav").isVisible(), `${what}: the rail's nav is visible`);
  else {
    const menu = page.locator(".vx-app__bar .vx-app__menu");
    assert.ok(await menu.isVisible(), `${what}: the top bar's « Menu » is visible`);
    const bar = await barHeight(page);
    assert.ok(barRef !== undefined && Math.abs(bar - barRef) <= BAR_SLACK_PX, `${what}: the top bar is ${bar.toFixed(1)} px tall, « Mes agents »' is ${barRef?.toFixed(1)} px (± ${BAR_SLACK_PX}): a short page stretched it`);
    await menu.click();
    await waitUntil(`${what}: the drawer open`, () => page.locator("dialog.vx-app__drawer").evaluate((d) => (d as HTMLDialogElement).open));
    assert.equal(await page.locator("dialog.vx-app__drawer nav [aria-current]").count(), 0, `${what}: nothing current in the drawer either`);
    await page.keyboard.press("Escape");
    await waitUntil(`${what}: the drawer closed`, () => page.locator("dialog.vx-app__drawer").evaluate((d) => !(d as HTMLDialogElement).open));
  }
  const back = page.locator(`main#vx-main a[href="${agentsHref}"]`);
  assert.deepEqual((await back.allTextContents()).map((x) => x.trim()), [S.back], `${what}: one link « ${S.back} » to ${agentsHref} in the main`);
  return Date.now() - t0;
}

async function plantRule(page: Page, id: string, rule: string): Promise<void> {
  await page.evaluate(
    ([i, r]) => {
      const st = document.head.appendChild(document.createElement("style"));
      st.id = i;
      st.textContent = r;
    },
    [id, rule] as const,
  );
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}
async function unplant(page: Page, id: string): Promise<void> {
  await page.evaluate((i) => document.getElementById(i)?.remove(), id);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

/** A shell page loaded: the shell's <main> there, the network quiet. */
async function loadShellPage(page: Page, url: string, what: string): Promise<void> {
  await until(`${what}: the page`, page.goto(url, { waitUntil: "load" }));
  await until(`${what}: the shell's <main>`, page.locator("[data-app-shell] main#vx-main").waitFor());
  await networkQuiet(page, what, 300, 20_000);
}

/**
 * The accessible name of each element matching `sel`, from aria-label /
 * aria-labelledby, else its content (aria-hidden, display:none and
 * visibility:hidden subtrees skipped; a visually hidden label COUNTS). The
 * title is returned apart and never used as the name.
 */
function contentNames(page: Page, sel: string): Promise<{ what: string; name: string; title: string | null }[]> {
  return page.evaluate((s) => {
    const nameOf = (el: Element): string => {
      const al = el.getAttribute("aria-label");
      if (al && al.trim()) return al.trim();
      const lb = el.getAttribute("aria-labelledby");
      if (lb) return lb.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").replace(/\s+/g, " ").trim();
      const parts: string[] = [];
      const walk = (n: Node) => {
        for (const c of Array.from(n.childNodes)) {
          if (c.nodeType === Node.TEXT_NODE) parts.push(c.textContent ?? "");
          else if (c.nodeType === Node.ELEMENT_NODE) {
            const e = c as Element;
            if (e.getAttribute("aria-hidden") === "true") continue;
            const cs = getComputedStyle(e);
            if (cs.display === "none" || cs.visibility === "hidden") continue;
            walk(e);
          }
        }
      };
      walk(el);
      return parts.join("").replace(/\s+/g, " ").trim();
    };
    return [...document.querySelectorAll(s)].map((el) => ({
      what: `${el.tagName.toLowerCase()}.${String(el.getAttribute("class") ?? "").split(/\s+/)[0]}${el.getAttribute("href") ? `[${el.getAttribute("href")}]` : ""}`,
      name: nameOf(el),
      title: el.getAttribute("title"),
    }));
  }, sel);
}

/** The rail's agent rows: each one's content name and its dot's state. */
async function agentMarks(page: Page, scope: string): Promise<{ name: string; state: string | null; dotHidden: boolean }[]> {
  const names = await contentNames(page, `${scope} a.vx-app__agent:has(.vx-app__dot)`);
  const states = await page.evaluate(
    (s) =>
      [...document.querySelectorAll(`${s} a.vx-app__agent:has(.vx-app__dot)`)].map((a) => {
        const dot = a.querySelector(".vx-app__dot");
        return { state: dot?.getAttribute("data-state") ?? null, dotHidden: dot?.getAttribute("aria-hidden") === "true" };
      }),
    scope,
  );
  return names.map((n, i) => ({ name: n.name, ...states[i] }));
}

/** (d): every agent row names its state; returns the printed summary. */
async function proveMarks(page: Page, C: ShellCopy, scope: string, what: string, minRows: number): Promise<string> {
  const marks = await agentMarks(page, scope);
  assert.ok(marks.length >= minRows, `${what}: ${marks.length} agent row(s) in the rail, expected >= ${minRows}`);
  for (const m of marks) {
    const word = C.pill[(m.state ?? "check") as keyof ShellCopy["pill"]];
    assert.ok(word, `${what}: the dot's state « ${m.state} » has no word in the messages`);
    assert.ok(m.dotHidden, `${what}: the dot of « ${m.name} » must be aria-hidden (its word is the text)`);
    assert.ok(m.name.endsWith(`${C.shell.statePrefix} ${word}`), `${what}: « ${m.name} » does not expose « ${C.shell.statePrefix} ${word} » to assistive tech`);
  }
  return marks.map((m) => `« …${m.name.slice(-32)} »`).join(" · ");
}

/** What the rail's geometry says at this viewport (c). */
function railRoom(page: Page) {
  return page.evaluate(() => {
    const rail = document.querySelector<HTMLElement>(".vx-app__rail")!;
    const calls = rail.querySelector<HTMLElement>('li[data-section="calls"] > a')!;
    const sub = rail.querySelector<HTMLElement>(".vx-app__sub");
    const c = calls.getBoundingClientRect();
    const s = sub?.getBoundingClientRect();
    const hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
    return {
      railScrollTop: rail.scrollTop,
      callsTop: c.top,
      callsBottom: c.bottom,
      callsOnTop: !!hit && (hit === calls || calls.contains(hit)),
      vh: innerHeight,
      subBottom: s?.bottom ?? 0,
      subScrollH: sub?.scrollHeight ?? 0,
      subClientH: sub?.clientHeight ?? 0,
      subOverflowY: sub ? getComputedStyle(sub).overflowY : "none",
      rows: sub?.querySelectorAll("li[data-agent]").length ?? 0,
    };
  });
}

/** (c) the sensor: the sub-list overflows its cap AND can scroll (overflow-y auto / scroll). */
const subScrolls = (r: { subScrollH: number; subClientH: number; subOverflowY: string }) => r.subScrollH > r.subClientH + 1 && /^(auto|scroll)$/.test(r.subOverflowY);

/** The trial line's box: is its text clipped? */
const planBox = (page: Page) =>
  page.evaluate(() => {
    const p = document.querySelector<HTMLElement>(".vx-app__rail [data-account-plan]");
    return p ? { text: (p.textContent ?? "").trim(), sw: p.scrollWidth, cw: p.clientWidth, sh: p.scrollHeight, ch: p.clientHeight } : null;
  });

/** The current item's bar (::before) and the weights of a current vs a non-current item. */
const currentBar = (page: Page) =>
  page.evaluate(() => {
    const cur = [...document.querySelectorAll<HTMLElement>('.vx-app__rail [aria-current="page"]')];
    const other = document.querySelector<HTMLElement>('.vx-app__rail li[data-section="settings"] > a:not([aria-current])') ?? document.querySelector<HTMLElement>('.vx-app__rail li[data-section="calls"] > a:not([aria-current])');
    const el = cur[0];
    if (!el) return { count: 0, text: "", bar: null, weight: 0, otherWeight: 0 };
    const b = getComputedStyle(el, "::before");
    const opaque = !/^(transparent|rgba\(\d+, \d+, \d+, 0\))$/.test(b.backgroundColor);
    return {
      count: cur.length,
      text: (el.querySelector(".vx-app__label, .vx-app__name")?.textContent ?? el.textContent ?? "").trim(),
      bar: b.content !== "none" && b.content !== "normal" ? { w: parseFloat(b.width), h: parseFloat(b.height), opaque, bg: b.backgroundColor } : null,
      weight: Number(getComputedStyle(el).fontWeight),
      otherWeight: other ? Number(getComputedStyle(other).fontWeight) : 0,
    };
  });

async function proveCurrent(page: Page, what: string, expectText: string): Promise<void> {
  const c = await currentBar(page);
  assert.equal(c.count, 1, `${what}: aria-current="page" on exactly one rail item (got ${c.count})`);
  assert.equal(c.text, expectText, `${what}: the current item`);
  assert.ok(c.bar && c.bar.w >= 2 && c.bar.h >= 12 && c.bar.opaque, `${what}: the current bar must be a visible box (::before), got ${JSON.stringify(c.bar)}`);
  assert.ok(c.weight > c.otherWeight, `${what}: the current item is heavier than a non-current one (${c.weight} vs ${c.otherWeight}): not colour alone`);
  ok(`${what}: aria-current on ONE item (« ${expectText} »), its bar ${c.bar.w}×${c.bar.h} px ${c.bar.bg}, weight ${c.weight} vs ${c.otherWeight}`);
}

/** Keyboard focus on `target` (Shift+Tab, Tab; else Tab, Shift+Tab), so it matches :focus-visible (suite 93's focusByKeyboard). */
async function focusByKeyboard(page: Page, target: Locator, what: string): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const isVisible = () => target.evaluate((e) => document.activeElement === e && e.matches(":focus-visible"));
  await target.focus();
  await page.keyboard.press(SHIFT_TAB_KEY);
  await page.keyboard.press(TAB_KEY);
  // The element BEFORE may be an « i » whose note opens on focus (Tab then enters the note): come back the other way.
  if (!(await isVisible())) {
    await page.keyboard.press("Escape");
    await target.focus();
    await page.keyboard.press(TAB_KEY);
    await page.keyboard.press(SHIFT_TAB_KEY);
  }
  assert.ok(await isVisible(), `${what}: keyboard focus (:focus-visible) on the « i »`);
}

type TipPlace = { side: string | null; btn: { x: number; y: number; w: number; h: number }; note: { x: number; y: number; w: number; h: number }; vw: number; vh: number };
/** The open note's box against its « i » button's. */
const tipPlace = (page: Page, topic: string): Promise<TipPlace> =>
  page.evaluate((t) => {
    const b = document.querySelector<HTMLElement>(`[data-infotip-button="${t}"]`)!.getBoundingClientRect();
    const nEl = document.querySelector<HTMLElement>(`[data-infotip-note="${t}"]`)!;
    const n = nEl.getBoundingClientRect();
    return { side: nEl.dataset.side ?? null, btn: { x: b.left, y: b.top, w: b.width, h: b.height }, note: { x: n.left, y: n.top, w: n.width, h: n.height }, vw: innerWidth, vh: innerHeight };
  }, topic);
/** The note sits AT its button: inside the viewport, its inline start within (button.x − note.width, button.x + button.width), its top / bottom touching the button's per data-side (<= TIP_TOUCH_PX apart). */
const TIP_TOUCH_PX = 10;
function tipProblems(p: TipPlace): string[] {
  const out: string[] = [];
  const { btn: b, note: n } = p;
  if (n.x < -0.5 || n.y < -0.5 || n.x + n.w > p.vw + 0.5 || n.y + n.h > p.vh + 0.5) out.push(`the note ${Math.round(n.x)},${Math.round(n.y)} ${Math.round(n.w)}×${Math.round(n.h)} is not inside the ${p.vw}×${p.vh} viewport`);
  if (!(n.x >= b.x - n.w - 0.5 && n.x <= b.x + b.w + 0.5)) out.push(`its inline start ${n.x.toFixed(0)} is outside (${(b.x - n.w).toFixed(0)}, ${(b.x + b.w).toFixed(0)})`);
  const gap = p.side === "above" ? b.y - (n.y + n.h) : n.y - (b.y + b.h);
  if (!(p.side === "below" || p.side === "above")) out.push(`data-side is ${p.side}`);
  else if (gap < -0.5 || gap > TIP_TOUCH_PX) out.push(`its ${p.side === "above" ? "bottom" : "top"} is ${gap.toFixed(1)} px from the button (0–${TIP_TOUCH_PX})`);
  return out;
}

/** How far ABOVE the viewport top the shell's <main> must start at 390 (the presence's offset, deterministic). */
const MAIN_ABOVE_PX = 200;

/**
 * An « i » of the agent page, opened by keyboard: its note placed AT it. Presence: a planted container on
 * the shell's main (position:fixed then resolves against it) → RED.
 *   1280: the first « i » (the rail offsets the main by its width: the planted note lands shifted by it).
 *   390 (`deep`): the LAST « i », scrolled to the viewport centre, with the main's top <= −MAIN_ABOVE_PX
 *   asserted as a precondition before EACH open (the real one and the planted one alike): the planted
 *   note then lands >= MAIN_ABOVE_PX px off, whatever the page's length.
 */
async function proveInfoTipPlace(page: Page, what: string, deep = false): Promise<void> {
  const all = page.locator("#vx-main [data-infotip-button]");
  await until(`${what}: an « i » on the agent page`, all.first().waitFor());
  const btn = deep ? all.last() : all.first();
  const topic = (await btn.getAttribute("data-infotip-button")) ?? "";
  const note = page.locator(`[data-infotip-note="${topic}"]`);
  const mainTop = () => page.evaluate(() => document.getElementById("vx-main")!.getBoundingClientRect().top);
  const open = async () => {
    let pre: number | null = null;
    if (deep) {
      await btn.evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
      pre = await mainTop();
      assert.ok(pre <= -MAIN_ABOVE_PX, `${what}: precondition: the main's top must be >= ${MAIN_ABOVE_PX} px above the viewport with « ${topic} » centred (it is at ${pre.toFixed(0)} px)`);
    }
    await focusByKeyboard(page, btn, what);
    await waitUntil(`${what}: the « ${topic} » note open and placed`, () => note.evaluate((n) => !(n as HTMLElement).hidden && getComputedStyle(n).visibility === "visible" && !!(n as HTMLElement).dataset.side));
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    if (deep) {
      const at = await mainTop();
      assert.ok(at <= -MAIN_ABOVE_PX, `${what}: the main's top moved to ${at.toFixed(0)} px while opening (must stay <= −${MAIN_ABOVE_PX})`);
    }
    return { place: await tipPlace(page, topic), pre };
  };
  const close = async () => {
    await page.keyboard.press("Escape");
    await waitUntil(`${what}: the note closed`, () => note.evaluate((n) => (n as HTMLElement).hidden));
  };
  const real = await open();
  await close();
  const bad = tipProblems(real.place);
  assert.deepEqual(bad, [], `${what}: the « ${topic} » note is not placed at its button: ${bad.join("; ")}`);
  // The plant makes .vx-app__main a containing block for position:fixed descendants (`contain: layout`),
  // the failure mode this check exists for. (`container-type` alone does NOT: the CSSWG dropped layout
  // containment from it, and Chromium places the note correctly under it, as measured 15/12.)
  await plantRule(page, "planted-main-container", ".vx-app__main{contain:layout !important}");
  const off = await open();
  await close();
  await unplant(page, "planted-main-container");
  const offBad = tipProblems(off.place);
  assert.ok(offBad.length > 0, `presence: with a planted « contain: layout » on .vx-app__main the note must read as misplaced (${JSON.stringify(off)})`);
  const pre = deep ? ` (main top ${real.pre!.toFixed(0)} / ${off.pre!.toFixed(0)} px, <= −${MAIN_ABOVE_PX} before each open)` : "";
  ok(`${what}: the « ${topic} » note (keyboard) sits at its « i », ${real.place.side}, start ${real.place.note.x.toFixed(0)} vs button ${real.place.btn.x.toFixed(0)}${pre}; presence: a planted container on the main → ${offBad[0]} → RED`);
}

/** Signs in on the vox host and returns the context, page and vox origin. */
async function voxSession(l: Locale, w: 390 | 1280, n: number, voxOrigin: string): Promise<{ context: BrowserContext; page: Page }> {
  const s = await newSession(l, w);
  await signInVox(s.page, l, n, voxOrigin);
  return s;
}

/**
 * The app suite 95 runs against: the switch ON in this tree → the run's own app (BROWSER_BASE_URL);
 * OFF → the shell-ON second app (BROWSER_APP_SHELL_BASE_URL) or none ("").
 */
function shellAppBase(served: boolean, appShellBase: string | undefined, runBase: string | undefined): string {
  return ((served ? runBase : appShellBase) ?? "").replace(/\/$/, "");
}

/** The created agent's address: the marker the cleanup deletes by (example.com: it resolves, the create's DNS check passes; never called). */
const RAIL_AGENT_URL = "https://example.com/vox-rail-check";
const RAIL_AGENT_NAME = "Agent rail mock";
const RAIL_SECOND_NAME = "Agent rail mock 2";
/** The created agent's mock number (the reserved +33 1 99 00 range: the fixtures guard). */
const RAIL_E164 = "+33199009935";

/** The agent editor's « Enregistrer les réglages », read from the vox messages. */
function saveLabel(l: Locale): string {
  return (JSON.parse(readFileSync(path.join(__dirname, "..", "..", "..", "messages", "vox", `${l}.json`), "utf8")) as { Vox: { account: { agent: { save: string } } } }).Vox.account.agent.save;
}

/** The number step's « Prendre ce numéro », read from the vox messages. */
function takeLabel(l: Locale): string {
  return (JSON.parse(readFileSync(path.join(__dirname, "..", "..", "..", "messages", "vox", `${l}.json`), "utf8")) as { Vox: { account: { wizard: { number: { take: string } } } } }).Vox.account.wizard.number.take;
}

/** The rail's agent rows: id, name, the dot's state. */
function railRows(page: Page): Promise<{ id: string; name: string; state: string }[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll(".vx-app__rail li[data-agent]")].map((li) => ({
      id: li.getAttribute("data-agent") ?? "",
      name: (li.querySelector(".vx-app__name")?.textContent ?? "").trim(),
      state: li.querySelector(".vx-app__dot")?.getAttribute("data-state") ?? "",
    })),
  );
}

/**
 * The rail follows the account's agent writes WITHOUT a reload (a window marker set after the first
 * load must survive every step), and the account block's fr / en switch lands on the same page:
 *   the wizard's create (« Continuer », a REAL create on the run's database) → the new row;
 *   presence: a rename with the shell's server actions planted away (aborted) → the row keeps its
 *     old name (and the refresh WAS attempted: an aborted action counted) → the sensor reads RED;
 *   a rename → the row's new name (and a psql-written second agent appears: the re-read);
 *   « Agent activé » off, once the agent has a (psql) number → the mark setup_incomplete → off;
 *   « English » in the account block → /en/… of the same agent page (lang en, the rail in English);
 *   the delete of the second agent (the plan's first is never deletable) → its row gone.
 *   Cleanup (finally): both rows by their marker address, the mock number.
 */
async function railFollowsWrites(VOX: string, account: number): Promise<void> {
  const email = accountEmail(account);
  const fr = copy("fr");
  const en = copy("en");
  const { context, page } = await voxSession("fr", 1280, account, VOX);
  try {
    await loadShellPage(page, `${VOX}/fr${VOX_PATHS.newAgent}`, "rail: the new-agent page");
    assert.deepEqual(await railRows(page), [], `rail: ${email} starts with no agent`);
    await page.evaluate(() => ((window as unknown as { __railMarker?: number }).__railMarker = 1));
    const noReload = async (what: string) => {
      const kept = await page.evaluate(() => (window as unknown as { __railMarker?: number }).__railMarker === 1);
      assert.ok(kept, `rail: ${what} reloaded the page (the window marker is gone)`);
    };

    // The create, through the real wizard.
    await page.locator('input[id$="-name"]').fill(RAIL_AGENT_NAME);
    await page.locator('[data-agent-choice] input[value="own"]').check(); // a new agent starts on the demo
    await page.locator('input[type="url"][id$="-url"]').fill(RAIL_AGENT_URL);
    await page.locator('[data-next="details"]').click();
    // What the wizard shows (step, the status line's problem key and text, the fields; never the secret):
    // printed before the wait, so a refused create explains itself.
    const onScreen = () =>
      page.evaluate(() => {
        const v = (sel: string) => (document.querySelector<HTMLInputElement>(sel)?.value ?? "?");
        const st = document.querySelector<HTMLElement>("[data-problem]");
        return `step=${document.querySelector(".vx-wizard")?.getAttribute("data-step") ?? "?"} problem=« ${st?.dataset.problem ?? "?"} » status=« ${(st?.textContent ?? "").trim()} » name=« ${v('input[id$="-name"]')} » url=« ${v('input[type="url"][id$="-url"]')} » created=${document.querySelectorAll("[data-created]").length}`;
      });
    await waitUntil("rail: the create answered (the secret shown, or a problem line)", () => page.evaluate(() => !!document.querySelector("[data-created]") || !!document.querySelector<HTMLElement>("[data-problem]")?.dataset.problem), 20_000).catch(() => undefined);
    console.log(`rail: after « Continuer »: ${await onScreen()}`);
    await waitUntil("rail: the create shows its secret", () => page.locator("[data-created]").count().then((n) => n === 1), 20_000).catch(async (e: Error) => {
      throw new Error(`${e.message} (on screen: ${await onScreen()})`);
    });
    await waitUntil("rail: the new agent in the rail", async () => (await railRows(page)).some((r) => r.name === RAIL_AGENT_NAME), 10_000);
    await noReload("the create");
    const created = (await railRows(page)).find((r) => r.name === RAIL_AGENT_NAME)!;
    ok(`rail: the wizard's create (« Continuer ») → « ${RAIL_AGENT_NAME} » in the rail (${created.state}), no reload`);
    // A SECOND agent, written by psql (not a mutation: the rail must NOT show it until the next re-read).
    // The delete step needs it: the plan's FIRST connector is never deletable while connect is active
    // (lib/connectors/deletable.ts firstConnectorLocked), and the trial allows one create only.
    const secondId = psql(
      "insert into connectors (user_id, name, url, mode) select id, :'name', :'url', 'voice' from users where email = :'email' returning id;",
      { email, name: RAIL_SECOND_NAME, url: RAIL_AGENT_URL },
    ).trim();
    assert.ok(secondId, "rail: the second mock agent seeded");
    assert.ok(!(await railRows(page)).some((r) => r.id === secondId), "rail: a psql row is not in the rail before a re-read");

    // To the agent's page through its rail row (a soft navigation: the marker stays).
    await page.locator(`.vx-app__rail li[data-agent="${created.id}"] a`).click();
    await waitUntil("rail: the agent page", () => page.evaluate((id) => location.pathname.endsWith(`/${id}`) && !!document.querySelector('[data-agent-head=""]'), created.id), 20_000);
    await networkQuiet(page, "rail: the agent page", 300, 20_000);
    await noReload("the row's link");
    const nameField = page.locator('main input[id$="-name"]');
    const save = page.locator("main").getByRole("button", { name: saveLabel("fr"), exact: true });
    const saveAs = async (name: string) => {
      await nameField.fill(name);
      await save.click();
      await waitUntil(`rail: « ${name} » saved`, () => page.locator('main [data-status="saved"]').count().then((n) => n === 1), 20_000);
    };

    // Presence: the shell's server actions planted away → the rail must stay stale.
    let aborted = 0;
    const plant = (route: import("playwright-core").Route) => {
      if (route.request().headers()["next-action"]) {
        aborted++;
        return route.abort();
      }
      return route.fallback();
    };
    await page.route("**/*", plant);
    const blockedName = `${RAIL_AGENT_NAME} bloqué`;
    await saveAs(blockedName);
    await waitUntil("presence: the refresh attempted (an aborted server action)", () => aborted > 0, 10_000);
    await page.waitForTimeout(1_500);
    const stale = (await railRows(page)).find((r) => r.id === created.id);
    await page.unroute("**/*", plant);
    assert.equal(stale?.name, RAIL_AGENT_NAME, `presence: with the re-read planted away the rail must keep the OLD name (got « ${stale?.name} »)`);
    ok(`presence: the rail's re-read planted away (${aborted} server action(s) aborted) → the row keeps « ${RAIL_AGENT_NAME} » after the rename → RED`);

    // The rename, for real.
    const renamed = `${RAIL_AGENT_NAME} renommé`;
    await saveAs(renamed);
    await waitUntil(`rail: the row renamed « ${renamed} »`, async () => (await railRows(page)).find((r) => r.id === created.id)?.name === renamed, 10_000);
    await noReload("the rename");
    assert.ok((await railRows(page)).some((r) => r.id === secondId), "rail: the re-read also brings the psql-written second agent");
    ok(`rail: a rename → the row reads « ${renamed} » (and the re-read lists the second agent), no reload`);

    // The avatar picker, by keyboard, then saved with the page's one save bar.
    {
      const pictures: string[] = [];
      const seen = (r: import("playwright-core").Request) => void (r.url().includes("/vox/avatars/") && pictures.push(r.url()));
      page.on("request", seen);
      const opener = page.locator("main [data-avatar-open]");
      const checked = () => page.evaluate(() => document.querySelector<HTMLInputElement>("dialog[open] [data-avatar-group] input:checked")?.value ?? null);
      const focused = () => page.evaluate(() => ({ radio: (document.activeElement as HTMLInputElement | null)?.type === "radio", opener: !!document.activeElement?.hasAttribute("data-avatar-open") }));
      const head = () => page.locator("main [data-agent-head] [data-agent-avatar]").getAttribute("data-agent-avatar");
      const open = async () => {
        await opener.focus();
        await page.keyboard.press("Enter");
        await waitUntil("avatar: the picker open, the focus on its checked choice", async () => (await focused()).radio, 10_000);
      };
      assert.equal(await head(), "none", "avatar: none by default (the initial)");
      assert.equal(await page.locator("[data-avatar-group]").count(), 0, "avatar: the closed picker holds no picture");
      await open();
      assert.equal(await checked(), "", "avatar: « Sans avatar » checked when none is stored");
      await waitUntil("avatar: the 20 pictures requested once open", async () => new Set(pictures).size === 20, 10_000);
      // The arrows walk the ONE group (from the last choice, Down wraps to the first).
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      assert.equal(await checked(), "02", "avatar: two Down → avatar 2");
      await page.keyboard.press("Escape");
      await waitUntil("avatar: Escape closes, the focus back on the button", async () => (await focused()).opener && (await page.locator("dialog[open]").count()) === 0, 10_000);
      // The browser hides the dialog first and fires its "close" event after: an Enter in between is
      // lost (the page still holds the picker open, then closes it). The pictures go when the page knows.
      await waitUntil("avatar: the page knows the picker is closed", async () => (await page.locator("[data-avatar-group]").count()) === 0, 10_000);
      assert.equal(await head(), "none", "avatar: Escape changes nothing");
      await open();
      await page.keyboard.press("ArrowDown");
      await page.locator("[data-avatar-apply]").click();
      assert.equal(await head(), "01", "avatar: the choice shows at once");
      assert.equal((await opener.innerText()).trim(), "Changer d'avatar", "avatar: the button's words follow the choice");
      assert.equal(await page.locator("[data-avatar-unsaved]").count(), 1, "avatar: the header says it is not saved yet");
      const stored = () => psql("select coalesce(avatar, 'none') from connectors where id = :'cid';", { cid: created.id }).trim();
      assert.equal(stored(), "none", "avatar: not stored before the save");
      await save.click();
      await waitUntil("avatar: stored by the page's save", async () => stored() === "01", 20_000);
      await waitUntil("avatar: the unsaved note gone", async () => (await page.locator("[data-avatar-unsaved]").count()) === 0, 10_000);
      const railAvatar = page.locator(`.vx-app__rail li[data-agent="${created.id}"] [data-agent-avatar]`);
      await waitUntil("avatar: the menu shows it after the save", async () => (await railAvatar.getAttribute("data-agent-avatar")) === "01", 10_000);
      await noReload("the avatar");
      page.off("request", seen);
      ok("avatar: the picker by keyboard (no picture before it opens, arrows, Escape + focus back), « Choisir » + the page's save → stored");
    }

    // Off. The product shows a NUMBERLESS agent as « À terminer » whatever its on / off
    // (components/vox/agents.ts voxAgentOf, the rail AND the « Mes agents » card), so the agent gets
    // a number first (psql: a reserved +33 1 99 00 number, not a mutation: the rail still shows
    // setup_incomplete); disabled, it is then « off » (lib/connectors/state.ts: off first).
    const phoneId = psql("insert into phone_numbers (user_id, phone_number, country_code) select id, :'e164', 'FR' from users where email = :'email' returning id;", { email, e164: RAIL_E164 }).trim();
    psql("update connectors set phone_number_id = :'pid' where id = :'cid';", { pid: phoneId, cid: created.id });
    const before = (await railRows(page)).find((r) => r.id === created.id)?.state;
    assert.equal(before, "setup_incomplete", "rail: before the switch, the row still shows the numberless state (no re-read yet)");
    const sw = page.locator('main [role="switch"]').first();
    assert.equal(await sw.getAttribute("aria-checked"), "true", "rail: the agent starts enabled");
    await sw.click();
    await waitUntil("rail: the switch off", async () => (await sw.getAttribute("aria-checked")) === "false", 20_000);
    await waitUntil("rail: the row's mark off", async () => (await railRows(page)).find((r) => r.id === created.id)?.state === "off", 10_000).catch(async (e: Error) => {
      throw new Error(`${e.message} (rail rows: ${JSON.stringify(await railRows(page))})`);
    });
    const word = await page.locator(`.vx-app__rail li[data-agent="${created.id}"] [data-agent-state]`).textContent();
    assert.ok((word ?? "").includes(fr.pill.off), `rail: the row's state word says « ${fr.pill.off} » (got « ${word} »)`);
    await noReload("the switch");
    ok(`rail: « Agent activé » off (the agent numbered) → the row's mark setup_incomplete → off, its word « ${fr.pill.off} », no reload`);

    // The fr / en switch in the account block: the same page in English.
    const lang = page.locator(".vx-app__rail .vx-app__account [data-lang-switch]");
    assert.equal(await lang.getAttribute("role"), "group", "the switch is a named group (ONE <nav> stays the rail's)");
    await lang.locator('a[hreflang="en"]').click();
    const enPath = `/en${VOX_PATHS.agents}/${encodeURIComponent(created.id)}`;
    await waitUntil(`rail: ${enPath} (the same agent page in English)`, () => page.evaluate((want) => location.pathname === want, enPath), 20_000);
    await until("rail: the English rail", page.locator(`.vx-app__rail nav[aria-label="${en.nav.label}"]`).waitFor());
    await networkQuiet(page, "rail: the English agent page", 300, 20_000);
    const after = await page.evaluate(() => ({ lang: document.documentElement.lang, path: location.pathname, current: document.querySelector('.vx-app__rail [data-lang-switch] a[aria-current="true"]')?.getAttribute("hreflang") ?? null, navs: document.querySelectorAll('nav, [role="navigation"]').length }));
    assert.deepEqual({ lang: after.lang, current: after.current, navs: after.navs }, { lang: "en", current: "en", navs: 1 }, `rail: after « English », the page is in English with the switch on en and ONE nav (${after.path})`);
    ok(`fr / en: « English » in the rail's account block → ${after.path} (the same agent page), lang en, the rail in English, still ONE <nav>`);

    // The delete: the SECOND agent (the first is the plan's, never deletable), reached by its rail row.
    await page.locator(`.vx-app__rail li[data-agent="${secondId}"] a`).click();
    await waitUntil("rail: the second agent's page", () => page.evaluate((id) => location.pathname.endsWith(`/${id}`) && !!document.querySelector("main [data-delete]"), secondId), 20_000);
    await page.locator("main [data-delete]").click();
    await page.locator("[data-delete-confirm]").click();
    await waitUntil("rail: the row gone after the delete", async () => !(await railRows(page)).some((r) => r.id === secondId), 20_000).catch(async (e: Error) => {
      throw new Error(`${e.message} (rail rows: ${JSON.stringify(await railRows(page))}; at ${page.url()})`);
    });
    assert.ok((await railRows(page)).some((r) => r.id === created.id), "rail: the other agent stays");
    await noReload("the delete");
    ok("rail: the delete (the second agent, from its page) → its row gone from the rail, the first stays, no reload");

    // « Choisir un numéro »: the agent put back without a number, the search and the purchase MOCKED
    // (never the provider): a refusal says its reason, then a claim comes back to the agent page.
    psql("update connectors set phone_number_id = null where id = :'cid';", { cid: created.id });
    psql("delete from phone_numbers where phone_number = :'e164';", { e164: RAIL_E164 });
    const json = (status: number, body: unknown) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
    let claims = 0;
    await page.route("**/api/dashboard/connectors/numbers/propose**", (route) => route.fulfill(json(200, { numbers: [{ e164: RAIL_E164 }], offerToken: "mock" })));
    await page.route("**/api/dashboard/connectors/numbers/claim", (route) => {
      claims++;
      if (claims === 1) return route.fulfill(json(409, { error: "daily_purchase_cap" }));
      const id = psql("insert into phone_numbers (user_id, phone_number, country_code) select id, :'e164', 'FR' from users where email = :'email' returning id;", { email, e164: RAIL_E164 }).trim();
      psql("update connectors set phone_number_id = :'pid' where id = :'cid';", { pid: id, cid: created.id });
      return route.fulfill(json(201, { e164: RAIL_E164 }));
    });
    const agentPath = `/fr${VOX_PATHS.agents}/${encodeURIComponent(created.id)}`;
    const toNumberStep = async () => {
      await loadShellPage(page, `${VOX}${agentPath}`, "number: the agent page");
      await page.locator("main [data-choose-number]").click();
      await waitUntil("number: the number step of this agent", () => page.evaluate((id) => location.search === `?agent=${id}` && !!document.querySelector('.vx-wizard[data-step="number"]'), created.id), 20_000);
      await page.locator(`main button:has-text("${takeLabel("fr")}")`).click();
    };
    await toNumberStep();
    await waitUntil("number: the refusal said", () => page.locator('main [data-claim-error="daily_purchase_cap"]').count().then((n) => n === 1), 20_000);
    await toNumberStep();
    await waitUntil("number: back on the agent page, with its number", () => page.evaluate((p) => location.pathname === p && !!document.querySelector('main [data-agent-number=""]'), agentPath), 20_000);
    assert.equal(await page.locator("main [data-choose-number]").count(), 0, "number: the button is gone");
    assert.equal(claims, 2, "number: one claim per try");
    ok("number: « Choisir un numéro » → this agent's number step; a refusal says its reason; a claim (mocked) → back on the agent page with its number");
  } finally {
    // The set-up's last re-read (it asks for one as it closes) may still be on its way through the harness's route.
    await context.unrouteAll({ behavior: "ignoreErrors" });
    await context.close();
    psql("delete from connectors where url = :'url' and user_id = (select id from users where email = :'email');", { email, url: RAIL_AGENT_URL });
    psql("delete from phone_numbers where phone_number = :'e164';", { e164: RAIL_E164 });
  }
  const left = psql("select (select count(*) from connectors where url = :'url') + (select count(*) from phone_numbers where phone_number = :'e164');", { url: RAIL_AGENT_URL, e164: RAIL_E164 }).trim();
  assert.equal(left, "0", "rail: the agents and the mock number are removed");
}

void runSuite(async () => {
  // Where the shell is served: the switch already ON in this tree → the run's OWN app (no second app,
  // no second build: the harness's --app-shell copy refuses an ON tree by design); OFF → only the
  // second app with the constant flipped (--app-shell / --app-shell-base-url), else not run.
  const base = shellAppBase(VOX_APP_SHELL_SERVED, process.env.BROWSER_APP_SHELL_BASE_URL, process.env.BROWSER_BASE_URL);
  if (!base) {
    ok("app shell: not run (the switch is off in this tree and no --app-shell-base-url)");
    return;
  }
  const vox = new URL(base);
  vox.hostname = "vox.localhost";
  const VOX = vox.origin;
  const [owner, empty] = ACCOUNTS["app-shell"];
  const email = accountEmail(owner);
  const C = copy("fr");
  const url = (l: Locale, p: string) => `${VOX}/${l}${p}`;
  const agentId = psql("select c.id from connectors c join users u on u.id = c.user_id where u.email = :'email' and c.deleted_at is null order by c.created_at limit 1;", { email }).trim();
  assert.ok(agentId, `${email} has its seeded mock agent (fixtures/seed.sql)`);
  const agentPath = `${VOX_PATHS.agents}/${encodeURIComponent(agentId)}`;

  let t = Date.now();
  const { context, page } = await voxSession("fr", 1280, owner, VOX);
  await until("the vox « Mes agents » page", page.goto(url("fr", VOX_PATHS.agents), { waitUntil: "load" }));
  await until("the page's <main>", page.locator("main#vx-main").waitFor());

  // The app was started for this suite: the shell MUST be there (else its env is wrong: a red, said).
  const shellCount = await page.locator("[data-app-shell]").count();
  assert.equal(shellCount, 1, `the app at ${base} does not render the vox app shell on /fr/compte/agents: build it from a copy with the shell constant flipped on (run-browser-suites.mjs --app-shell; README, suite 95)`);
  timing("sign-in + first load", t);

  // ── (a) 1280: landmarks, skip link, current, Documentation, account block ─
  t = Date.now();
  await networkQuiet(page, "« Mes agents » 1280", 300, 20_000);
  {
    const nav = await page.evaluate(() => {
      const navs = [...document.querySelectorAll('nav, [role="navigation"]')];
      return { count: navs.length, label: navs[0]?.getAttribute("aria-label") ?? null, inRail: !!navs[0]?.closest(".vx-app__rail") };
    });
    assert.equal(nav.count, 1, `1280: ONE navigation landmark on the page (got ${nav.count})`);
    assert.equal(nav.label, C.nav.label, "1280: the nav is named");
    assert.ok(nav.inRail, "1280: the nav is the rail's");
    ok(`1280: one <nav> landmark, named « ${nav.label} », in the rail`);

    // The skip link: the first Tab stop, it lands in the shell's <main>, the next Tab is inside it.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press(TAB_KEY);
    const first = await page.evaluate(() => ({ href: document.activeElement?.getAttribute("href") ?? null, text: (document.activeElement?.textContent ?? "").trim() }));
    assert.deepEqual(first, { href: "#vx-main", text: C.skip }, `1280: the first Tab stop (${TAB_KEY}) is the skip link`);
    await page.keyboard.press("Enter");
    await waitUntil("the skip link to move to #vx-main", () => page.evaluate(() => location.hash === "#vx-main"));
    const target = await page.evaluate(() => ({ ids: document.querySelectorAll("#vx-main").length, tag: document.getElementById("vx-main")?.tagName, inShell: !!document.getElementById("vx-main")?.closest("[data-app-shell]"), h1: !!document.querySelector("#vx-main h1") }));
    assert.deepEqual(target, { ids: 1, tag: "MAIN", inShell: true, h1: true }, "1280: the skip target is the shell's ONE <main>, holding the page's h1");
    await page.keyboard.press(TAB_KEY);
    const next = await page.evaluate(() => ({ inMain: !!document.activeElement?.closest("#vx-main"), inRail: !!document.activeElement?.closest(".vx-app__rail"), what: document.activeElement?.tagName }));
    assert.ok(next.inMain && !next.inRail, `1280: after the skip link, the next Tab is inside <main> (got ${next.what}, rail ${next.inRail})`);
    ok(`1280: the skip link « ${C.skip} » is the first Tab stop; Enter → #vx-main (the shell's one <main>, with the h1); the next Tab lands inside it (${next.what})`);

    await proveCurrent(page, "1280 « Mes agents »", C.nav.agents);
    await plantRule(page, "planted-no-bar", '.vx-app__rail [aria-current="page"]::before{content:none !important}');
    const noBar = await currentBar(page);
    await unplant(page, "planted-no-bar");
    assert.equal(noBar.bar, null, "presence: the bar planted away must read as no bar");
    ok("presence: the current bar planted away (content:none) → no bar → RED");

    const docs = await page.evaluate(() => {
      const rail = document.querySelector(".vx-app__rail")!;
      const d = rail.querySelector<HTMLElement>("li[data-docs] > a")!;
      const dests = [...rail.querySelectorAll<HTMLElement>("li[data-section]")];
      const acc = rail.querySelector<HTMLElement>(".vx-app__account")!;
      return {
        text: (d.textContent ?? "").trim(),
        current: d.getAttribute("aria-current"),
        ownList: d.closest("ul") !== dests[0]?.closest("ul"),
        gap: d.getBoundingClientRect().top - Math.max(...dests.map((x) => x.getBoundingClientRect().bottom)),
        aboveAccount: d.getBoundingClientRect().bottom <= acc.getBoundingClientRect().top,
      };
    });
    assert.equal(docs.text, C.nav.docs, "1280: « Documentation » in the rail");
    assert.ok(docs.ownList, "1280: « Documentation » is in its own list, apart from the destinations");
    assert.ok(docs.gap >= DOCS_GAP_MIN, `1280: « Documentation » sits apart: ${docs.gap.toFixed(1)} px below the last destination (>= ${DOCS_GAP_MIN})`);
    assert.ok(docs.aboveAccount, "1280: « Documentation » is above the account block");
    assert.equal(docs.current, null, "1280: « Documentation » is never current");
    ok(`1280: « Documentation » apart at the bottom: its own list, ${docs.gap.toFixed(0)} px below the destinations, above the account block, never current`);

    const plan = await planBox(page);
    assert.ok(plan && plan.text, "1280: the account block shows the trial line (the seed: trialing, 10 days)");
    assert.ok(plan.sw <= plan.cw && plan.sh <= plan.ch, `1280: the trial line « ${plan.text} » is clipped (scroll ${plan.sw}×${plan.sh} in ${plan.cw}×${plan.ch})`);
    await plantRule(page, "planted-plan-cut", ".vx-app__rail [data-account-plan]{white-space:nowrap !important;overflow:hidden !important;max-width:40px !important}");
    const cut = await planBox(page);
    await unplant(page, "planted-plan-cut");
    assert.ok(cut && cut.sw > cut.cw, "presence: a planted 40 px nowrap trial line must read as clipped");
    ok(`1280: the trial line « ${plan.text} » is not clipped (${plan.sw} ≤ ${plan.cw} px, ${plan.sh} ≤ ${plan.ch} px); presence: planted 40 px nowrap → ${cut.sw} > ${cut.cw} → RED`);

    const mail = await page.evaluate(() => {
      const e = document.querySelector<HTMLElement>(".vx-app__rail [data-account-email]");
      return e ? { title: e.getAttribute("title"), text: (e.textContent ?? "").trim() } : null;
    });
    assert.deepEqual(mail, { title: email, text: email }, "1280: the e-mail line's title is the full address (and so is its text)");
    ok(`1280: the e-mail line's title = its text = the full address (${email})`);

    // (d) on the account's one agent (the default run).
    const marks = await proveMarks(page, C, ".vx-app__rail", "(d) 1280", 1);
    await plantRule(page, "planted-no-state", ".vx-app__agent .vx-sr{display:none !important}");
    const mute = await agentMarks(page, ".vx-app__rail");
    await unplant(page, "planted-no-state");
    assert.ok(mute.every((m) => !m.name.includes(C.shell.statePrefix)), "presence: the state word planted display:none must leave the name without it");
    ok(`(d) 1280: each agent mark exposes its state to assistive tech (${marks}); presence: the word planted display:none → missing → RED`);

    // The agent page: the open agent's row is THE current item.
    await loadShellPage(page, url("fr", agentPath), "the agent page 1280");
    const agentName = (await page.locator(`.vx-app__rail li[data-agent="${agentId}"] .vx-app__name`).textContent())?.trim() ?? "";
    await proveCurrent(page, "1280 the agent page", agentName);
    await proveInfoTipPlace(page, "1280 the agent page");

    // The wizard, expanded rail: « Nouvel agent » is THE current item; « Mes agents » neither current nor marked.
    await loadShellPage(page, url("fr", VOX_PATHS.newAgent), "the new-agent page 1280");
    await proveCurrent(page, "1280 the new-agent page", C.shell.newAgent);
    const wiz = await page.evaluate(() => {
      const n = document.querySelector(".vx-app__rail a[data-new-agent]");
      const agents = document.querySelector('.vx-app__rail li[data-section="agents"] > a');
      return { newCurrent: n?.getAttribute("aria-current") ?? null, agentsCurrent: agents?.getAttribute("aria-current") ?? null, agentsMarked: agents?.hasAttribute("data-ancestor") ?? null };
    });
    assert.deepEqual(wiz, { newCurrent: "page", agentsCurrent: null, agentsMarked: false }, "1280 the new-agent page: aria-current on « Nouvel agent » only, « Mes agents » unmarked (expanded rail)");
    ok(`1280 the new-agent page (expanded): aria-current on « ${C.shell.newAgent} », « ${C.nav.agents} » neither current nor marked`);
  }
  timing("(a) 1280 structure + (d)", t);

  // ── (b) the collapsed rail: names, and the state survives a reload ─────
  t = Date.now();
  {
    await loadShellPage(page, url("fr", VOX_PATHS.agents), "« Mes agents » 1280 (b)");
    assert.equal(await page.locator("[data-app-shell]").getAttribute("data-rail"), "full", "(b) the rail starts expanded (a fresh context)");
    await page.getByRole("button", { name: C.shell.collapse, exact: true }).click();
    await until("(b) the rail to collapse", page.locator('[data-app-shell][data-rail="icons"]').waitFor());
    const sel = ".vx-app__rail a, .vx-app__rail button";
    const names = await contentNames(page, sel);
    const nameless = names.filter((n) => !n.name);
    assert.ok(names.length >= 7, `(b) the collapsed rail's controls (${names.length})`);
    assert.deepEqual(nameless, [], `(b) collapsed: every icon keeps a name in the accessibility tree (title excluded): ${JSON.stringify(nameless)}`);
    ok(`(b) collapsed: ${names.length} rail controls, each named from its own content / aria-label (${names.map((n) => `« ${n.name} »`).join(" ")})`);

    // The tooltip = the control's OWN label, shown beside it on KEYBOARD FOCUS (a real Tab walk
    // through the rail) and on HOVER: a box wider than 1 px, unclipped, with the same text.
    const tipOf = () =>
      page.evaluate(() => {
        const a = document.activeElement as HTMLElement | null;
        const lab = a?.closest(".vx-app__rail") ? a.querySelector<HTMLElement>(".vx-app__label") : null;
        if (!a || !lab) return null;
        const r = lab.getBoundingClientRect();
        return { control: (lab.textContent ?? "").trim(), shown: r.width > 1 && r.height > 1 && getComputedStyle(lab).clipPath === "none" };
      });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const tips: { control: string; shown: boolean }[] = [];
    for (let n = 0; n < 20; n++) {
      await page.keyboard.press(TAB_KEY);
      const inRail = await page.evaluate(() => !!document.activeElement?.closest(".vx-app__rail"));
      if (!inRail && tips.length > 0) break;
      const tip = await tipOf();
      if (tip) tips.push(tip);
    }
    const unshown = tips.filter((x) => !x.shown);
    assert.ok(tips.length >= 6, `(b) the Tab walk met ${tips.length} labelled rail controls, expected >= 6`);
    assert.deepEqual(unshown, [], `(b) collapsed: a control's tooltip (its label) not shown on keyboard focus: ${JSON.stringify(unshown)}`);
    const docsItem = page.locator(".vx-app__rail li[data-docs] > a");
    await docsItem.hover();
    const hoverTip = await docsItem.evaluate((a) => {
      const lab = a.querySelector<HTMLElement>(".vx-app__label")!;
      const r = lab.getBoundingClientRect();
      return r.width > 1 && r.height > 1 && getComputedStyle(lab).clipPath === "none";
    });
    await page.mouse.move(640, 400);
    assert.ok(hoverTip, `(b) collapsed: « ${C.nav.docs} »'s tooltip shown on hover`);
    ok(`(b) collapsed: each control's label is its tooltip on keyboard focus (${tips.length}: ${tips.map((x) => `« ${x.control} »`).join(" ")}) and on hover (« ${C.nav.docs} »)`);
    await plantRule(page, "planted-no-label", '.vx-app[data-rail="icons"] .vx-app__label, .vx-app[data-rail="icons"] .vx-sr{display:none !important}');
    const lost = (await contentNames(page, sel)).filter((n) => !n.name);
    await unplant(page, "planted-no-label");
    assert.ok(lost.length > 0, "presence: the labels planted display:none must leave icons nameless");
    ok(`presence: the collapsed labels planted display:none → ${lost.length} nameless icon(s) → RED`);

    await page.reload({ waitUntil: "load" });
    await waitUntil("(b) the collapsed state back after a reload", async () => (await page.locator("[data-app-shell]").getAttribute("data-rail")) === "icons");
    ok("(b) the collapsed state survives a reload (data-rail=icons after it)");
    if (CAPTURES) await captureForReview(page, "vp1280-fr-shell-rail-collapsed");
    await page.getByRole("button", { name: C.shell.expand, exact: true }).click();
    await until("(b) the rail expanded again", page.locator('[data-app-shell][data-rail="full"]').waitFor());
  }
  timing("(b) collapsed rail", t);

  // ── 932 × 430 (a landscape phone, the wide rail on a short screen): « Se déconnecter » reachable ──
  t = Date.now();
  {
    await page.setViewportSize({ width: 932, height: 430 });
    const signOut = page.locator(".vx-app__rail .vx-app__out");
    /** A wheel over the rail's lower part, then: is « Se déconnecter » inside the viewport and on top at its centre? */
    const reach = async () => {
      const rail = (await page.locator(".vx-app__rail").boundingBox())!;
      await page.mouse.move(rail.x + rail.width / 2, rail.y + rail.height - 20);
      await page.mouse.wheel(0, 2000);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      return signOut.evaluate((b) => {
        const r = b.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { top: r.top, bottom: r.bottom, vh: innerHeight, onTop: !!hit && (hit === b || b.contains(hit)), railTop: document.querySelector(".vx-app__rail")!.scrollTop };
      });
    };
    const reachable = (x: { top: number; bottom: number; vh: number; onTop: boolean }) => x.top >= 0 && x.bottom <= x.vh && x.onTop;
    for (const mode of ["full", "icons"] as const) {
      await loadShellPage(page, url("fr", VOX_PATHS.agents), `932 × 430 ${mode}`);
      if (mode === "icons") {
        await page.locator(".vx-app__rail .vx-app__collapse").click();
        await until("932 × 430: the rail collapsed", page.locator('[data-app-shell][data-rail="icons"]').waitFor());
      }
      const before = await signOut.evaluate((b) => b.getBoundingClientRect().bottom);
      if (mode === "full") {
        // Presence: with the rail's scroll planted away, the same wheel leaves it out of reach.
        assert.ok(before > 430, `932 × 430 ${mode}: « Se déconnecter » starts below the fold (${before} px), so the check measures a scroll`);
        await plantRule(page, "planted-rail-noscroll", ".vx-app[data-rail] .vx-app__rail{overflow:hidden !important}");
        const stuck = await reach();
        await unplant(page, "planted-rail-noscroll");
        assert.equal(reachable(stuck), false, `presence: a rail planted overflow:hidden must leave « Se déconnecter » out of reach (${JSON.stringify(stuck)})`);
        ok(`presence: 932 × 430, the rail planted overflow:hidden → « Se déconnecter » at ${stuck.top.toFixed(0)} px, out of reach → RED`);
        await loadShellPage(page, url("fr", VOX_PATHS.agents), `932 × 430 ${mode} (again)`);
      }
      const got = await reach();
      assert.ok(reachable(got), `932 × 430 ${mode}: « Se déconnecter » must be reachable by scrolling the rail (${JSON.stringify(got)})`);
      ok(`932 × 430 ${mode === "full" ? "expanded" : "collapsed"}: « Se déconnecter » reachable (starts at ${before.toFixed(0)} px; after a wheel over the rail ${got.top.toFixed(0)}–${got.bottom.toFixed(0)} px, on top; rail scrollTop ${got.railTop})`);
      if (CAPTURES) await captureForReview(page, `vp932x430-fr-shell-${mode}-signout`);
      if (mode === "icons") {
        await page.locator(".vx-app__rail .vx-app__collapse").click();
        await until("932 × 430: the rail expanded again", page.locator('[data-app-shell][data-rail="full"]').waitFor());
      }
    }
  }
  timing("932 × 430 sign-out reach", t);

  // ── 390: the drawer, no horizontal scroll, the Linux-font width check ──
  t = Date.now();
  await page.setViewportSize({ width: 390, height: 844 });
  {
    await loadShellPage(page, url("fr", VOX_PATHS.agents), "« Mes agents » 390");
    const menu = page.locator(".vx-app__bar").getByRole("button", { name: C.nav.menu, exact: true });
    const dialog = page.locator("dialog.vx-app__drawer");
    const inDrawer = () => page.evaluate(() => ({ inside: !!document.activeElement?.closest("dialog[open]"), what: `${document.activeElement?.tagName.toLowerCase()}.${String(document.activeElement?.getAttribute("class") ?? "").split(" ")[0]}` }));
    await menu.focus();
    assert.equal((await inDrawer()).inside, false, "presence: focus reads outside the drawer before it opens");
    ok("presence: before « Menu », focus reads outside the drawer");
    await menu.click();
    await waitUntil("the drawer to open", () => dialog.evaluate((d) => (d as HTMLDialogElement).open));
    const title = await dialog.evaluate((d) => document.getElementById(d.getAttribute("aria-labelledby") ?? "")?.textContent?.trim() ?? null);
    assert.equal(title, C.shell.menuTitle, "390: the drawer is named by its title");
    await waitUntil("390: focus inside the drawer on open", async () => (await inDrawer()).inside);
    ok(`390: « ${C.nav.menu} » opens the drawer, named « ${title} », focus inside on open (${(await inDrawer()).what})`);
    if (CAPTURES) await captureForReview(page, "vp390-fr-shell-drawer-open");
    const rounds: [string, string][] = [["Tab", "Shift+Tab"]];
    if (ENGINE === "webkit") rounds.push([TAB_KEY, SHIFT_TAB_KEY]);
    for (const [fwd, back] of rounds)
      for (const key of [fwd, back]) {
        const seen = new Set<string>();
        for (let n = 1; n <= 10; n++) {
          await page.keyboard.press(key);
          const s = await inDrawer();
          assert.ok(s.inside, `390: ${key} #${n} took focus out of the drawer (to ${s.what})`);
          seen.add(s.what);
        }
        assert.ok(seen.size >= 3, `390: ${key} reached ${seen.size} controls in the drawer, expected >= 3`);
        ok(`390: 10 × ${key} stay inside the drawer (${seen.size} distinct controls)`);
      }
    await page.keyboard.press("Escape");
    await waitUntil("390: Escape to close the drawer", () => dialog.evaluate((d) => !(d as HTMLDialogElement).open));
    await waitUntil("390: focus back on « Menu »", () => menu.evaluate((b) => b === document.activeElement));
    ok(`390: Escape closes the drawer and focus is back on « ${C.nav.menu} »`);

    // Presence of the width sensor, on « Menu »: a box 10 px wider than its content is RED, HEADROOM + 6 is GREEN.
    const need = await menu.evaluate((b) => {
      const el = b as HTMLElement;
      const keep = el.style.cssText;
      el.style.cssText += ";width:max-content !important;white-space:nowrap !important";
      const w = el.getBoundingClientRect().width;
      el.style.cssText = keep;
      return Math.ceil(w);
    });
    const plantBox = (w: number) => `.vx-app__bar .vx-app__menu{box-sizing:border-box !important;width:${w}px !important;white-space:nowrap !important;overflow:hidden !important;flex:none !important}`;
    await plantRule(page, "planted-tight-menu", plantBox(need + 10));
    const tight = (await fitCheck(page, ".vx-app__bar", SHELL_FIT_HEADROOM)).rows.find((r) => r.what.includes("vx-app__menu"));
    await unplant(page, "planted-tight-menu");
    await plantRule(page, "planted-roomy-menu", plantBox(need + SHELL_FIT_HEADROOM + 6));
    const roomy = (await fitCheck(page, ".vx-app__bar", SHELL_FIT_HEADROOM)).rows.find((r) => r.what.includes("vx-app__menu"));
    await unplant(page, "planted-roomy-menu");
    assert.ok(tight && !tight.ok, `presence: « Menu » planted ${need + 10} px wide (10 px over its content) must be RED: ${JSON.stringify(tight)}`);
    assert.ok(roomy && roomy.ok, `presence: « Menu » planted ${need + SHELL_FIT_HEADROOM + 6} px wide must be GREEN: ${JSON.stringify(roomy)}`);
    ok(`presence: width sensor on « Menu » (content ${need} px): a box 10 px wider → RED (${tight.why}); ${SHELL_FIT_HEADROOM + 6} px wider → GREEN`);

    const pages: [string, string][] = [
      ["Mes agents", VOX_PATHS.agents],
      ["the agent page", agentPath],
      ["the new-agent page", VOX_PATHS.newAgent],
      ["Appels", VOX_PATHS.calls],
      ["Facturation", VOX_PATHS.billing],
      ["Paramètres", VOX_PATHS.settings],
    ];
    // Every page's offenders are collected, then reported together (one run lists them all).
    const tightLabels: string[] = [];
    for (const [what, p] of pages) {
      const tp = Date.now();
      await loadShellPage(page, url("fr", p), `${what} 390`);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(over <= 0, `390 ${what}: the page scrolls horizontally by ${over} px`);
      const fit = await fitCheck(page, "body", SHELL_FIT_HEADROOM);
      const bad = fit.rows.filter((r) => !r.ok);
      for (const r of bad) tightLabels.push(fitLine(`390 ${what}`, r));
      if (p === agentPath) await proveInfoTipPlace(page, "390 the agent page", true);
      ok(`390 ${what}: no horizontal scroll; ${fit.rows.length - bad.length} of ${fit.rows.length} button/select/pill label(s) keep ${SHELL_FIT_HEADROOM} px to spare (${fit.iconOnly} icon-only)`);
      timing(`390 ${what}`, tp);
    }
    assert.deepEqual(tightLabels, [], `labels without ${SHELL_FIT_HEADROOM} px to spare at 390 (Linux fonts render wider):\n${tightLabels.join("\n")}`);
  }
  timing("390 drawer + pages", t);

  // ── The /compte 404 inside the shell (390, then 1280) + unknown /compte paths ──
  t = Date.now();
  {
    const S = statusCopy("fr");
    const agentsHref = `/fr${VOX_PATHS.agents}`;
    for (const w of [390, 1280] as const) {
      await page.setViewportSize({ width: w, height: w === 390 ? 844 : 800 });
      // 390: the top bar's normal height, on « Mes agents » (the 404 must match it).
      let barRef: number | undefined;
      if (w === 390) {
        await loadShellPage(page, url("fr", VOX_PATHS.agents), "« Mes agents » 390 (the bar's height)");
        barRef = await barHeight(page);
      }
      for (const p of [`${VOX_PATHS.agents}/${randomUUID()}`, "/compte/nope"]) {
        const ms = await proveShell404(page, S, url("fr", p), agentsHref, `${w} /fr${p}`, w, barRef);
        if (w === 390 && p === "/compte/nope") {
          // Presence: the rows planted equal (the bug: the bar's row stretched) → the bar outgrows its normal height → RED.
          await plantRule(page, "planted-equal-rows", ".vx-app{grid-template-rows:1fr 1fr !important}");
          const planted = await barHeight(page);
          await unplant(page, "planted-equal-rows");
          assert.ok(planted > barRef! + BAR_SLACK_PX, `presence: with equal rows planted the 404's bar must read as stretched (${planted.toFixed(1)} vs ${barRef!.toFixed(1)} px)`);
          ok(`390: the 404's top bar keeps « Mes agents »' height (${barRef!.toFixed(1)} px ± ${BAR_SLACK_PX}); presence: equal rows planted → ${planted.toFixed(1)} px → RED`);
        }
        ok(`${w} /fr${p}: 404, in the shell (${w === 1280 ? "the rail" : "« Menu » + the drawer"}), one h1 « ${S.notFoundH1} », zero aria-current, the link « ${S.back} » (${ms} ms)`);
        if (CAPTURES) await captureForReview(page, `vp${w}-fr-shell-404${p === "/compte/nope" ? "-unknown-path" : ""}`, { fullPage: w === 390 });
      }
      // The link back, and the presence of the current sensor: on « Mes agents » (a client navigation
      // from the 404: the status clears on unmount), exactly one aria-current, on « Mes agents ».
      await page.locator(`main#vx-main a[href="${agentsHref}"]`).click();
      await until(`${w}: « Mes agents » after the link`, page.waitForURL((u) => u.pathname === agentsHref));
      await waitUntil(`${w}: « Mes agents »' h1`, async () => (await page.locator("main#vx-main h1").allTextContents()).map((x) => x.trim()).join("|") === S.agentsH1);
      await waitUntil(`${w}: aria-current back on « Mes agents »`, async () => (await page.locator(SHELL_CURRENT).count()) === 1);
      const cur = (await page.locator(SHELL_CURRENT).first().innerText()).trim();
      assert.equal(cur, C.nav.agents, `${w}: presence: the current item is « Mes agents »`);
      ok(`${w}: « ${S.back} » → ${agentsHref} (h1 « ${S.agentsH1} »); presence: aria-current on « ${cur} » there (the zero-count sensor is live)`);
    }
    // Signed out: an unknown /compte path gets the pages' sign-in gate, never a 404.
    const out = await newSession("fr", 1280);
    try {
      for (const p of ["/compte/nope", VOX_PATHS.agents]) {
        const res = await until(`signed out /fr${p}`, out.page.goto(url("fr", p), { waitUntil: "load" }));
        const final = new URL(out.page.url()).pathname;
        assert.equal(final, `/fr${VOX_PATHS.login}`, `signed out /fr${p}: the sign-in page (got ${final}, status ${res?.status()})`);
        assert.ok(res?.request().redirectedFrom(), `signed out /fr${p}: reached by a redirect`);
        assert.notEqual(res?.status(), 404, `signed out /fr${p}: never a 404`);
      }
      ok(`signed out: /fr/compte/nope → /fr${VOX_PATHS.login} (a redirect, as /fr/compte/agents), never a 404`);
    } finally {
      await out.context.close();
    }

    // --captures: the error pages no route reaches without a test hook in product code (no route
    // throws under the mock data; the /compte layout's reads are fail-open). Their server render
    // (status-page-html.ts) swapped into a LIVE page's <main>: the shell draws the /compte error,
    // the public header + footer draw the root error (= a failing /compte layout, VoxStatusFrame).
    if (CAPTURES) {
      for (const w of [390, 1280] as const) {
        await page.setViewportSize({ width: w, height: w === 390 ? 844 : 800 });
        await loadShellPage(page, url("fr", VOX_PATHS.calls), `capture shell error ${w}`);
        await page.evaluate((html) => (document.querySelector("main#vx-main")!.innerHTML = html), statusPageHtml("fr", "account-error"));
        await captureForReview(page, `vp${w}-fr-shell-error-static-render`, { fullPage: w === 390 });
        await until(`capture layout-throws ${w}`, page.goto(url("fr", VOX_PATHS.pricing), { waitUntil: "load" }));
        await until(`capture layout-throws ${w}: the public main`, page.locator("header.vx-top ~ main#vx-main").waitFor());
        await page.evaluate((html) => (document.querySelector("main#vx-main")!.innerHTML = html), statusPageHtml("fr", "root-error"));
        await captureForReview(page, `vp${w}-fr-compte-layout-error-static-render`, { fullPage: w === 390 });
      }
      ok("captures: the shell 404 (real route) fr × 390 + 1280; the shell error and the layout-throws error from their server render in a live page (no route reaches them without a hook)");
    }
  }
  timing("/compte 404 in the shell + unknown paths", t);
  await context.close();

  // ── The rail re-reads after agent writes + the fr / en switch (1280, browser-35) ──
  t = Date.now();
  await railFollowsWrites(VOX, empty);
  timing("rail re-reads + fr / en switch", t);

  if (!CAPTURES) {
    console.log("app shell: (c) 1280 × 720 five long agents + the review captures run with --captures only");
    return;
  }

  // ── (c) 1280 × 720, five agents with long names (--captures) ───────────
  t = Date.now();
  {
    psql(
      `insert into connectors (user_id, name, url, mode)
       select u.id, n.name, :'url', 'voice' from users u cross join unnest(array[:'n1', :'n2', :'n3', :'n4']) as n(name) where u.email = :'email';`,
      { email, url: LONG_AGENT_URL, n1: LONG_AGENT_NAMES[0], n2: LONG_AGENT_NAMES[1], n3: LONG_AGENT_NAMES[2], n4: LONG_AGENT_NAMES[3] },
    );
    const s = await voxSession("fr", 1280, owner, VOX);
    try {
      await s.page.setViewportSize({ width: 1280, height: 720 });
      for (const l of ["fr", "en"] as Locale[]) {
        await s.page.setViewportSize({ width: 1280, height: 720 });
        await loadShellPage(s.page, url(l, VOX_PATHS.agents), `(c) ${l} 1280 × 720`);
        const r = await railRoom(s.page);
        assert.equal(r.railScrollTop, 0, `(c) ${l}: the rail starts unscrolled`);
        assert.ok(r.callsTop >= 0 && r.callsBottom <= r.vh && r.callsOnTop, `(c) ${l}: « Appels » inside the 720 px viewport, unscrolled and on top (${r.callsTop.toFixed(0)}–${r.callsBottom.toFixed(0)} px)`);
        assert.ok(r.subBottom <= r.callsTop + 0.5, `(c) ${l}: the agents sub-list ends above « Appels » (${r.subBottom.toFixed(0)} vs ${r.callsTop.toFixed(0)})`);
        assert.equal(r.rows, 5, `(c) ${l}: the sub-list holds ALL 5 agents`);
        assert.equal(subScrolls(r), false, `(c) ${l}: five agents show whole at 720 px, none is cut (${r.subScrollH} in ${r.subClientH} px)`);
        // A screen too short for five rows and « Appels »: the list scrolls inside itself, the rail does not move.
        await s.page.setViewportSize({ width: 1280, height: 520 });
        const low = await railRoom(s.page);
        assert.ok(subScrolls(low), `(c) ${l} 520 px: the sub-list must overflow its cap and scroll (scrollHeight ${low.subScrollH} vs clientHeight ${low.subClientH}, overflow-y ${low.subOverflowY})`);
        assert.ok(low.callsBottom <= low.vh, `(c) ${l} 520 px: « Appels » in sight (${low.callsBottom} px)`);
        const box = await s.page.locator(".vx-app__rail .vx-app__sub").boundingBox();
        await s.page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
        await s.page.mouse.wheel(0, 60);
        await waitUntil(`(c) ${l}: the sub-list to scroll under the wheel`, () => s.page.evaluate(() => document.querySelector(".vx-app__rail .vx-app__sub")!.scrollTop > 0), 3_000);
        const after = await railRoom(s.page);
        assert.equal(after.railScrollTop, 0, `(c) ${l}: the wheel over the sub-list scrolled the rail (${after.railScrollTop})`);
        assert.equal(after.callsTop, low.callsTop, `(c) ${l}: the rail's main list moved under the wheel (« Appels » ${low.callsTop} → ${after.callsTop})`);
        await s.page.setViewportSize({ width: 1280, height: 720 });
        ok(`(c) ${l} 1280 × 720, 5 long agents: « Appels » at ${r.callsTop.toFixed(0)}–${r.callsBottom.toFixed(0)} px, rail unscrolled; the sub-list shows all 5 whole; at 520 px it scrolls inside itself (${low.subScrollH} in ${low.subClientH} px), « Appels » unmoved`);
        console.log(`(d) ${l} 1280 × 720: ${await proveMarks(s.page, copy(l), ".vx-app__rail", `(d) ${l} 720`, 5)}`);
        ok(`(d) ${l} 1280 × 720: every agent row exposes its state`);
        await s.page.evaluate(() => {
          document.querySelector(".vx-app__rail .vx-app__sub")?.scrollTo(0, 0);
          document.querySelector(".vx-app__rail")?.scrollTo(0, 0);
        });
        await s.page.mouse.move(0, 0);
        // A long name ends in « … » INSIDE the sub-list: no agent link reaches past the list's box (15/12: an implicit
        // grid track sized to the longest name cut the names at the rail's edge with no ellipsis).
        const linksPast = () => s.page.evaluate(() => {
          const list = document.querySelector<HTMLElement>("[data-agents-scroll]")!.getBoundingClientRect();
          return [...document.querySelectorAll<HTMLElement>("[data-agents-scroll] .vx-app__agent")]
            .filter((a) => a.getBoundingClientRect().right > list.right + 0.5)
            .map((a) => a.title || a.textContent || "?");
        });
        const past = await linksPast();
        assert.deepEqual(past, [], `1280 × 720 ${l}: agent links wider than the sub-list (their names are cut, not ellipsized)`);
        await plantRule(s.page, "planted-sub-auto", ".vx-app .vx-app__sub{grid-template-columns:auto !important}");
        const pastPlanted = await linksPast();
        await unplant(s.page, "planted-sub-auto");
        assert.ok(pastPlanted.length > 0, `presence (${l}): an implicit auto track must push a long name past the sub-list (the sensor saw none)`);
        ok(`1280 × 720 ${l}: every agent name stays inside the sub-list (ellipsized); presence: an auto track → ${pastPlanted.length} link(s) past it → RED`);
        await captureForReview(s.page, `vp1280x720-${l}-shell-five-long-agents`);
        if (l === "fr") {
          // Presence (520 px): the sub-list's cap planted away → it no longer scrolls → RED on the same sensor.
          await s.page.setViewportSize({ width: 1280, height: 520 });
          await plantRule(s.page, "planted-uncapped-sub", ".vx-app .vx-app__sub{max-block-size:none !important;max-height:none !important;overflow:visible !important}");
          const u = await railRoom(s.page);
          await unplant(s.page, "planted-uncapped-sub");
          assert.equal(subScrolls(u), false, `presence: an uncapped sub-list must read as not scrolling (${JSON.stringify(u)})`);
          ok(`presence: the sub-list's cap planted away → ${u.subScrollH} in ${u.subClientH} px, no inner scroll → RED`);
          // The open agent's row (the rail's LAST one, below the cap) is scrolled into view inside the list.
          const lastId = await s.page.evaluate(() => [...document.querySelectorAll(".vx-app__rail .vx-app__sub li[data-agent]")].at(-1)?.getAttribute("data-agent") ?? "");
          assert.ok(lastId, "(c) the rail's last agent row");
          await loadShellPage(s.page, url(l, `${VOX_PATHS.agents}/${encodeURIComponent(lastId)}`), "(c) the last long agent's page 1280 × 720");
          const seen = await s.page.evaluate((id) => {
            const sub = document.querySelector<HTMLElement>(".vx-app__rail .vx-app__sub")!;
            const row = sub.querySelector<HTMLElement>(`li[data-agent="${id}"]`)!;
            const a = sub.getBoundingClientRect();
            const b = row.getBoundingClientRect();
            return { inside: b.top >= a.top - 0.5 && b.bottom <= a.bottom + 0.5, current: row.querySelector('[aria-current="page"]') !== null, subTop: sub.scrollTop };
          }, lastId);
          assert.ok(seen.current && seen.inside, `(c) the open agent's row is current and inside the list's visible box (${JSON.stringify(seen)})`);
          ok(`(c) the open (last) agent's row is current and scrolled into view inside the list (list scrollTop ${seen.subTop})`);
        }
      }
    } finally {
      await s.context.close();
      psql("delete from connectors where url = :'url' and user_id = (select id from users where email = :'email');", { email, url: LONG_AGENT_URL });
    }
    const left = psql("select count(*) from connectors where url = :'url';", { url: LONG_AGENT_URL }).trim();
    assert.equal(left, "0", "(c) the four seeded long agents are removed");
    ok("(c) the four seeded long agents are removed (0 rows left)");
  }
  timing("(c) 1280 × 720 five long agents (--captures)", t);

  // ── Captures: fr + en × 390 + 1280 (--captures) ───────────────────────
  t = Date.now();
  {
    const shots: [string, string][] = [
      ["agents", VOX_PATHS.agents],
      ["agent", agentPath],
      ["calls", VOX_PATHS.calls],
      ["billing", VOX_PATHS.billing],
      ["settings", VOX_PATHS.settings],
    ];
    const s = await voxSession("fr", 1280, owner, VOX);
    const w2 = await voxSession("fr", 1280, empty, VOX);
    try {
      for (const l of ["fr", "en"] as Locale[])
        for (const w of [390, 1280] as const) {
          for (const sp of [s.page, w2.page]) await sp.setViewportSize({ width: w, height: w === 390 ? 844 : 800 });
          for (const [name, p] of shots) {
            await loadShellPage(s.page, url(l, p), `capture ${name} ${l} ${w}`);
            await s.page.mouse.move(0, 0);
            await captureForReview(s.page, `vp${w}-${l}-shell-${name}`, { fullPage: w === 390 });
          }
          await loadShellPage(w2.page, url(l, VOX_PATHS.newAgent), `capture wizard ${l} ${w}`);
          await captureForReview(w2.page, `vp${w}-${l}-shell-wizard`, { fullPage: w === 390 });
          if (w === 390) {
            await loadShellPage(s.page, url(l, VOX_PATHS.agents), `capture drawer ${l}`);
            await s.page.locator(".vx-app__bar .vx-app__menu").click();
            await waitUntil(`capture drawer ${l}: open`, () => s.page.locator("dialog.vx-app__drawer").evaluate((d) => (d as HTMLDialogElement).open));
            await captureForReview(s.page, `vp390-${l}-shell-drawer-open`);
            await s.page.keyboard.press("Escape");
          } else {
            await loadShellPage(s.page, url(l, VOX_PATHS.agents), `capture collapsed ${l}`);
            await s.page.locator(".vx-app__rail .vx-app__collapse").click();
            await until(`capture collapsed ${l}`, s.page.locator('[data-app-shell][data-rail="icons"]').waitFor());
            await captureForReview(s.page, `vp1280-${l}-shell-rail-collapsed`);
            await s.page.locator(".vx-app__rail .vx-app__collapse").click();
            await until(`capture expanded ${l}`, s.page.locator('[data-app-shell][data-rail="full"]').waitFor());
          }
        }
      ok("captures: fr + en × 390 + 1280 of the shell pages, the wizard, the drawer (390) and the collapsed rail (1280)");
    } finally {
      await s.context.close();
      await w2.context.close();
    }
  }
  timing("captures (--captures)", t);
});
