// Which part of the configuration screen each menu page shows (pure,
// unit-tested). The SAME ConfigForm renders on every page, with the same
// bricks, deep links (?tile=) and admin mode (asUserId); a section only picks
// its tiles and whether the home overview (number, stats) and the live test show.
//
//   reception: the home overview + the live test, no tile (the number and
//              the notifications serve every product: they are on Mon agent);
//   agent:     "Mon agent", the shared bricks (voice, persona, what the agent
//              knows, what it can do, channels, notifications) + the
//              admin-only prompt tile + the live test;
//   sales:     the campaigns tile (today's locked state, i.e. the upsell).
// "Votre agent" has no section any more (F2): "Ask your agent" is its own
// brick there (components/bricks/client-agent/ClientAgentBrick.tsx).
// No section (undefined) = every tile and the overview, as before the menu.

import { TILE_ROW_SIZE } from "./tile-size";

export type ConfigSection = "reception" | "agent" | "sales";

export const SECTION_TILES: Readonly<Record<ConfigSection, readonly string[]>> = {
  reception: [],
  agent: ["voice", "persona", "business", "tools", "channels", "notifs", "prompt"],
  sales: ["campaigns"],
};

/** Whether a tile shows in a section (no section = every tile). */
export function tileInSection(id: string, section: ConfigSection | undefined): boolean {
  return section === undefined || SECTION_TILES[section].includes(id);
}

/** The home overview (hero: number, stats) shows on reception only. */
export function sectionShowsHero(section: ConfigSection | undefined): boolean {
  return section === undefined || section === "reception";
}

/**
 * The live test: on reception (today's home) and on "Mon agent", where the
 * voice, persona and knowledge are edited (the voice brick links to it).
 */
export function sectionShowsLiveTest(section: ConfigSection | undefined): boolean {
  return section === undefined || section === "reception" || section === "agent";
}

/**
 * The save dock: only on a page with a tile that saves, i.e. not on a page
 * with no tile (reception) or whose only tile is a locked one (sales).
 */
export function sectionShowsSaveDock(section: ConfigSection | undefined): boolean {
  return section === undefined || SECTION_TILES[section].some((id) => id !== "campaigns");
}

/**
 * The live test sits in a right column beside the tile grid (xl+) only when
 * the page has both; on a page with no tile (reception) it goes full width
 * under the hero, as it does below xl, rather than alone in a right column.
 */
export function sectionLiveTestBesideTiles(section: ConfigSection | undefined): boolean {
  return sectionShowsLiveTest(section) && sectionShowsTiles(section);
}

/**
 * The page's live-test column, given the open tile. The LAYOUT never depends on the tile: `shown` / `beside`
 * are the section's rules, so the page grid (the tiles' width, every panel's heading) is the same with any tile
 * open, from the first frame (suite 91: hiding the column on the voice tile re-flowed the grid, the voice
 * heading landed ~590 px lower at 1280 and every open next to it moved). Only the PANEL inside the column
 * follows the tile: the voice tile mounts the voice module, which owns its own mic test card
 * (components/bricks/voice/ReceptionVoiceModule.tsx), so `panel` is false while it is open (exactly ONE test
 * card on that tile); the column's cell stays (empty) beside the tiles, and below xl the empty column is hidden.
 */
export function liveTestColumn(
  section: ConfigSection | undefined,
  activeTile: string | null,
): { shown: boolean; beside: boolean; panel: boolean; span: boolean } {
  const beside = sectionLiveTestBesideTiles(section);
  const panel = activeTile !== "voice";
  return {
    shown: sectionShowsLiveTest(section),
    beside,
    panel,
    // The open voice panel takes the (then empty) column's room at xl: OPEN_PANEL_SPAN.
    span: beside && !panel,
  };
}

/**
 * The open panel spanning the tile column + the live-test column at xl (VP 16/12: the voice tile's module then
 * has the room to put its own test card BESIDE its panel, by its own container query). The column's track keeps
 * its width (the grid, so every tile and heading, does not move); only the open panel's box grows over the
 * column's empty cell, by the column's width + the grid's gap. These two numbers are the page grid's:
 * `xl:grid-cols-[minmax(0,1fr)_360px] xl:gap-8` (config-form.tsx). margin-inline-end: mirrored in RTL.
 */
export const OPEN_PANEL_SPAN = "xl:-me-[calc(360px+2rem)]";

/** The tile grid (heading, tiles, open panel): not on a page with no tile. */
export function sectionShowsTiles(section: ConfigSection | undefined): boolean {
  return section === undefined || SECTION_TILES[section].length > 0;
}

/** The configuration grid (#370): the default columns per breakpoint. */
export const GRID_DEFAULT = "@container grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-4";
/** "Mon agent" (next to the live test, beside the menu): two tiles per row at every width. */
export const GRID_TWO = "@container grid grid-cols-2 gap-3";
/** #370's row rule for two columns: at least a square, the row stretches to its tallest tile. */
export const TILE_ROW_SIZE_TWO = "min-h-[calc((100cqw_-_0.75rem)/2)]";

export function sectionGridClass(section: ConfigSection | undefined): string {
  return section === "agent" ? GRID_TWO : GRID_DEFAULT;
}

export function sectionTileSize(section: ConfigSection | undefined): string {
  return section === "agent" ? TILE_ROW_SIZE_TWO : TILE_ROW_SIZE;
}

/**
 * The saved tile order after a drag inside one section: the section's tiles
 * take the dragged order, in the slots they occupied in the FULL order; the
 * other sections' tiles keep their place. `full` is the current full order.
 */
export function mergeSectionOrder(full: readonly string[], sectionOrder: readonly string[]): string[] {
  const inSection = new Set(sectionOrder);
  const queue = [...sectionOrder];
  const merged = full.map((id) => (inSection.has(id) ? (queue.shift() as string) : id));
  // Section tiles missing from `full` (never saved) go at the end.
  return [...merged, ...queue];
}
