// The SAMPLE AGENT's business (Jonathan 21/12, VP's spec): a warm, well-informed COFFEE-MACHINE SPECIALIST of a
// fictional shop, « Comptoir Exemple ». Still SCRIPTED (no model, public, free, nothing stored): a small PURE
// advisor over the data below. Answers are READ ALOUD: 1–3 short spoken sentences, always ending with a next-step
// question; prices as plain digits + the currency word (TTS-safe: no « ~ », no « € », no thousands separator).
//   - 10 FICTIONAL machines, no real brand or model name (scripts/tests/sample-agent-coffee.test.ts guards it);
//   - 12 barista topics, standard figures only (a debatable figure is left out);
//   - the caller's words → a budget (an amount that isn't a count of cups / grams / people…), needs, a named model,
//     a comparison of two, « the cheapest / the best », a barista topic; budget + need combine.
// Hebrew: the shop is French, so prices stay in euros; a shekel amount is read as a number, answered in euros.

export type CoffeeLanguage = "fr" | "en" | "he";
type L10n = Record<CoffeeLanguage, string>;

export type Need = "beginner" | "espresso" | "milk" | "beans" | "capsules" | "small" | "office" | "pro" | "filter";

export type Machine = {
  id: string;
  /** Euros. */
  price: number;
  name: L10n;
  /** What it is, short (after the name: « la Moka, à 35 euros, est une cafetière italienne… »). */
  kind: L10n;
  /** Who it's for, as SPOKEN advice (« parfaite pour… », « idéale si… »), after a colon. */
  suits: L10n;
  /** Three true-to-life facts, each a short clause. */
  facts: readonly [L10n, L10n, L10n];
  /** WHY it fits a stated need (VP 21/12: say why, not the generic line), per need it serves. */
  why: Partial<Record<Need, L10n>>;
  /** « In a word », for a comparison: a verb phrase after « X, à P euros, ». */
  inWord: L10n;
  /** What choosing it means, for the comparison's question (« Vous préférez <a>, ou <b> ? »). */
  prefer: L10n;
  needs: readonly Need[];
  /** What a caller says to NAME it (fr / en / he together, accents stripped, lower case). */
  alias: RegExp;
};

export const SHOP: L10n = { fr: "Comptoir Exemple", en: "Comptoir Exemple", he: "Comptoir Exemple" };

