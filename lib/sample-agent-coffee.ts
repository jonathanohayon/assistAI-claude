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
  /** What it is, short (after the name: « la Moka, une cafetière italienne »). */
  kind: L10n;
  /** Who it suits, as a clause. */
  suits: L10n;
  /** 3–4 true-to-life facts, each a short clause. */
  facts: L10n[];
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
    kind: { fr: "une cafetière italienne sur le feu", en: "a stovetop pot", he: "פינג'אן איטלקי שמניחים על הכיריים" },
    suits: { fr: "elle convient à un petit budget ou une petite cuisine", en: "it suits a small budget or a small kitchen", he: "היא מתאימה לתקציב קטן או למטבח קטן" },
    facts: [
      { fr: "elle fonctionne sans électricité", en: "it needs no electricity", he: "היא לא צריכה חשמל" },
      { fr: "elle fait un café corsé, mais sans la pression d'un vrai espresso", en: "it makes a strong coffee, but without true espresso pressure", he: "היא מכינה קפה חזק, אבל בלי הלחץ של אספרסו אמיתי" },
      { fr: "elle prépare trois à six tasses d'un coup", en: "it makes three to six cups at a time", he: "היא מכינה שלוש עד שש כוסות בבת אחת" },
    ],
    needs: ["beginner", "small"],
    alias: /\bmoka\b|מוקה/,
  },
  {
    id: "capsule",
    price: 90,
    name: { fr: "la Capsule Compacte", en: "the Compact Capsule", he: "הקפסולה הקומפקטית" },
    kind: { fr: "une machine à capsules", en: "a capsule machine", he: "מכונת קפסולות" },
    suits: { fr: "elle convient à qui veut un café en un geste, sans réglage", en: "it suits anyone who wants coffee at one touch, no settings", he: "היא מתאימה למי שרוצה קפה בלחיצה אחת, בלי כיוונים" },
    facts: [
      { fr: "elle chauffe en moins d'une minute", en: "it heats up in under a minute", he: "היא מתחממת בפחות מדקה" },
      { fr: "elle tient sur un coin de plan de travail", en: "it fits on a corner of the counter", he: "היא נכנסת לפינה של משטח העבודה" },
      { fr: "chaque tasse coûte plus cher qu'avec des grains", en: "each cup costs more than with beans", he: "כל כוס יוצאת יקרה יותר מאשר עם פולים" },
    ],
    needs: ["beginner", "capsules", "small"],
    alias: /\bcapsule compacte\b|\bcompact capsule\b|הקפסולה הקומפקטית|קפסולה קומפקטית/,
  },
  {
    id: "filtre",
    price: 120,
    name: { fr: "la Filtre Douce", en: "the Gentle Filter", he: "הפילטר העדין" },
    kind: { fr: "une cafetière filtre", en: "a drip filter machine", he: "מכונת קפה פילטר" },
    suits: { fr: "elle convient aux grandes tablées et aux bureaux qui aiment le café long", en: "it suits big tables and offices that like long coffee", he: "היא מתאימה לשולחנות גדולים ולמשרדים שאוהבים קפה ארוך" },
    facts: [
      { fr: "elle fait jusqu'à dix tasses d'un coup", en: "it makes up to ten cups at once", he: "היא מכינה עד עשר כוסות בבת אחת" },
      { fr: "une plaque garde le café au chaud", en: "a hot plate keeps the coffee warm", he: "פלטה שומרת את הקפה חם" },
      { fr: "elle demande une mouture moyenne", en: "it wants a medium grind", he: "היא צריכה טחינה בינונית" },
    ],
    needs: ["filter", "office", "beginner"],
    alias: /\bfiltre douce\b|\bgentle filter\b|הפילטר העדין|פילטר עדין/,
  },
  {
    id: "espresso-depart",
    price: 180,
    name: { fr: "l'Espresso Départ", en: "the Starter Espresso", he: "אספרסו ההתחלה" },
    kind: { fr: "une machine expresso d'entrée de gamme", en: "an entry-level espresso machine", he: "מכונת אספרסו בסיסית" },
    suits: { fr: "elle convient pour apprendre l'espresso à la maison", en: "it suits learning espresso at home", he: "היא מתאימה ללמוד להכין אספרסו בבית" },
    facts: [
      { fr: "sa pompe monte à 15 bars", en: "its pump reaches 15 bar", he: "המשאבה שלה מגיעה ל-15 בר" },
      { fr: "un thermobloc la chauffe vite", en: "a thermoblock heats it quickly", he: "תרמובלוק מחמם אותה מהר" },
      { fr: "sa petite buse fait mousser le lait, sans plus", en: "its small wand froths milk, nothing more", he: "המקציף הקטן שלה מקציף חלב, לא יותר" },
    ],
    needs: ["beginner", "espresso"],
    alias: /\bespresso depart\b|\bexpresso depart\b|\bstarter espresso\b|אספרסו ההתחלה/,
  },
  {
    id: "espresso-vapeur",
    price: 320,
    name: { fr: "l'Espresso Vapeur", en: "the Steam Espresso", he: "אספרסו הקיטור" },
    kind: { fr: "une machine expresso avec une vraie buse vapeur", en: "an espresso machine with a real steam wand", he: "מכונת אספרסו עם מקציף קיטור אמיתי" },
    suits: { fr: "elle convient à qui veut apprendre les cappuccinos", en: "it suits anyone learning cappuccinos", he: "היא מתאימה למי שרוצה ללמוד להכין קפוצ'ינו" },
    facts: [
      { fr: "sa buse vapeur fait une vraie microfoam", en: "its steam wand makes true microfoam", he: "המקציף שלה יוצר מיקרופום אמיתי" },
      { fr: "son porte-filtre est celui des machines pros, en taille réduite", en: "its portafilter is a smaller version of the pro kind", he: "הפורטפילטר שלה הוא גרסה קטנה של המקצועי" },
      { fr: "elle prépare deux espressos à la fois", en: "it makes two espressos at once", he: "היא מכינה שני אספרסו בבת אחת" },
    ],
    needs: ["espresso", "milk"],
    alias: /\bespresso vapeur\b|\bexpresso vapeur\b|\bsteam espresso\b|אספרסו הקיטור/,
  },
  {
    id: "auto-grain",
    price: 450,
    name: { fr: "l'Automatique Grain", en: "the Bean Automatic", he: "האוטומטית לפולים" },
    kind: { fr: "une machine automatique avec broyeur", en: "a bean-to-cup machine with a grinder", he: "מכונה אוטומטית עם מטחנה" },
    suits: { fr: "elle convient à qui veut le goût du grain frais sans rien régler", en: "it suits anyone who wants fresh-bean taste with no fuss", he: "היא מתאימה למי שרוצה טעם של פולים טריים בלי להתעסק" },
    facts: [
      { fr: "elle moud les grains juste avant chaque tasse", en: "it grinds the beans just before each cup", he: "היא טוחנת את הפולים רגע לפני כל כוס" },
      { fr: "un bouton suffit pour un espresso ou un café long", en: "one button makes an espresso or a long coffee", he: "כפתור אחד מכין אספרסו או קפה ארוך" },
      { fr: "elle a une buse vapeur simple pour le lait", en: "it has a simple steam wand for milk", he: "יש לה מקציף קיטור פשוט לחלב" },
    ],
    needs: ["beginner", "beans", "espresso"],
    alias: /\bautomatique grain\b|\bbean automatic\b|האוטומטית לפולים/,
  },
  {
    id: "auto-lait",
    price: 750,
    name: { fr: "l'Automatique Lait", en: "the Milk Automatic", he: "האוטומטית לחלב" },
    kind: { fr: "une machine automatique qui fait aussi le lait", en: "a bean-to-cup machine that does the milk too", he: "מכונה אוטומטית שמכינה גם את החלב" },
    suits: { fr: "elle convient aux amateurs de cappuccinos qui veulent tout en un bouton", en: "it suits cappuccino lovers who want it all at one touch", he: "היא מתאימה לאוהבי קפוצ'ינו שרוצים הכול בלחיצה אחת" },
    facts: [
      { fr: "elle fait un cappuccino ou un latte en un bouton", en: "it makes a cappuccino or a latte at one touch", he: "היא מכינה קפוצ'ינו או לאטה בלחיצה אחת" },
      { fr: "elle moud les grains à chaque tasse", en: "it grinds the beans for every cup", he: "היא טוחנת פולים לכל כוס" },
      { fr: "son circuit de lait se rince tout seul après usage", en: "its milk circuit rinses itself after use", he: "מערכת החלב שלה נשטפת לבד אחרי שימוש" },
    ],
    needs: ["milk", "beans", "beginner", "office"],
    alias: /\bautomatique lait\b|\bmilk automatic\b|האוטומטית לחלב/,
  },
  {
    id: "expresso-moulin",
    price: 1100,
    name: { fr: "l'Expresso Moulin", en: "the Grinder Espresso", he: "אספרסו המטחנה" },
    kind: { fr: "une machine expresso avec moulin intégré", en: "an espresso machine with a built-in grinder", he: "מכונת אספרסו עם מטחנה מובנית" },
    suits: { fr: "elle convient à qui veut faire comme au café, à la maison", en: "it suits anyone who wants café-style espresso at home", he: "היא מתאימה למי שרוצה אספרסו כמו בבית קפה, בבית" },
    facts: [
      { fr: "son moulin intégré règle la mouture finement", en: "its built-in grinder adjusts the grind finely", he: "המטחנה המובנית שלה מכוונת את הטחינה בדיוק" },
      { fr: "sa buse vapeur est assez puissante pour le latte art", en: "its steam wand is strong enough for latte art", he: "המקציף שלה חזק מספיק לציורי חלב" },
      { fr: "un manomètre montre la pression pendant l'extraction", en: "a gauge shows the pressure during extraction", he: "מד לחץ מראה את הלחץ בזמן החליטה" },
    ],
    needs: ["espresso", "milk", "beans"],
    alias: /\bexpresso moulin\b|\bespresso moulin\b|\bgrinder espresso\b|אספרסו המטחנה/,
  },
  {
    id: "double-chaudiere",
    price: 2200,
    name: { fr: "la Double Chaudière", en: "the Dual Boiler", he: "הדוד הכפול" },
    kind: { fr: "une machine expresso à double chaudière", en: "a dual-boiler espresso machine", he: "מכונת אספרסו עם שני דודים" },
    suits: { fr: "elle convient aux passionnés exigeants", en: "it suits demanding enthusiasts", he: "היא מתאימה לחובבים תובעניים" },
    facts: [
      { fr: "une chaudière pour le café, une pour la vapeur", en: "one boiler for coffee, one for steam", he: "דוד אחד לקפה ודוד אחד לקיטור" },
      { fr: "on fait l'espresso et on mousse le lait en même temps", en: "you pull a shot and steam milk at the same time", he: "אפשר להכין אספרסו ולהקציף חלב באותו זמן" },
      { fr: "la température de l'eau se règle au degré près", en: "the water temperature is set to the degree", he: "טמפרטורת המים מתכווננת ברמת המעלה" },
    ],
    needs: ["espresso", "milk"],
    alias: /\bdouble chaudiere\b|\bdual boiler\b|הדוד הכפול/,
  },
  {
    id: "pro-deux-groupes",
    price: 6900,
    name: { fr: "la Pro Deux Groupes", en: "the Pro Two-Group", he: "המקצועית עם שני ראשים" },
    kind: { fr: "une machine professionnelle à deux groupes", en: "a professional two-group machine", he: "מכונה מקצועית עם שני ראשי חליטה" },
    suits: { fr: "elle convient à un café ou un restaurant", en: "it suits a café or a restaurant", he: "היא מתאימה לבית קפה או למסעדה" },
    facts: [
      { fr: "elle sert des centaines de tasses par jour", en: "it serves hundreds of cups a day", he: "היא מגישה מאות כוסות ביום" },
      { fr: "deux baristas peuvent y travailler en même temps", en: "two baristas can work on it at once", he: "שני בריסטות יכולים לעבוד עליה בו זמנית" },
      { fr: "elle se branche sur une arrivée d'eau", en: "it connects to a water line", he: "היא מתחברת לקו מים" },
    ],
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
      en: "Steam milk to about 60 to 65 degrees: hotter, it loses its sweetness. Let a little air in at the start, then spin the milk for a fine, glossy microfoam. Do you prefer cappuccino or latte?",
      he: "את החלב מחממים לבערך 60 עד 65 מעלות: יותר מזה הוא מאבד את המתיקות. מכניסים מעט אוויר בהתחלה, ואז מסובבים את החלב לקצף דק ומבריק. אתם מעדיפים קפוצ'ינו או לאטה?",
    },
    match: /mousser le lait|mousse de lait|faire mousser|chauffer le lait|lait chaud|microfoam|froth|steam(ing)? milk|latte art|להקציף חלב|קצף חלב|לחמם חלב/,
  },
  beans: {
    answer: {
      fr: "Le grain est meilleur dans le mois qui suit la torréfaction, alors regardez la date sur le paquet. Gardez-le dans une boîte hermétique, à l'abri de la lumière et de la chaleur, pas au réfrigérateur. Vous achetez votre café en grains ou déjà moulu ?",
      en: "Beans are at their best within about a month of roasting, so check the date on the bag. Keep them in an airtight tin, away from light and heat, not in the fridge. Do you buy whole beans or pre-ground?",
      he: "פולים הכי טובים בערך בחודש שאחרי הקלייה, אז כדאי לבדוק את התאריך על השקית. שומרים אותם בקופסה אטומה, הרחק מאור וחום, לא במקרר. אתם קונים פולים שלמים או קפה טחון?",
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
const RECIPE: L10n = {
  fr: "Pour un bon espresso : 18 grammes de café fraîchement moulu, 36 grammes dans la tasse, en 25 à 30 secondes, avec une eau entre 90 et 96 degrés. Ajustez la mouture si ça coule trop vite ou trop lentement. Vous avez déjà une machine expresso ?",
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
const NEXT: Record<"budget" | "milk" | "cups" | "which", L10n> = {
  budget: { fr: "Quel budget aviez-vous en tête ?", en: "What budget did you have in mind?", he: "איזה תקציב חשבתם עליו?" },
  milk: { fr: "Vous buvez plutôt des espressos ou des boissons au lait ?", en: "Do you mostly drink espresso or milk drinks?", he: "אתם שותים בעיקר אספרסו או משקאות עם חלב?" },
  cups: { fr: "Combien de tasses buvez-vous par jour ?", en: "How many cups do you drink a day?", he: "כמה כוסות אתם שותים ביום?" },
  which: { fr: "Laquelle correspond le mieux à votre usage ?", en: "Which one fits your use best?", he: "איזו מהן מתאימה לכם יותר?" },
};

// ── Parsing the caller's words ───────────────────────────────────────────────────────────────────────────
/** Lower case, accents stripped (fr), apostrophes unified; Hebrew untouched. */
export function normalize(q: string): string {
  return q.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[’`]/g, "'").replace(/[״”]/g, '"').replace(/\s+/g, " ").trim();
}

// Units that make a number a COUNT, not a budget (cups, grams, people, seconds, bar, degrees, kilos, litres…).
const UNIT_AFTER = /^\s*(?:(?:a|et|to|and|or|ou|-|–|עד|ל-?)\s*\d+\s*)?(tasses?|cups?|grammes?|grams?|g\b|kg|kilos?|personnes?|people|persons?|employes?|employees?|salaries?|seconds?|secondes?|s\b|bars?\b|degres?|degrees?|°|litres?|liters?|ml|cl|cafes?\b|coffees?\b|jours?|days?|kg|כוסות|כוס|גרם|ק"ג|אנשים|עובדים|שניות|בר|מעלות|ליטר|קפה|ימים)/;
const CURRENCY_NEAR = /^\s*(€|euros?|eur\b|e\b|ש"?ח|₪|שקלים|שקל|אירו|יורו|dollars?|\$)/;
const CURRENCY_BEFORE = /(€|\$|₪)\s*$/;
const BUDGET_WORD = /budget|j'ai|je peux mettre|jusqu'a|moins de|max(imum)?|a peu pres|environ|autour de|i have|up to|under|around|about|spend|afford|תקציב|יש לי|עד|בסביבות|בערך/;
const WORD_THOUSAND: Array<[RegExp, number]> = [
  [/\b(deux|two)\s+(mille|thousand)\b|אלפיים/, 2000],
  [/\b(trois|three)\s+(mille|thousand)\b|שלושת אלפים/, 3000],
  [/\b(cinq|five)\s+(mille|thousand)\b|חמשת אלפים/, 5000],
  [/\bmille\b|\bthousand\b|\bone thousand\b|(^|\s)אלף(\s|$)/, 1000],
];

/** The caller's budget in euros (a shekel / dollar amount read as a number), or null when no amount is a budget. */
export function parseBudget(raw: string): number | null {
  const q = normalize(raw);
  // Numbers with thousands separators (« 1 100 », « 1.100 », « 1,100 », « 2 000 ») or plain digits.
  const re = /(\d{1,3}(?:[ .,  ]\d{3})+|\d+)/g;
  let best: number | null = null;
  for (let m = re.exec(q); m; m = re.exec(q)) {
    const value = Number(m[1].replace(/[ .,  ]/g, ""));
    if (!Number.isFinite(value)) continue;
    const after = q.slice(m.index + m[1].length);
    const before = q.slice(0, m.index);
    if (UNIT_AFTER.test(after)) continue; // « 2 tasses », « 18 grammes », « 6 personnes »: a count
    const currency = CURRENCY_NEAR.test(after) || CURRENCY_BEFORE.test(before);
    const keyword = BUDGET_WORD.test(q);
    // A bare number is a budget only when it can plausibly be one (≥ 20) and nothing names it a count.
    if (currency || keyword || value >= 20) best = best === null ? value : Math.max(best, value);
  }
  if (best !== null) return best;
  for (const [w, value] of WORD_THOUSAND) if (w.test(q)) return value;
  return null;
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
  | { kind: "named"; machine: Machine }
  | { kind: "recipe" }
  | { kind: "barista"; topic: BaristaTopic }
  | { kind: "advise"; budget: number | null; needs: Need[]; extreme?: "cheapest" | "best" }
  | { kind: "unknown" };

// Checked in this order: the specific topics before the broad ones (milk before the water temperature).
const TOPIC_ORDER: readonly BaristaTopic[] = ["milk", "crema", "styles", "varieties", "descaling", "cleaning", "dose", "time", "grinder", "grind", "beans", "temperature"];

const CHEAPEST = /moins cher|le moins|pas cher|cheapest|least expensive|cheap|הכי זול|זול/;
const BEST = /la meilleure|le meilleur|haut de gamme|le top|the best|best one|top of the range|הכי טוב|הטובה ביותר/;
const PURCHASE = /acheter|commander|passer commande|reserver|livraison|buy|order|purchase|deliver|לקנות|להזמין|משלוח/;

export function parseIntent(raw: string): Intent {
  const q = normalize(raw);
  if (!q) return { kind: "greeting" };
  const named = MACHINES.filter((m) => m.alias.test(q));
  if (named.length >= 2) return { kind: "compare", a: named[0], b: named[1] };
  if (named.length === 1) return { kind: "named", machine: named[0] };
  const budget = parseBudget(raw);
  if (budget === null && RECIPE_MATCH.test(q)) return { kind: "recipe" };
  if (budget === null) for (const topic of TOPIC_ORDER) if (BARISTA[topic].match.test(q)) return { kind: "barista", topic };
  const needs = (Object.keys(NEED_MATCH) as Need[]).filter((n) => NEED_MATCH[n].test(q));
  const extreme = CHEAPEST.test(q) ? "cheapest" : BEST.test(q) ? "best" : undefined;
  if (budget !== null || needs.length || extreme) return { kind: "advise", budget, needs, ...(extreme ? { extreme } : {}) };
  return { kind: "unknown" };
}

// ── Speaking ──────────────────────────────────────────────────────────────────────────────────────────────
/** A price as the voice should say it: plain digits + the currency word (no « € », no separator, no « ~ »). */
export function spokenPrice(euros: number, l: CoffeeLanguage): string {
  return l === "he" ? `${euros} אירו` : `${euros} euros`;
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function sheet(m: Machine, l: CoffeeLanguage): string {
  // « La Double Chaudière, à 2200 euros, est une machine expresso à double chaudière : une chaudière pour le café… »
  const at = l === "fr" ? `${cap(m.name.fr)}, à ${spokenPrice(m.price, l)}, est ${m.kind.fr}.` : l === "en" ? `${cap(m.name.en)}, at ${spokenPrice(m.price, l)}, is ${m.kind.en}.` : `${m.name.he}, ב-${spokenPrice(m.price, l)}, היא ${m.kind.he}.`;
  const facts = l === "fr" ? `${cap(m.facts[0].fr)}, et ${m.facts[1].fr}.` : l === "en" ? `${cap(m.facts[0].en)}, and ${m.facts[1].en}.` : `${m.facts[0].he}, ו${m.facts[1].he}.`;
  return `${at} ${facts}`;
}

function pick(m: Machine, l: CoffeeLanguage): string {
  return l === "fr" ? `${m.name.fr} à ${spokenPrice(m.price, l)}` : l === "en" ? `${m.name.en} at ${spokenPrice(m.price, l)}` : `${m.name.he} ב-${spokenPrice(m.price, l)}`;
}

function nextFor(needs: Need[], budget: number | null): keyof typeof NEXT {
  if (budget === null) return "budget";
  if (!needs.includes("milk") && !needs.includes("espresso")) return "milk";
  return "cups";
}

function advise(budget: number | null, needs: Need[], extreme: "cheapest" | "best" | undefined, l: CoffeeLanguage, shekel = false): string {
  const forPro = needs.includes("pro");
  const fits = MACHINES.filter((m) => needs.every((n) => m.needs.includes(n)) && (forPro || !m.needs.includes("pro")));
  const pool = fits.length ? fits : MACHINES.filter((m) => forPro || !m.needs.includes("pro"));
  if (extreme === "cheapest" && budget === null) {
    const m = pool[0];
    const s1 = l === "fr" ? `La moins chère, c'est ${pick(m, l)} : ${m.suits.fr}.` : l === "en" ? `The cheapest is ${pick(m, l)}: ${m.suits.en}.` : `הכי זולה היא ${pick(m, l)}: ${m.suits.he}.`;
    return `${s1} ${NEXT[nextFor(needs, budget)][l]}`;
  }
  if (extreme === "best" && budget === null) {
    const home = [...pool].filter((m) => !m.needs.includes("pro")).pop() ?? pool[pool.length - 1];
    const s1 = l === "fr" ? `Pour la maison, le haut de gamme, c'est ${pick(home, l)} : ${home.suits.fr}.` : l === "en" ? `For home, the top of the range is ${pick(home, l)}: ${home.suits.en}.` : `לבית, הדגם הכי מתקדם הוא ${pick(home, l)}: ${home.suits.he}.`;
    return `${s1} ${NEXT.budget[l]}`;
  }
  if (budget === null) {
    // A need, no budget: the entry point that fits, then the next tier.
    const [a, b] = pool;
    const s1 = l === "fr" ? `Je vous conseille ${pick(a, l)} : ${a.suits.fr}.` : l === "en" ? `I'd suggest ${pick(a, l)}: ${a.suits.en}.` : `אני ממליצה על ${pick(a, l)}: ${a.suits.he}.`;
    const s2 = b ? (l === "fr" ? `Pour aller plus loin, il y a ${pick(b, l)}.` : l === "en" ? `To go further, there's ${pick(b, l)}.` : `כדי ללכת רחוק יותר, יש את ${pick(b, l)}.`) : "";
    return [s1, s2, NEXT.budget[l]].filter(Boolean).join(" ");
  }
  const under = pool.filter((m) => m.price <= budget);
  const up = pool.find((m) => m.price > budget);
  // Hebrew + a shekel amount: the shop is French, prices stay in euros; the number is taken as is, never converted.
  const lead = l === "fr" ? `Avec ${spokenPrice(budget, l)},` : l === "en" ? `With ${spokenPrice(budget, l)},` : shekel ? `המחירים אצלנו באירו, אז עם תקציב של ${budget},` : `עם ${spokenPrice(budget, l)},`;
  if (!under.length) {
    const m = pool[0];
    const s1 = l === "fr" ? `${lead} je n'ai rien qui convienne ici ; la moins chère qui vous irait est ${pick(m, l)}.` : l === "en" ? `${lead} I have nothing that fits here; the cheapest that would suit you is ${pick(m, l)}.` : `${lead} אין לי כאן משהו מתאים; הכי זולה שתתאים לכם היא ${pick(m, l)}.`;
    return `${s1} ${NEXT[nextFor(needs, budget)][l]}`;
  }
  const best = under[under.length - 1];
  const exact = best.price === budget;
  const s1 = exact
    ? l === "fr" ? `${lead} ${best.name.fr} tombe pile : ${best.suits.fr}.` : l === "en" ? `${lead} ${best.name.en} fits exactly: ${best.suits.en}.` : `${lead} ${best.name.he} מתאימה בדיוק: ${best.suits.he}.`
    : l === "fr" ? `${lead} je vous conseille ${pick(best, l)} : ${best.suits.fr}.` : l === "en" ? `${lead} I'd suggest ${pick(best, l)}: ${best.suits.en}.` : `${lead} אני ממליצה על ${pick(best, l)}: ${best.suits.he}.`;
  const s2 = up
    ? l === "fr" ? `Si vous pouvez monter un peu, ${pick(up, l)} va plus loin.` : l === "en" ? `If you can stretch a little, ${pick(up, l)} goes further.` : `אם אפשר להוסיף קצת, ${pick(up, l)} הולכת רחוק יותר.`
    : "";
  return [s1, s2, NEXT[nextFor(needs, budget)][l]].filter(Boolean).join(" ");
}

/** French typography: a narrow no-break space before « ? ! : ; » (never a « ? » alone on a line in a bubble). */
export function frenchSpacing(s: string): string {
  return s.replace(/ ([?!:;])/g, "\u202f$1");
}

/** The answer to one turn, in 1–3 short spoken sentences ending with a next-step question. Pure. */
export function coffeeAnswer(question: string, l: CoffeeLanguage): string {
  const a = answerOf(question, l);
  return l === "fr" ? frenchSpacing(a) : a;
}

function answerOf(question: string, l: CoffeeLanguage): string {
  const intent = parseIntent(question);
  const buying = PURCHASE.test(normalize(question));
  const withExample = (s: string) => (buying ? `${EXAMPLE_LINE[l]} ${s}` : s);
  switch (intent.kind) {
    case "greeting":
      return GREETING[l];
    case "named":
      return withExample(`${sheet(intent.machine, l)} ${NEXT.milk[l]}`);
    case "compare": {
      const { a, b } = intent;
      const one = (m: Machine) => (l === "fr" ? `${cap(pick(m, l))}, ${m.facts[0].fr}.` : l === "en" ? `${cap(pick(m, l))}: ${m.facts[0].en}.` : `${pick(m, l)}: ${m.facts[0].he}.`);
      return withExample(`${one(a)} ${one(b)} ${NEXT.which[l]}`);
    }
    case "recipe":
      return RECIPE[l];
    case "barista":
      return BARISTA[intent.topic].answer[l];
    case "advise":
      return withExample(advise(intent.budget, intent.needs, intent.extreme, l, /ש"?ח|₪|שקל/.test(normalize(question))));
    default:
      return buying ? `${EXAMPLE_LINE[l]} ${UNKNOWN[l]}` : UNKNOWN[l];
  }
}
