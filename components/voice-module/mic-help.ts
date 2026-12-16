// Q1 (VP): the « micro bloqué » help NAMES the viewer's browser, detected from navigator.userAgent /
// navigator.userAgentData. Pure: the card hands it the strings it read; scripts/tests/voice-module-mic-help.test.ts
// runs it over sample UA strings. Never « Chrome » to a Safari user: anything not recognised → the NEUTRAL help.

import type { VoiceModuleLocale } from "./types";

export type MicHelpBrowser = "chrome" | "safari" | "firefox" | "edge";
export type MicHelpPlatform = "desktop" | "ios" | "android";
export type MicHelpTarget = { browser: MicHelpBrowser; platform: MicHelpPlatform } | null;

/** The subset of navigator.userAgentData read (Chromium only; Safari / Firefox have none). */
export type UaData = { brands?: readonly { brand: string }[]; mobile?: boolean; platform?: string };

/**
 * The viewer's browser + platform, or null (unknown: Opera, Samsung Internet, a webview, an empty UA…).
 * `touchPoints` (navigator.maxTouchPoints) tells an iPad, whose Safari reports a Mac's UA.
 */
export function detectMicHelpTarget(ua: string, uaData?: UaData | null, touchPoints = 0): MicHelpTarget {
  const s = ua ?? "";
  // Browsers we do NOT name (they would get another browser's steps): neutral.
  if (/\b(OPR|OPiOS|Opera|SamsungBrowser|YaBrowser|Vivaldi|UCBrowser|DuckDuckGo)\b/.test(s)) return null;
  const brands = (uaData?.brands ?? []).map((b) => b.brand);
  if (brands.some((b) => /Opera|Samsung|Yandex|Vivaldi/i.test(b))) return null;

  const ios = /\b(iPhone|iPad|iPod)\b/.test(s) || (/\bMacintosh\b/.test(s) && touchPoints > 1);
  const android = !ios && (/\bAndroid\b/.test(s) || uaData?.platform === "Android");
  const platform: MicHelpPlatform = ios ? "ios" : android ? "android" : "desktop";

  let browser: MicHelpBrowser | null = null;
  if (brands.includes("Microsoft Edge")) browser = "edge";
  else if (brands.includes("Google Chrome")) browser = "chrome";
  else if (/\b(Edg|EdgA|EdgiOS)\//.test(s)) browser = "edge";
  else if (/\b(Firefox|FxiOS)\//.test(s)) browser = "firefox";
  else if (/\bCriOS\//.test(s)) browser = "chrome";
  else if (/\bChrome\//.test(s) && !/\bwv\b/.test(s)) browser = "chrome";
  else if (/\bSafari\//.test(s) && /\bVersion\//.test(s) && !/\b(Chrome|Chromium|Android)\b/.test(s)) browser = "safari";
  if (!browser) return null;
  return { browser, platform };
}

const NAME: Record<MicHelpBrowser, string> = { chrome: "Chrome", safari: "Safari", firefox: "Firefox", edge: "Edge" };

/** The help's templates; {browser} = the browser's name (a brand, written in Latin in every locale). */
export type MicHelpKey = "desktopIcon" | "firefoxDesktop" | "safariDesktop" | "android" | "iosSafari" | "iosApp" | "neutral";

export const MIC_HELP: Record<VoiceModuleLocale, Record<MicHelpKey, string>> = {
  fr: {
    desktopIcon: "Dans {browser} : cliquez sur l'icône à côté de l'adresse, activez le micro, puis recommencez.",
    firefoxDesktop: "Dans Firefox : cliquez sur l'icône du micro barré dans la barre d'adresse, retirez le blocage, puis recommencez.",
    safariDesktop: "Dans Safari : menu Safari, Réglages pour ce site web, Micro sur « Autoriser », puis recommencez.",
    android: "Dans {browser} sur Android : touchez l'icône à côté de l'adresse, autorisez le micro, puis recommencez.",
    iosSafari: "Dans Safari sur iPhone ou iPad : touchez « aA » dans la barre d'adresse, Réglages du site web, Micro sur « Autoriser », puis recommencez.",
    iosApp: "Sur iPhone ou iPad : ouvrez Réglages, puis {browser}, activez le micro, puis recommencez.",
    neutral: "Autorisez le micro pour ce site dans les réglages de votre navigateur, puis recommencez.",
  },
  en: {
    desktopIcon: "In {browser}: click the icon next to the address, turn the microphone on, then start again.",
    firefoxDesktop: "In Firefox: click the crossed-out microphone icon in the address bar, remove the block, then start again.",
    safariDesktop: "In Safari: open the Safari menu, Settings for This Website, set Microphone to Allow, then start again.",
    android: "In {browser} on Android: tap the icon next to the address, allow the microphone, then start again.",
    iosSafari: "In Safari on iPhone or iPad: tap “aA” in the address bar, Website Settings, set Microphone to Allow, then start again.",
    iosApp: "On iPhone or iPad: open Settings, then {browser}, turn the microphone on, then start again.",
    neutral: "Allow the microphone for this site in your browser's settings, then start again.",
  },
  he: {
    desktopIcon: "ב-{browser}: לחצו על הסמל שליד הכתובת, הפעילו את המיקרופון ואז התחילו מחדש.",
    firefoxDesktop: "ב-Firefox: לחצו על סמל המיקרופון עם הקו בשורת הכתובת, הסירו את החסימה ואז התחילו מחדש.",
    safariDesktop: "ב-Safari: פתחו את תפריט Safari, הגדרות עבור אתר זה, קבעו את המיקרופון ל«אפשר» ואז התחילו מחדש.",
    android: "ב-{browser} באנדרואיד: הקישו על הסמל שליד הכתובת, אפשרו את המיקרופון ואז התחילו מחדש.",
    iosSafari: "ב-Safari באייפון או באייפד: הקישו על «aA» בשורת הכתובת, הגדרות אתר, קבעו את המיקרופון ל«אפשר» ואז התחילו מחדש.",
    iosApp: "באייפון או באייפד: פתחו את ההגדרות, ואז {browser}, הפעילו את המיקרופון ואז התחילו מחדש.",
    neutral: "אפשרו את המיקרופון לאתר הזה בהגדרות הדפדפן ואז התחילו מחדש.",
  },
};

export function micHelpKey(target: MicHelpTarget): MicHelpKey {
  if (!target) return "neutral";
  const { browser, platform } = target;
  if (platform === "ios") return browser === "safari" ? "iosSafari" : "iosApp";
  if (platform === "android") return browser === "safari" ? "neutral" : "android";
  if (browser === "firefox") return "firefoxDesktop";
  if (browser === "safari") return "safariDesktop";
  return "desktopIcon";
}

/** The one-sentence help for this viewer, in the card's locale. */
export function micHelpSentence(locale: VoiceModuleLocale, target: MicHelpTarget): string {
  const t = MIC_HELP[locale] ?? MIC_HELP.fr;
  const raw = t[micHelpKey(target)];
  return target ? raw.replace("{browser}", NAME[target.browser]) : raw;
}

/** The browser's own signals (client only; null on the server). */
export function browserMicHelpTarget(): MicHelpTarget {
  if (typeof navigator === "undefined") return null;
  const n = navigator as Navigator & { userAgentData?: UaData };
  return detectMicHelpTarget(n.userAgent ?? "", n.userAgentData ?? null, n.maxTouchPoints ?? 0);
}