// Ascending price. Facts are generic, standard figures (no real product).
export const MACHINES: readonly Machine[] = [
  {
    id: "moka",
    price: 35,
    name: { fr: "la Moka", en: "the Moka", he: "המוקה" },
    kind: { fr: "une cafetière italienne qui se pose sur le feu", en: "a stovetop coffee pot", he: "מכונת מוקה איטלקית שמניחים על הכיריים" },
    suits: { fr: "parfaite pour un petit budget ou une petite cuisine", en: "perfect for a small budget or a small kitchen", he: "מושלמת לתקציב קטן או למטבח קטן" },
    facts: [
      { fr: "elle fonctionne sans électricité", en: "it needs no electricity", he: "היא לא צריכה חשמל" },
      { fr: "elle fait un café corsé, mais sans la pression d'un vrai espresso", en: "it makes a strong coffee, but without true espresso pressure", he: "היא מכינה קפה חזק, אבל בלי הלחץ של אספרסו אמיתי" },
      { fr: "elle prépare trois à six tasses d'un coup", en: "it makes three to six cups at a time", he: "היא מכינה שלוש עד שש כוסות בבת אחת" },
    ],
    why: {
      small: { fr: "elle se range dans un placard et fonctionne sans électricité", en: "it fits in a cupboard and needs no electricity", he: "מקום בארון, ובלי צורך בחשמל" },
      beginner: { fr: "on la remplit, on la pose sur le feu, et c'est prêt", en: "you fill it, put it on the stove, and it's ready", he: "ממלאים, מניחים על האש, וזה מוכן" },
    },
    inWord: { fr: "fait un café corsé sur le feu, sans électricité : idéale pour un tout petit budget", en: "makes a strong coffee on the stove, with no electricity: ideal on a very small budget", he: "מכונה שמכינה קפה חזק על הכיריים, בלי חשמל, אידיאלית לתקציב קטן מאוד" },
    prefer: { fr: "la simplicité à petit prix", en: "simplicity at a small price", he: "פשטות במחיר קטן" },
    needs: ["beginner", "small"],
    // « la mocha » is how speech recognition often writes « la Moka »; with an article only: « a mocha » is a drink.
    alias: /\bmoka\b|\b(?:la|le|the) moc?h?a\b|מוקה/,
  },
  {
    id: "capsule",
    price: 90,
    name: { fr: "la Capsule Compacte", en: "the Compact Capsule", he: "הקפסולה הקומפקטית" },
    kind: { fr: "une machine à capsules", en: "a capsule machine", he: "מכונת קפסולות" },
    suits: { fr: "idéale si vous voulez un café en un geste, sans aucun réglage", en: "ideal if you want coffee at one touch, with nothing to set", he: "אידיאלית אם אתם רוצים קפה בלחיצה אחת, בלי שום כיוון" },
    facts: [
      { fr: "elle chauffe en moins d'une minute", en: "it heats up in under a minute", he: "היא מתחממת בפחות מדקה" },
      { fr: "elle tient sur un coin de plan de travail", en: "it fits on a corner of the counter", he: "היא נכנסת לפינה של משטח העבודה" },
      { fr: "chaque tasse revient plus cher qu'avec des grains", en: "each cup costs more than with beans", he: "כל כוס יוצאת יקרה יותר מאשר עם פולים" },
    ],
    why: {
      capsules: { fr: "une capsule, un bouton, et votre café est prêt en moins d'une minute", en: "one capsule, one button, and your coffee is ready in under a minute", he: "קפסולה אחת, כפתור אחד, והקפה מוכן בפחות מדקה" },
      beginner: { fr: "une capsule, un bouton : impossible de se tromper", en: "one capsule, one button: you can't get it wrong", he: "קפסולה אחת, כפתור אחד: אי אפשר לטעות" },
      small: { fr: "elle tient sur un coin de plan de travail", en: "it fits on a corner of the counter", he: "מקום בפינה של משטח העבודה" },
    },
    inWord: { fr: "fait un café en un geste, avec des capsules : idéale pour la rapidité", en: "makes coffee at one touch, with capsules: ideal for speed", he: "מכונה שמכינה קפה בלחיצה אחת, עם קפסולות, אידיאלית למהירות" },
    prefer: { fr: "la rapidité", en: "speed", he: "מהירות" },
    needs: ["beginner", "capsules", "small"],
    alias: /\bcapsule compacte\b|\bcompact capsule\b|הקפסולה הקומפקטית|קפסולה קומפקטית/,
  },
  {
    id: "filtre",
    price: 120,
    name: { fr: "la Filtre Douce", en: "the Gentle Filter", he: "הפילטר העדין" },
    kind: { fr: "une cafetière filtre", en: "a drip filter machine", he: "מכונת קפה פילטר" },
    suits: { fr: "parfaite pour les grandes tablées et les bureaux qui aiment le café long", en: "perfect for big tables and offices that love long coffee", he: "מושלמת לשולחנות גדולים ולמשרדים שאוהבים קפה ארוך" },
    facts: [
      { fr: "elle fait jusqu'à dix tasses d'un coup", en: "it makes up to ten cups at once", he: "היא מכינה עד עשר כוסות בבת אחת" },
      { fr: "une plaque garde le café au chaud", en: "a hot plate keeps the coffee warm", he: "פלטה שומרת את הקפה חם" },
      { fr: "elle demande une mouture moyenne", en: "it wants a medium grind", he: "היא צריכה טחינה בינונית" },
    ],
    why: {
      filter: { fr: "elle fait un café long et doux, comme on l'aime au petit-déjeuner", en: "it makes a long, gentle coffee, just right for breakfast", he: "קפה ארוך ועדין, בדיוק כמו שאוהבים בבוקר" },
      office: { fr: "elle fait jusqu'à dix tasses d'un coup et les garde au chaud", en: "it makes up to ten cups at once and keeps them warm", he: "עד עשר כוסות בבת אחת, שנשארות חמות" },
      beginner: { fr: "on met le café et l'eau, et elle s'occupe du reste", en: "you add coffee and water, and it does the rest", he: "שמים קפה ומים, והמכונה עושה את השאר" },
    },
    inWord: { fr: "fait beaucoup de café long d'un coup : idéale pour partager", en: "makes plenty of long coffee at once: ideal for sharing", he: "מכונה שמכינה הרבה קפה ארוך בבת אחת, אידיאלית לשיתוף" },
    prefer: { fr: "le café long à partager", en: "long coffee to share", he: "קפה ארוך לשיתוף" },
    needs: ["filter", "office", "beginner"],
    alias: /\bfiltre douce\b|\bgentle filter\b|הפילטר העדין|פילטר עדין/,
  },
  {
    id: "espresso-depart",
    price: 180,
    name: { fr: "l'Espresso Départ", en: "the Starter Espresso", he: "אספרסו ההתחלה" },
    kind: { fr: "une machine à espresso d'entrée de gamme", en: "an entry-level espresso machine", he: "מכונת אספרסו בסיסית" },
    suits: { fr: "parfaite pour apprendre l'espresso à la maison", en: "perfect for learning espresso at home", he: "מושלמת ללמוד להכין אספרסו בבית" },
    facts: [
      { fr: "sa pompe monte à 15 bars", en: "its pump reaches 15 bar", he: "המשאבה שלה מגיעה ל-15 בר" },
      { fr: "un thermobloc la chauffe vite", en: "a thermoblock heats it quickly", he: "תרמובלוק מחמם אותה מהר" },
      { fr: "sa petite buse fait mousser le lait, sans plus", en: "its small wand froths milk, nothing more", he: "המקציף הקטן שלה מקציף חלב, לא יותר" },
    ],
    why: {
      espresso: { fr: "avec sa pompe de 15 bars, vous faites un vrai espresso avec de la crema", en: "with its 15-bar pump, you pull a real espresso with crema", he: "עם המשאבה של 15 בר מכינים אספרסו אמיתי עם קרמה" },
      beginner: { fr: "elle chauffe vite et pardonne les premiers essais", en: "it heats quickly and forgives your first tries", he: "חימום מהיר, וסלחנות לניסיונות הראשונים" },
    },
    inWord: { fr: "fait un vrai espresso pour un petit prix : idéale pour débuter", en: "makes a real espresso for a small price: ideal to start", he: "מכונה שמכינה אספרסו אמיתי במחיר קטן, אידיאלית להתחלה" },
    prefer: { fr: "débuter en douceur", en: "starting gently", he: "להתחיל בעדינות" },
    needs: ["beginner", "espresso"],
    alias: /\bespresso depart\b|\bexpresso depart\b|\bstarter espresso\b|אספרסו ההתחלה/,
  },
  {
    id: "espresso-vapeur",
    price: 320,
    name: { fr: "l'Espresso Vapeur", en: "the Steam Espresso", he: "אספרסו הקיטור" },
    kind: { fr: "une machine à espresso avec une vraie buse vapeur", en: "an espresso machine with a real steam wand", he: "מכונת אספרסו עם מקציף קיטור אמיתי" },
    suits: { fr: "parfaite pour débuter les cappuccinos", en: "perfect for getting started with cappuccinos", he: "מושלמת להתחיל להכין קפוצ'ינו" },
    facts: [
      { fr: "sa buse vapeur fait une mousse de lait fine et onctueuse", en: "its steam wand makes a fine, silky milk foam", he: "המקציף שלה יוצר קצף חלב דק וקטיפתי" },
      { fr: "son porte-filtre est celui des machines pros, en taille réduite", en: "its portafilter is a smaller version of the pro kind", he: "הפורטפילטר שלה הוא גרסה קטנה של המקצועי" },
      { fr: "elle prépare deux espressos à la fois", en: "it makes two espressos at once", he: "היא מכינה שני אספרסו בבת אחת" },
    ],
    why: {
      milk: { fr: "sa buse vapeur fait une mousse de lait fine et onctueuse", en: "its steam wand makes a fine, silky milk foam", he: "מקציף קיטור שיוצר קצף חלב דק וקטיפתי" },
      espresso: { fr: "son porte-filtre de type pro donne un espresso bien corsé", en: "its pro-style portafilter gives a full-bodied espresso", he: "הפורטפילטר בסגנון המקצועי נותן אספרסו עשיר" },
    },
    inWord: { fr: "vous apprend l'espresso et le lait à la main : idéale pour progresser", en: "teaches you espresso and milk by hand: ideal to learn", he: "מכונה שמלמדת אתכם אספרסו וחלב בעבודת יד, אידיאלית ללמוד" },
    prefer: { fr: "apprendre le geste", en: "learning the craft", he: "ללמוד את העבודה" },
    needs: ["espresso", "milk"],
    alias: /\bespresso vapeur\b|\bexpresso vapeur\b|\bsteam espresso\b|אספרסו הקיטור/,
  },
  {
    id: "auto-grain",
    price: 450,
    name: { fr: "l'Automatique Grain", en: "the Bean Automatic", he: "האוטומטית לפולים" },
    kind: { fr: "une machine automatique avec broyeur", en: "a bean-to-cup machine with a grinder", he: "מכונה אוטומטית עם מטחנה" },
    suits: { fr: "idéale si vous voulez le goût du grain frais sans rien régler", en: "ideal if you want fresh-bean flavour with nothing to set", he: "אידיאלית אם אתם רוצים טעם של פולים טריים בלי לכוון כלום" },
    facts: [
      { fr: "elle moud les grains juste avant chaque tasse", en: "it grinds the beans just before each cup", he: "היא טוחנת את הפולים רגע לפני כל כוס" },
      { fr: "un bouton suffit pour un espresso ou un café long", en: "one button makes an espresso or a long coffee", he: "כפתור אחד מכין אספרסו או קפה ארוך" },
      { fr: "elle a une buse vapeur simple pour le lait", en: "it has a simple steam wand for milk", he: "יש לה מקציף קיטור פשוט לחלב" },
    ],
    why: {
      beans: { fr: "elle moud vos grains juste avant chaque tasse, pour garder tout l'arôme", en: "it grinds your beans just before each cup, to keep all the aroma", he: "טחינה של הפולים רגע לפני כל כוס, כדי לשמור על כל הארומה" },
      beginner: { fr: "un bouton suffit, elle s'occupe de tout", en: "one button is enough, it does everything", he: "כפתור אחד, והמכונה עושה הכול" },
      espresso: { fr: "elle fait un espresso de grain frais en un bouton", en: "it makes a fresh-bean espresso at one touch", he: "אספרסו מפולים טריים בלחיצה אחת" },
    },
    inWord: { fr: "fait un café de grain frais en un bouton : idéale pour le goût sans effort", en: "makes fresh-bean coffee at one touch: ideal for flavour without effort", he: "מכונה שמכינה קפה מפולים טריים בלחיצה אחת, אידיאלית לטעם בלי מאמץ" },
    prefer: { fr: "le grain frais sans effort", en: "fresh beans without effort", he: "פולים טריים בלי מאמץ" },
    needs: ["beginner", "beans", "espresso"],
    alias: /\bautomatique grain\b|\bbean automatic\b|האוטומטית לפולים/,
  },
  {
    id: "auto-lait",
    price: 750,
    name: { fr: "l'Automatique Lait", en: "the Milk Automatic", he: "האוטומטית לחלב" },
    kind: { fr: "une machine automatique qui prépare aussi le lait", en: "a bean-to-cup machine that does the milk too", he: "מכונה אוטומטית שמכינה גם את החלב" },
    suits: { fr: "parfaite si vous aimez les cappuccinos sans effort", en: "perfect if you love cappuccinos without the effort", he: "מושלמת אם אתם אוהבים קפוצ'ינו בלי מאמץ" },
    facts: [
      { fr: "elle fait un cappuccino ou un latte en un bouton", en: "it makes a cappuccino or a latte at one touch", he: "היא מכינה קפוצ'ינו או לאטה בלחיצה אחת" },
      { fr: "elle moud les grains à chaque tasse", en: "it grinds the beans for every cup", he: "היא טוחנת פולים לכל כוס" },
      { fr: "son circuit de lait se rince tout seul après usage", en: "its milk circuit rinses itself after use", he: "מערכת החלב שלה נשטפת לבד אחרי שימוש" },
    ],
    why: {
      milk: { fr: "elle fait votre cappuccino ou votre latte en un seul bouton", en: "it makes your cappuccino or latte at a single touch", he: "קפוצ'ינו או לאטה בלחיצה אחת" },
      beans: { fr: "elle moud les grains à chaque tasse", en: "it grinds the beans for every cup", he: "טחינה של פולים טריים לכל כוס" },
      beginner: { fr: "tout se fait en un bouton, même le lait", en: "everything is one touch, even the milk", he: "הכול בלחיצה אחת, אפילו החלב" },
      office: { fr: "chacun choisit sa boisson en un bouton, et le lait se rince tout seul", en: "everyone picks their drink at one touch, and the milk rinses itself", he: "כל אחד בוחר משקה בלחיצה אחת, והחלב נשטף לבד" },
    },
    inWord: { fr: "fait tout en un bouton : idéale pour la simplicité", en: "does everything at one touch: ideal for simplicity", he: "מכונה שעושה הכול בלחיצה אחת, אידיאלית לפשטות" },
    prefer: { fr: "la simplicité", en: "simplicity", he: "פשטות" },
    needs: ["milk", "beans", "beginner", "office"],
    alias: /\bautomatique lait\b|\bmilk automatic\b|האוטומטית לחלב/,
  },
  {
    id: "espresso-moulin",
    price: 1100,
    name: { fr: "l'Espresso Moulin", en: "the Grinder Espresso", he: "אספרסו המטחנה" },
    kind: { fr: "une machine à espresso avec moulin intégré", en: "an espresso machine with a built-in grinder", he: "מכונת אספרסו עם מטחנה מובנית" },
    suits: { fr: "idéale pour faire comme au café, à la maison", en: "ideal for café-style coffee at home", he: "אידיאלית לקפה כמו בבית קפה, בבית" },
    facts: [
      { fr: "son moulin intégré règle la mouture finement", en: "its built-in grinder adjusts the grind finely", he: "המטחנה המובנית שלה מכוונת את הטחינה בדיוק" },
      { fr: "sa buse vapeur est assez puissante pour le latte art", en: "its steam wand is powerful enough for latte art", he: "המקציף שלה חזק מספיק לציורי חלב" },
      { fr: "un manomètre montre la pression pendant l'extraction", en: "a gauge shows the pressure during extraction", he: "מד לחץ מראה את הלחץ בזמן החליטה" },
    ],
    why: {
      milk: { fr: "sa buse vapeur est assez puissante pour le latte art", en: "its steam wand is powerful enough for latte art", he: "מקציף קיטור חזק מספיק לציורי חלב" },
      espresso: { fr: "son moulin intégré règle la mouture au plus juste pour votre espresso", en: "its built-in grinder dials in the grind for your espresso", he: "המטחנה המובנית מכוונת את הטחינה בדיוק לאספרסו שלכם" },
      beans: { fr: "son moulin intégré moud vos grains au plus juste", en: "its built-in grinder grinds your beans just right", he: "המטחנה המובנית טוחנת את הפולים בדיוק כמו שצריך" },
    },
    inWord: { fr: "réunit le moulin et la machine : idéale pour faire comme au café", en: "brings the grinder and the machine together: ideal for café-style coffee", he: "מכונה שמשלבת מטחנה ומכונת אספרסו, אידיאלית לקפה כמו בבית קפה" },
    prefer: { fr: "le tout-en-un du passionné", en: "the enthusiast's all-in-one", he: "הכול באחד של החובבים" },
    needs: ["espresso", "milk", "beans"],
    alias: /\bespresso moulin\b|\bexpresso moulin\b|\bgrinder espresso\b|אספרסו המטחנה/,
  },
  {
    id: "double-chaudiere",
    price: 2200,
    name: { fr: "la Double Chaudière", en: "the Dual Boiler", he: "הדוד הכפול" },
    kind: { fr: "une machine à espresso à deux chaudières", en: "an espresso machine with two boilers", he: "מכונת אספרסו עם שני דודים" },
    suits: { fr: "parfaite pour les passionnés exigeants", en: "perfect for demanding enthusiasts", he: "מושלמת לחובבים תובעניים" },
    facts: [
      { fr: "une chaudière pour le café, une pour la vapeur", en: "one boiler for coffee, one for steam", he: "דוד אחד לקפה ודוד אחד לקיטור" },
      { fr: "on fait l'espresso et on mousse le lait en même temps", en: "you pull a shot and steam milk at the same time", he: "אפשר להכין אספרסו ולהקציף חלב באותו זמן" },
      { fr: "la température de l'eau se règle au degré près", en: "the water temperature is set to the degree", he: "טמפרטורת המים מתכווננת ברמת המעלה" },
    ],
    why: {
      milk: { fr: "vous faites l'espresso et vous moussez le lait en même temps", en: "you pull the shot and steam the milk at the same time", he: "מכינים אספרסו ומקציפים חלב באותו זמן" },
      espresso: { fr: "la température de l'eau se règle au degré près", en: "the water temperature is set to the degree", he: "טמפרטורת המים מתכווננת ברמת המעלה" },
    },
    inWord: { fr: "est une machine de passionné : vous faites tout à la main, comme au café", en: "is an enthusiast's machine: you do it all by hand, like in a café", he: "מכונה של חובבים, שבה עושים הכול ביד, כמו בבית קפה" },
    prefer: { fr: "mettre la main à la pâte", en: "getting hands-on", he: "לעבוד בידיים" },
    needs: ["espresso", "milk"],
    alias: /\bdouble chaudiere\b|\bdual boiler\b|הדוד הכפול/,
  },
  {
    id: "pro-deux-groupes",
    price: 6900,
    name: { fr: "la Pro Deux Groupes", en: "the Pro Two-Group", he: "המקצועית עם שני ראשים" },
    kind: { fr: "une machine professionnelle à deux groupes", en: "a professional two-group machine", he: "מכונה מקצועית עם שני ראשי חליטה" },
    suits: { fr: "faite pour un café ou un restaurant", en: "built for a café or a restaurant", he: "בנויה לבית קפה או למסעדה" },
    facts: [
      { fr: "elle sert des centaines de tasses par jour", en: "it serves hundreds of cups a day", he: "היא מגישה מאות כוסות ביום" },
      { fr: "deux baristas peuvent y travailler en même temps", en: "two baristas can work on it at once", he: "שני בריסטות יכולים לעבוד עליה בו זמנית" },
      { fr: "elle se branche sur une arrivée d'eau", en: "it connects to a water line", he: "היא מתחברת לקו מים" },
    ],
    why: {
      pro: { fr: "elle sert des centaines de tasses par jour, avec deux baristas en même temps", en: "it serves hundreds of cups a day, with two baristas at once", he: "מאות כוסות ביום, עם שני בריסטות בו זמנית" },
      espresso: { fr: "ses deux groupes tiennent le rush du matin", en: "its two groups keep up with the morning rush", he: "שני ראשי חליטה שעומדים בעומס של הבוקר" },
      milk: { fr: "sa vapeur puissante enchaîne les cappuccinos", en: "its powerful steam keeps the cappuccinos coming", he: "קיטור חזק שמכין קפוצ'ינו אחרי קפוצ'ינו" },
    },
    inWord: { fr: "est faite pour le service : idéale pour un café ou un restaurant", en: "is built for service: ideal for a café or a restaurant", he: "מכונה שבנויה לשירות, אידיאלית לבית קפה או למסעדה" },
    prefer: { fr: "le service en continu", en: "nonstop service", he: "שירות רציף" },
    needs: ["pro", "espresso", "milk"],
    alias: /\bpro deux groupes\b|\bdeux groupes\b|\bpro two[- ]group\b|\btwo[- ]group\b|המקצועית עם שני ראשים|שני ראשים/,
  },
];

// ── Barista knowledge: 12 topics, short and accurate, each ending with a next-step question ──────────────────
export type BaristaTopic =
  | "grind" | "dose" | "time" | "temperature" | "milk" | "beans" | "descaling" | "cleaning" | "crema" | "styles" | "varieties" | "grinder";

export const BARISTA: Record<BaristaTopic, { answer: L10n; match: RegExp }> = {
  grind: {
    answer: {
      fr: "Pour un espresso, la mouture doit être fine, un peu comme du sel fin, et plus grosse pour un filtre ou une moka. Si le café coule trop vite, affinez la mouture ; trop lentement, grossissez-la. Vous moulez vos grains vous-même ?",
      en: "For espresso the grind should be fine, a bit like table salt, and coarser for filter or a moka pot. If the shot runs too fast, grind finer; too slow, grind coarser. Do you grind your own beans?",
      he: "לאספרסו הטחינה צריכה להיות דקה, בערך כמו מלח שולחן, וגסה יותר לפילטר או למוקה. אם הקפה זורם מהר מדי, טוחנים דק יותר; לאט מדי, טוחנים גס יותר. אתם טוחנים את הפולים בעצמכם?",
    },
    match: /mouture|moudre|moulu|grind|ground|טחינה|לטחון|טחון/,
  },
  dose: {
    answer: {
      fr: "Un bon point de départ : 18 grammes de café moulu pour 36 grammes d'espresso dans la tasse, soit un ratio de un pour deux. Pesez les deux avec une petite balance, c'est le meilleur réglage. Vous avez déjà une balance ?",
      en: "A good starting point is 18 grams of ground coffee for 36 grams of espresso in the cup, a one-to-two ratio. Weigh both on a small scale: it's the best setting you have. Do you already have a scale?",
      he: "נקודת התחלה טובה: 18 גרם קפה טחון ל-36 גרם אספרסו בכוס, כלומר יחס של אחד לשניים. כדאי לשקול את שניהם במשקל קטן, זה הכוונון הכי טוב. יש לכם כבר משקל?",
    },
    match: /\bdose\b|ratio|combien de (grammes|cafe)|grammes de cafe|how much coffee|how many grams|כמה (קפה|גרם)|יחס/,
  },
  time: {
    answer: {
      fr: "Un espresso coule en général en 25 à 30 secondes, de la première goutte à la fin. Plus court, il sera acide ; plus long, amer. Votre espresso est plutôt acide ou plutôt amer ?",
      en: "An espresso usually runs for 25 to 30 seconds, from the first drop to the end. Shorter tastes sour; longer, bitter. Is your espresso more sour or more bitter?",
      he: "אספרסו זורם בדרך כלל 25 עד 30 שניות, מהטיפה הראשונה ועד הסוף. קצר יותר יהיה חמוץ; ארוך יותר, מר. האספרסו שלכם יותר חמוץ או יותר מר?",
    },
    match: /combien de temps|secondes|temps d.extraction|extraction|how long|seconds|shot time|כמה זמן|שניות|זמן חליטה/,
  },
  temperature: {
    answer: {
      fr: "L'eau de l'espresso est idéale entre 90 et 96 degrés, jamais bouillante. Une eau trop chaude brûle le café et le rend amer. Votre machine permet de régler la température ?",
      en: "Espresso water is best between 90 and 96 degrees Celsius, never boiling. Water that's too hot burns the coffee and makes it bitter. Can your machine set the temperature?",
      he: "המים לאספרסו הכי טובים בין 90 ל-96 מעלות, אף פעם לא רותחים. מים חמים מדי שורפים את הקפה ועושים אותו מר. אפשר לכוון טמפרטורה במכונה שלכם?",
    },
    match: /temperature (de l.eau|eau)|temperature|degres|water temp|temperature|how hot|טמפרטורה|מעלות|כמה חם/,
  },
  milk: {
    answer: {
      fr: "Pour le lait, chauffez-le vers 60 à 65 degrés : au-delà, il perd sa douceur. Faites entrer un peu d'air au début, puis faites tourner le lait pour une mousse fine et brillante. Vous préférez le cappuccino ou le latte ?",
      en: "Steam milk to about 60 to 65 degrees: hotter, it loses its sweetness. Let a little air in at the start, then spin the milk for a fine, silky foam. Do you prefer cappuccino or latte?",
      he: "את החלב מחממים לבערך 60 עד 65 מעלות: יותר מזה הוא מאבד את המתיקות. מכניסים מעט אוויר בהתחלה, ואז מסובבים את החלב לקצף דק ומבריק. אתם מעדיפים קפוצ'ינו או לאטה?",
    },
    match: /mousser le lait|mousse de lait|faire mousser|chauffer le lait|lait chaud|microfoam|froth|steam(ing)? milk|latte art|להקציף חלב|קצף חלב|לחמם חלב/,
  },
  beans: {
    answer: {
      fr: "Le grain est meilleur dans les semaines qui suivent la torréfaction, alors regardez la date sur le paquet. Gardez-le dans une boîte hermétique, à l'abri de la lumière et de la chaleur, pas au réfrigérateur. Vous achetez votre café en grains ou déjà moulu ?",
      en: "Beans are at their best in the weeks after roasting, so check the date on the bag. Keep them in an airtight tin, away from light and heat, not in the fridge. Do you buy whole beans or pre-ground?",
      he: "פולים הכי טובים בשבועות שאחרי הקלייה, אז כדאי לבדוק את התאריך על השקית. שומרים אותם בקופסה אטומה, הרחק מאור וחום, לא במקרר. אתם קונים פולים שלמים או קפה טחון?",
    },
    match: /conserver|conservation|fraicheur|frais|torrefaction|store|storage|fresh|roast date|לשמור|טרי|קלייה/,
  },
  descaling: {
    answer: {
      fr: "Le calcaire est l'ennemi des machines : détartrez selon la dureté de votre eau et ce que dit le mode d'emploi. Une eau filtrée espace les détartrages et donne un meilleur goût. Votre eau est plutôt calcaire ?",
      en: "Limescale is a machine's enemy: descale according to your water's hardness and the manual. Filtered water means less descaling and a better taste. Is your water hard?",
      he: "אבנית היא האויבת של המכונה: מסירים אבנית לפי קשיות המים ולפי ההוראות. מים מסוננים מפחיתים את הצורך ונותנים טעם טוב יותר. המים אצלכם קשים?",
    },
    match: /detartr|calcaire|durete|descal|limescale|hard water|water hardness|אבנית|מים קשים|קשיות/,
  },
  cleaning: {
    answer: {
      fr: "Après chaque usage, rincez le porte-filtre et purgez la buse vapeur, puis essuyez-la. Une fois par semaine, un nettoyage plus complet garde le goût net. Vous utilisez la machine tous les jours ?",
      en: "After each use, rinse the portafilter and purge the steam wand, then wipe it. Once a week, a deeper clean keeps the taste clean. Do you use the machine every day?",
      he: "אחרי כל שימוש שוטפים את הפורטפילטר, משחררים קיטור מהמקציף ומנגבים אותו. פעם בשבוע, ניקוי יסודי יותר שומר על טעם נקי. אתם משתמשים במכונה כל יום?",
    },
    match: /nettoy|entretien|laver|clean|maintenance|לנקות|ניקוי|תחזוקה/,
  },
  crema: {
    answer: {
      fr: "La crema est la mousse dorée sur l'espresso : elle vient des gaz du café frais sous pression. Pas de crema, c'est souvent un café trop vieux ou une mouture trop grosse. Votre café a été torréfié il y a combien de temps ?",
      en: "Crema is the golden foam on an espresso: it comes from the gases in fresh coffee under pressure. No crema usually means stale coffee or too coarse a grind. How long ago was your coffee roasted?",
      he: "הקרמה היא הקצף הזהוב על האספרסו: היא נוצרת מהגזים שבקפה טרי תחת לחץ. בלי קרמה זה בדרך כלל קפה ישן או טחינה גסה מדי. לפני כמה זמן נקלה הקפה שלכם?",
    },
    match: /crema|קרמה/,
  },
  styles: {
    answer: {
      fr: "Le ristretto est un espresso plus court et plus concentré, le lungo un espresso allongé avec plus d'eau, donc plus amer. L'espresso classique est entre les deux. Lequel préférez-vous ?",
      en: "A ristretto is a shorter, more concentrated espresso, and a lungo a longer one with more water, so more bitter. The classic espresso sits in between. Which do you prefer?",
      he: "ריסטרטו הוא אספרסו קצר ומרוכז יותר, ולונגו הוא אספרסו ארוך עם יותר מים, ולכן מר יותר. האספרסו הקלאסי נמצא באמצע. מה אתם מעדיפים?",
    },
    match: /ristretto|lungo|difference (entre|between) .*espresso|ריסטרטו|לונגו/,
  },
  varieties: {
    answer: {
      fr: "L'arabica est plus doux et plus aromatique ; le robusta est plus amer, plus corsé, avec plus de caféine et de crema. Beaucoup de mélanges pour espresso marient les deux. Vous aimez un café plutôt doux ou plutôt corsé ?",
      en: "Arabica is smoother and more aromatic; robusta is more bitter and punchier, with more caffeine and more crema. Many espresso blends mix the two. Do you like your coffee smooth or strong?",
      he: "ערביקה רכה וארומטית יותר; רובוסטה מרירה וחזקה יותר, עם יותר קפאין ויותר קרמה. הרבה תערובות אספרסו משלבות את שתיהן. אתם אוהבים קפה רך או חזק?",
    },
    match: /arabica|robusta|ערביקה|רובוסטה/,
  },
  grinder: {
    answer: {
      fr: "Le moulin compte souvent plus que la machine : une mouture régulière et fraîche change tout dans la tasse. Mieux vaut une machine simple et un bon moulin que l'inverse. Vous avez déjà un moulin ?",
      en: "The grinder often matters more than the machine: an even, fresh grind changes everything in the cup. Better a simple machine and a good grinder than the other way round. Do you already have a grinder?",
      he: "המטחנה חשובה לעיתים יותר מהמכונה: טחינה אחידה וטרייה משנה הכול בכוס. עדיף מכונה פשוטה ומטחנה טובה מאשר להפך. יש לכם כבר מטחנה?",
    },
    match: /moulin|broyeur|grinder|מטחנה/,
  },
};

// « How to make a good espresso » → the recipe (dose + time together), the chip's own question.
export const RECIPE: L10n = {
  fr: "Pour un bon espresso : 18 grammes de café fraîchement moulu, 36 grammes dans la tasse, en 25 à 30 secondes, avec une eau entre 90 et 96 degrés. Ajustez la mouture si ça coule trop vite ou trop lentement. Vous avez déjà une machine à espresso ?",
  en: "For a good espresso: 18 grams of freshly ground coffee, 36 grams in the cup, in 25 to 30 seconds, with water between 90 and 96 degrees Celsius. Adjust the grind if it runs too fast or too slow. Do you already have an espresso machine?",
  he: "לאספרסו טוב: 18 גרם קפה טחון טרי, 36 גרם בכוס, תוך 25 עד 30 שניות, עם מים בין 90 ל-96 מעלות. מכווננים את הטחינה אם הקפה זורם מהר או לאט מדי. יש לכם כבר מכונת אספרסו?",
};
const RECIPE_MATCH = /(comment|reussir|faire|preparer).{0,30}(espresso|expresso)|how (do i|to) (make|pull|get).{0,20}espresso|good espresso|איך (להכין|מכינים).{0,15}אספרסו|אספרסו טוב/;

// ── Fixed lines ───────────────────────────────────────────────────────────────────────────────────────────
export const GREETING: L10n = {
  fr: "Bonjour, je suis spécialiste de machines à café. Je peux vous aider à trouver le meilleur modèle pour vos besoins et votre budget.",
  en: "Hello, I'm a coffee machine specialist. I can help you find the best model for your needs and your budget.",
  he: "שלום, אני מומחית למכונות קפה. אני יכולה לעזור לכם למצוא את הדגם הכי טוב לצרכים ולתקציב שלכם.",
};
const UNKNOWN: L10n = {
  fr: "Je suis là pour vous aider à choisir une machine à café : dites-moi votre budget, ce que vous aimez boire, ou posez-moi une question sur l'espresso. Que buvez-vous le plus souvent ?",
  en: "I'm here to help you choose a coffee machine: tell me your budget, what you like to drink, or ask me about espresso. What do you drink most often?",
  he: "אני כאן כדי לעזור לכם לבחור מכונת קפה: ספרו לי מה התקציב, מה אתם אוהבים לשתות, או שאלו אותי על אספרסו. מה אתם שותים הכי הרבה?",
};
// Wherever a purchase is implied: nothing is sold or recorded (an example agent).
const EXAMPLE_LINE: L10n = {
  fr: "Je suis un agent d'exemple : rien n'est vendu ni enregistré.",
  en: "I'm a sample agent: nothing is sold or recorded.",
  he: "אני סוכנת לדוגמה: שום דבר לא נמכר ולא נרשם.",
};
// The follow-up questions. Which one is asked comes from what is still UNKNOWN (nextQuestion): never one the caller
// just answered or the answer made moot (VP 21/12).
export const NEXT = {
  budget: { fr: "Quel budget aviez-vous en tête ?", en: "What budget did you have in mind?", he: "איזה תקציב חשבתם עליו?" },
  drink: { fr: "Vous buvez plutôt des espressos ou des boissons au lait ?", en: "Do you mostly drink espresso or milk drinks?", he: "אתם שותים בעיקר אספרסו או משקאות עם חלב?" },
  drinkOften: { fr: "Que buvez-vous le plus souvent ?", en: "What do you drink most often?", he: "מה אתם שותים הכי הרבה?" },
  cups: { fr: "Combien de tasses buvez-vous par jour ?", en: "How many cups do you drink a day?", he: "כמה כוסות אתם שותים ביום?" },
  servings: { fr: "Combien de cafés servez-vous par jour ?", en: "How many coffees do you serve a day?", he: "כמה כוסות קפה אתם מגישים ביום?" },
  more: { fr: "Voulez-vous en savoir plus ?", en: "Would you like to know more?", he: "רוצים לשמוע עוד?" },
} as const satisfies Record<string, L10n>;
export type NextKey = keyof typeof NEXT;

// Shekels (the shop is French): never matched against euro prices, no exchange rate invented (Vlad 21/12).
const SHEKEL_REPLY: L10n = {
  fr: "Nos prix sont en euros, et je préfère ne pas faire de conversion approximative. Quel budget aviez-vous en tête, en euros ?",
  en: "Our prices are in euros, and I'd rather not guess at a conversion. What budget did you have in mind, in euros?",
  he: "המחירים שלנו באירו, ואני מעדיפה לא לנחש שער המרה. איזה תקציב חשבתם עליו, באירו?",
};

// Short human touches (VP 21/12: varied, never gushing, at most ONE per answer, not on every line). The pick is a
// pure function of the question, so the same words always get the same answer.
const OPENERS: Record<"advise" | "milk" | "named" | "question", L10n[]> = {
  advise: [
    { fr: "Avec plaisir !", en: "Happy to help!", he: "בשמחה!" },
    { fr: "", en: "", he: "" },
    { fr: "Volontiers.", en: "Gladly.", he: "ברצון." },
  ],
  milk: [
    { fr: "Vous allez vous régaler.", en: "You're going to love this.", he: "אתם הולכים ליהנות." },
    { fr: "", en: "", he: "" },
    { fr: "Avec plaisir !", en: "Happy to help!", he: "בשמחה!" },
  ],
  named: [
    { fr: "Bon choix.", en: "Good choice.", he: "בחירה טובה." },
    { fr: "", en: "", he: "" },
    { fr: "Excellent choix.", en: "Great pick.", he: "בחירה מצוינת." },
  ],
  question: [
    { fr: "Très bonne question.", en: "Great question.", he: "שאלה מצוינת." },
    { fr: "", en: "", he: "" },
    { fr: "Bonne question.", en: "Good question.", he: "שאלה טובה." },
  ],
};
/** Every opener (the tests strip them before counting sentences). */
export const ALL_OPENERS: readonly L10n[] = Object.values(OPENERS).flat().filter((o) => o.fr);

// ── Parsing the caller's words ───────────────────────────────────────────────────────────────────────────
/** Lower case, accents stripped (fr), apostrophes unified; Hebrew untouched. */
export function normalize(q: string): string {
  return q.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[’`]/g, "'").replace(/[״”]/g, '"').replace(/\s+/g, " ").trim();
}

const CUP_UNIT = String.raw`(?:tasses?|cafes?|cups?|coffees?|espressos?|כוסות|כוס|קפה)`;
// Units that make a number a COUNT, not a budget (cups, grams, people, seconds, bar, degrees, kilos, litres, hours…).
const UNIT_AFTER = new RegExp(
  String.raw`^\s*(?:(?:a|et|to|and|or|ou|-|–|עד|ל-?)\s*\d+\s*)?(?:${CUP_UNIT}|grammes?|grams?|g\b|kg|kilos?|personnes?|people|persons?|employes?|employees?|salaries?|seconds?|secondes?|s\b|bars?\b|degres?|degrees?|°|litres?|liters?|ml|cl|jours?|days?|heures?|hours?|h\b|h\s*\d|:\d{2}|am\b|pm\b|minutes?|min\b|ans?\b|years?|גרם|ק"ג|אנשים|עובדים|שניות|בר|מעלות|ליטר|ימים|שעות|שנים)`,
);
const CURRENCY_NEAR = /^\s*(€|euros?|eur\b|e\b|ש"?ח|₪|שקלים|שקל|shekels?|sheqels?|nis\b|אירו|יורו|dollars?|\$)/;
const CURRENCY_BEFORE = /(€|\$|₪)\s*$/;
const SHEKEL_NEAR = /^\s*(ש"?ח|₪|שקלים|שקל|shekels?|sheqels?|nis\b)/;
const SHEKEL_WORD = /ש"?ח|₪|שקלים|שקל|shekels?|sheqels?|\bnis\b/;
const YEAR_BEFORE = /(\ben|\bdepuis|\bin|\bsince|\bfrom|\bdes|ב-?|מ-?|משנת|בשנת)\s*$/;
const CUPS = new RegExp(String.raw`(\d+)\s*${CUP_UNIT}\s*(?:par jour|par j\b|a day|per day|daily|each day|ביום)`);
const CUPS_WORD = /(?:(un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:tasses?|cafes?|cups?|coffees?)\s*(?:par jour|a day|per day))/;

// Number words for the round amounts a caller says (« mille cinq cents », « two thousand », « אלף וחמש מאות »).
const UNIT_WORDS: Record<string, number> = {
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10,
  one: 1, a: 1, two: 2, three: 3, four: 4, five: 5, seven: 7, eight: 8, nine: 9, ten: 10,
};
const HE_UNITS: Record<string, number> = { "": 1, מאה: 1, מאתיים: 2, שלוש: 3, ארבע: 4, חמש: 5, שש: 6, שבע: 7, שמונה: 8, תשע: 9 };
function wordAmount(q: string): number | null {
  const U = String.raw`(un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|one|a|two|three|four|five|six|seven|eight|nine|ten)`;
  const fr = new RegExp(String.raw`(?:\b${U}\s+)?\bmille\b(?:\s+(?:${U}\s+)?cents?\b)?|\b${U}\s+cents?\b`).exec(q);
  if (fr) {
    const m = /(?:\b(\w+)\s+)?\bmille\b(?:\s+(?:(\w+)\s+)?cents?\b)?/.exec(fr[0]);
    if (m && /mille/.test(fr[0])) return (m[1] ? UNIT_WORDS[m[1]] ?? 1 : 1) * 1000 + (/cent/.test(fr[0]) ? (m[2] ? UNIT_WORDS[m[2]] ?? 1 : 1) * 100 : 0);
    const c = /\b(\w+)\s+cents?\b/.exec(fr[0]);
    if (c && UNIT_WORDS[c[1]]) return UNIT_WORDS[c[1]] * 100;
  }
  const en = new RegExp(String.raw`(?:\b${U}\s+)?\bthousand\b(?:\s+(?:and\s+)?${U}\s+hundred\b)?|\b${U}\s+hundred\b`).exec(q);
  if (en) {
    const m = /(?:\b(\w+)\s+)?\bthousand\b(?:\s+(?:and\s+)?(\w+)\s+hundred\b)?/.exec(en[0]);
    if (m && /thousand/.test(en[0])) return (m[1] ? UNIT_WORDS[m[1]] ?? 1 : 1) * 1000 + (m[2] ? (UNIT_WORDS[m[2]] ?? 0) * 100 : 0);
    const h = /\b(\w+)\s+hundred\b/.exec(en[0]);
    if (h && UNIT_WORDS[h[1]]) return UNIT_WORDS[h[1]] * 100;
  }
  // Hebrew: אלף / אלפיים / שלושת|ארבעת|חמשת אלפים, optionally « ו… מאות » / « ומאה » / « ומאתיים »; or « … מאות ».
  const th = /(שלושת|ארבעת|חמשת|ששת)\s+אלפים|אלפיים|(?:^|\s)אלף(?=\s|$)/.exec(q);
  const HE_TH: Record<string, number> = { שלושת: 3, ארבעת: 4, חמשת: 5, ששת: 6 };
  const hundreds = /(?:^|\s)ו?(?:(שלוש|ארבע|חמש|שש|שבע|שמונה|תשע)\s+מאות|(מאה|מאתיים))(?=\s|$)/.exec(q);
  const hundredValue = hundreds ? (hundreds[1] ? HE_UNITS[hundreds[1]] : HE_UNITS[hundreds[2]]) * 100 : 0;
  if (th) return (th[1] ? HE_TH[th[1]] * 1000 : /אלפיים/.test(th[0]) ? 2000 : 1000) + hundredValue;
  if (hundreds && hundreds[1]) return hundredValue;
  return null;
}

export type Amounts = {
  /** The budget in euros, or null (none said, or said in shekels). */
  budget: number | null;
  /** An amount said in shekels: never matched against euro prices. */
  shekel: boolean;
  /** Cups / coffees a day, when said. */
  cups: number | null;
};

/** What the caller's numbers say: a budget (euros), a shekel amount, a count of cups a day. */
export function parseAmounts(raw: string): Amounts {
  const q = normalize(raw);
  const cm = CUPS.exec(q) ?? CUPS_WORD.exec(q);
  const cups = cm ? (/^\d+$/.test(cm[1]) ? Number(cm[1]) : UNIT_WORDS[cm[1]] ?? null) : null;
  let shekel = false;
  let best: number | null = null;
  // Numbers with thousands separators (« 1 100 », « 1.100 », « 1,100 », « 2 000 ») or plain digits.
  const re = /(\d{1,3}(?:[ .,  ]\d{3})+|\d+)/g;
  for (let m = re.exec(q); m; m = re.exec(q)) {
    const value = Number(m[1].replace(/[ .,  ]/g, ""));
    if (!Number.isFinite(value)) continue;
    const after = q.slice(m.index + m[1].length);
    const before = q.slice(0, m.index);
    if (UNIT_AFTER.test(after)) continue; // « 2 tasses », « 18 grammes », « 6 personnes », « 18h », « 18 h 30 »
    if (value >= 1900 && value <= 2099 && YEAR_BEFORE.test(before)) continue; // « en 2019 », « depuis 2015 »
    if (/\d\s*(?:h|:)\s*$/.test(before)) continue; // the minutes of « 18h30 », « 18 h 30 », « 18:30 »
    if (SHEKEL_NEAR.test(after) || /₪\s*$/.test(before)) {
      shekel = true;
      continue;
    }
    const currency = CURRENCY_NEAR.test(after) || CURRENCY_BEFORE.test(before);
    // Without a currency, a number under 20 is a count (« on est 3 au bureau »), never a budget.
    if (!currency && value < 20) continue;
    best = best === null ? value : Math.max(best, value);
  }
  if (best === null && !shekel) {
    const w = wordAmount(q);
    if (w !== null) {
      if (SHEKEL_WORD.test(q)) shekel = true;
      else best = w;
    }
  }
  return { budget: best, shekel, cups };
}

/** The caller's budget in euros, or null (none, or said in shekels). */
export function parseBudget(raw: string): number | null {
  return parseAmounts(raw).budget;
}

const NEED_MATCH: Record<Need, RegExp> = {
  beginner: /debut|debutant|simple|facile|premiere machine|beginner|easy|first machine|new to|מתחיל|פשוט|קל/,
  espresso: /espresso|expresso|ristretto|אספרסו/,
  milk: /cappuccino|latte|lait|flat white|milk|froth|קפוצ'?ינו|לאטה|חלב/,
  beans: /grains?\b|en grain|beans?|whole bean|פולים/,
  capsules: /capsules?|dosettes?|pods?|קפסולות|קפסולה/,
  small: /petite cuisine|peu de place|petit espace|compact|small kitchen|little space|small space|מטבח קטן|מקום קטן|קומפקטי/,
  office: /bureau|equipe|collegues|office|team|colleagues|משרד|צוות|עובדים/,
  pro: /restaurant|\bpro\b|professionnel|commerce|ouvr\w* un cafe|ouvrir un cafe|notre cafe|mon cafe\b|\bbar\b|coffee shop|open(ing)? a cafe|our cafe|cafe owner|professional|business|בית קפה|מסעדה|מקצועי|עסק/,
  filter: /filtre|cafe long|cafe americain|filter|drip|americano|פילטר|קפה ארוך/,
};

export type Intent =
  | { kind: "greeting" }
  | { kind: "compare"; a: Machine; b: Machine }
  | { kind: "named"; machine: Machine; cups: number | null }
  | { kind: "recipe" }
  | { kind: "barista"; topic: BaristaTopic }
  | { kind: "shekel"; needs: Need[] }
  | { kind: "advise"; budget: number | null; needs: Need[]; cups: number | null; extreme?: "cheapest" | "best" }
  | { kind: "unknown" };

// Checked in this order: the specific topics before the broad ones (milk before the water temperature).
const TOPIC_ORDER: readonly BaristaTopic[] = ["milk", "crema", "styles", "varieties", "descaling", "cleaning", "dose", "time", "grinder", "grind", "beans", "temperature"];

const CHEAPEST = /moins cher|le moins|pas cher|cheapest|least expensive|cheap|הכי זול|זול/;
const BEST = /la meilleure|le meilleur|haut de gamme|le top|the best|best one|top of the range|הכי טוב|הטובה ביותר/;
const PURCHASE = /acheter|commander|passer commande|reserver|livraison|buy|order|purchase|deliver|לקנות|להזמין|משלוח/;

export function parseIntent(raw: string): Intent {
  const q = normalize(raw);
  if (!q) return { kind: "greeting" };
  const { budget, shekel, cups } = parseAmounts(raw);
  const named = MACHINES.filter((m) => m.alias.test(q));
  if (named.length >= 2) return { kind: "compare", a: named[0], b: named[1] };
  if (named.length === 1) return { kind: "named", machine: named[0], cups };
  const needs = (Object.keys(NEED_MATCH) as Need[]).filter((n) => NEED_MATCH[n].test(q));
  if (shekel) return { kind: "shekel", needs };
  if (budget === null && RECIPE_MATCH.test(q)) return { kind: "recipe" };
  if (budget === null) for (const topic of TOPIC_ORDER) if (BARISTA[topic].match.test(q)) return { kind: "barista", topic };
  const extreme = CHEAPEST.test(q) ? "cheapest" : BEST.test(q) ? "best" : undefined;
  if (budget !== null || needs.length || extreme || cups !== null) return { kind: "advise", budget, needs, cups, ...(extreme ? { extreme } : {}) };
  return { kind: "unknown" };
}

// ── Speaking ──────────────────────────────────────────────────────────────────────────────────────────────
/** A price as the voice should say it: plain digits + the currency word (no « € », no separator, no « ~ »). */
export function spokenPrice(euros: number, l: CoffeeLanguage): string {
  return l === "he" ? `${euros} אירו` : `${euros} euros`;
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

function pick(m: Machine, l: CoffeeLanguage): string {
  return l === "fr" ? `${m.name.fr} à ${spokenPrice(m.price, l)}` : l === "en" ? `${m.name.en} at ${spokenPrice(m.price, l)}` : `${m.name.he} ב-${spokenPrice(m.price, l)}`;
}

/** Why this machine, for what the caller asked: the first stated need it has a reason for, else its spoken advice. */
function reason(m: Machine, needs: readonly Need[], l: CoffeeLanguage): string {
  for (const n of needs) if (m.why[n]) return m.why[n]![l];
  // Hebrew: the advice's adjective (« מושלמת », « אידיאלית ») agrees with « מכונה », never with the name (some are
  // masculine: « הדוד הכפול », « הפילטר העדין »).
  return l === "he" ? `מכונה ${m.suits.he}` : m.suits[l];
}

/** What the caller already told us, and the follow-up that is still worth asking (never one they just answered). */
type Known = { budget: boolean; drink: boolean; cups: boolean; pro: boolean };
export function nextQuestion(k: Known, order: readonly NextKey[] = ["budget", "drink", "cups"]): NextKey {
  for (const key of order) {
    if (key === "budget" && !k.budget) return "budget";
    if ((key === "drink" || key === "drinkOften") && !k.drink) return key;
    if ((key === "cups" || key === "servings") && !k.cups) return k.pro ? "servings" : "cups";
  }
  return "more";
}
const knownOf = (needs: readonly Need[], budget: number | null, cups: number | null, picked: Machine[]): Known => ({
  budget: budget !== null,
  drink: needs.some((n) => n === "milk" || n === "espresso" || n === "filter"),
  cups: cups !== null,
  pro: picked.some((m) => m.needs.includes("pro")) || needs.includes("pro"),
});

function sheet(m: Machine, l: CoffeeLanguage): string {
  const [a, b, c] = m.facts;
  if (l === "fr") return `${cap(m.name.fr)}, à ${spokenPrice(m.price, l)}, est ${m.kind.fr} : ${m.suits.fr}. ${cap(a.fr)}, ${b.fr}, et ${c.fr}.`;
  if (l === "en") return `${cap(m.name.en)}, at ${spokenPrice(m.price, l)}, is ${m.kind.en}: ${m.suits.en}. ${cap(a.en)}, ${b.en}, and ${c.en}.`;
  return `${m.name.he}, ב-${spokenPrice(m.price, l)}: ${m.kind.he}, ${m.suits.he}. ${a.he}, ${b.he}, ו${c.he}.`;
}

function compare(a: Machine, b: Machine, l: CoffeeLanguage): string {
  const one = (m: Machine) => (l === "fr" ? `${cap(m.name.fr)}, à ${spokenPrice(m.price, l)}, ${m.inWord.fr}.` : l === "en" ? `${cap(m.name.en)}, at ${spokenPrice(m.price, l)}, ${m.inWord.en}.` : `${m.name.he}, ב-${spokenPrice(m.price, l)}: ${m.inWord.he}.`);
  const ask = l === "fr" ? `Vous préférez ${a.prefer.fr}, ou ${b.prefer.fr} ?` : l === "en" ? `Do you prefer ${a.prefer.en}, or ${b.prefer.en}?` : `מה אתם מעדיפים: ${a.prefer.he}, או ${b.prefer.he}?`;
  return `${one(a)} ${one(b)} ${ask}`;
}

function advise(budget: number | null, needs: Need[], cups: number | null, extreme: "cheapest" | "best" | undefined, l: CoffeeLanguage): string {
  const forPro = needs.includes("pro");
  const fits = MACHINES.filter((m) => needs.every((n) => m.needs.includes(n)) && (forPro || !m.needs.includes("pro")));
  const pool = fits.length ? fits : MACHINES.filter((m) => forPro || !m.needs.includes("pro"));
  const ask = (picked: Machine[], order?: readonly NextKey[]) => {
    const k = knownOf(needs, budget, cups, picked);
    // A café machine proposed: how many coffees they serve matters first (VP 21/12).
    return NEXT[nextQuestion(k, k.pro ? ["servings", "budget", "drink"] : order)][l];
  };
  if (extreme === "cheapest" && budget === null) {
    const m = pool[0];
    const s1 = l === "fr" ? `La moins chère, c'est ${pick(m, l)} : ${reason(m, needs, l)}.` : l === "en" ? `The cheapest is ${pick(m, l)}: ${reason(m, needs, l)}.` : `המכונה הכי זולה היא ${pick(m, l)}: ${reason(m, needs, l)}.`;
    return `${s1} ${ask([m], ["drinkOften", "cups"])}`;
  }
  if (extreme === "best" && budget === null) {
    const home = [...pool].filter((m) => !m.needs.includes("pro")).pop() ?? pool[pool.length - 1];
    const s1 = l === "fr" ? `Pour la maison, le haut de gamme, c'est ${pick(home, l)} : ${reason(home, needs, l)}.` : l === "en" ? `For home, the top of the range is ${pick(home, l)}: ${reason(home, needs, l)}.` : `לבית, הדגם הכי מתקדם הוא ${pick(home, l)}: ${reason(home, needs, l)}.`;
    return `${s1} ${ask([home])}`;
  }
  if (budget === null) {
    // A need, no budget: the entry point that fits, then the next tier.
    const [a, b] = pool;
    const s1 = l === "fr" ? `Je vous conseille ${pick(a, l)} : ${reason(a, needs, l)}.` : l === "en" ? `I'd suggest ${pick(a, l)}: ${reason(a, needs, l)}.` : `אני ממליצה על ${pick(a, l)}: ${reason(a, needs, l)}.`;
    const s2 = b ? (l === "fr" ? `Pour aller plus loin, il y a ${pick(b, l)}.` : l === "en" ? `To go further, there's ${pick(b, l)}.` : `אם רוצים משהו מתקדם יותר, יש את ${pick(b, l)}.`) : "";
    return [s1, s2, ask(b ? [a, b] : [a])].filter(Boolean).join(" ");
  }
  const under = pool.filter((m) => m.price <= budget);
  const up = pool.find((m) => m.price > budget);
  const lead = l === "fr" ? `Avec ${spokenPrice(budget, l)},` : l === "en" ? `With ${spokenPrice(budget, l)},` : `עם ${spokenPrice(budget, l)},`;
  if (!under.length) {
    const m = pool[0];
    const s1 = l === "fr" ? `${lead} c'est un peu juste pour une machine ; la plus abordable qui vous irait est ${pick(m, l)}.` : l === "en" ? `${lead} that's a little tight for a machine; the most affordable one that would suit you is ${pick(m, l)}.` : `${lead} זה קצת צמוד בשביל מכונה; המכונה הכי משתלמת שתתאים לכם היא ${pick(m, l)}.`;
    return `${s1} ${ask([m])}`;
  }
  const best = under[under.length - 1];
  const why = reason(best, needs, l);
  const s1 = best.price === budget
    ? l === "fr" ? `${lead} ${best.name.fr} tombe pile : ${why}.` : l === "en" ? `${lead} ${best.name.en} fits exactly: ${why}.` : `${lead} ${best.name.he} בדיוק בתקציב: ${why}.`
    : l === "fr" ? `${lead} je vous conseille ${pick(best, l)} : ${why}.` : l === "en" ? `${lead} I'd suggest ${pick(best, l)}: ${why}.` : `${lead} אני ממליצה על ${pick(best, l)}: ${why}.`;
  const s2 = up
    ? l === "fr" ? `Si vous pouvez monter un peu, ${pick(up, l)} va plus loin.` : l === "en" ? `If you can stretch a little, ${pick(up, l)} goes further.` : `אם אפשר להוסיף קצת, שווה להסתכל על ${pick(up, l)}.`
    : "";
  return [s1, s2, ask([best])].filter(Boolean).join(" ");
}

/** French typography: a narrow no-break space before « ? ! : ; » (never a « ? » alone on a line in a bubble). */
export function frenchSpacing(s: string): string {
  return s.replace(/ ([?!:;])/g, " $1");
}

/** The answer to one turn: at most one short human touch, then 1–3 spoken sentences ending with a question. Pure. */
export function coffeeAnswer(question: string, l: CoffeeLanguage): string {
  const a = answerOf(question, l);
  return l === "fr" ? frenchSpacing(a) : a;
}

function answerOf(question: string, l: CoffeeLanguage): string {
  const q = normalize(question);
  const intent = parseIntent(question);
  const buying = PURCHASE.test(q);
  const opener = (kind: keyof typeof OPENERS) => {
    const list = OPENERS[kind];
    return list[hash(q) % list.length][l];
  };
  const firstWord = (t: string) => normalize(t).split(/[\s,!.?:]/)[0];
  const say = (touch: string, body: string) => {
    // A touch that starts like the answer (« Avec plaisir ! Avec 600 euros… ») is dropped, never doubled.
    const t = buying ? EXAMPLE_LINE[l] : touch && firstWord(touch) === firstWord(body) ? "" : touch;
    return [t, body].filter(Boolean).join(" ");
  };
  switch (intent.kind) {
    case "greeting":
      return GREETING[l];
    case "named": {
      const m = intent.machine;
      const k = knownOf([], null, intent.cups, [m]);
      return say(opener("named"), `${sheet(m, l)} ${NEXT[nextQuestion({ ...k, budget: true }, ["cups", "drink"])][l]}`);
    }
    case "compare":
      return say(opener("question"), compare(intent.a, intent.b, l));
    case "recipe":
      return say(opener("question"), RECIPE[l]);
    case "barista":
      return say(opener("question"), BARISTA[intent.topic].answer[l]);
    case "shekel":
      return say("", SHEKEL_REPLY[l]);
    case "advise":
      return say(opener(intent.needs.includes("milk") ? "milk" : "advise"), advise(intent.budget, intent.needs, intent.cups, intent.extreme, l));
    default:
      return say("", UNKNOWN[l]);
  }
}
