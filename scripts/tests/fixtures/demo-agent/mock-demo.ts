// Mock data shared by the demo agent's suites: a fictional studio's text and what a model returns for it.
import type { DemoPrepared, DemoPublished } from "../../../../lib/demo-agent/contract";

export const TEXT = [
  "Studio Mock",
  "Studio de poterie fictif. Ouvert du mardi au samedi, de 10:00 à 18:30.",
  "Cours découverte : 45 euros, 2 heures. Carte de 10 cours : 1 200 euros.",
  "Le four s'appelle Grand Brasier. L'atelier accueille 8 personnes.",
  "Téléphone : 01 23 45 67 89. Site : https://studio.example.com",
].join("\n");

const qa = (question: string, answer: string) => ({ question, answer });
/** A good reply of the prepare request. */
export const reply = () => ({
  name: "Studio Mock" as string | null,
  greeting_fr: "je joue l'accueil de Studio Mock, et je peux vous parler des cours et des horaires.",
  greeting_en: "I'm playing the front desk of Studio Mock, and I can tell you about classes and opening hours.",
  questions_fr: [
    qa("Combien coûte un cours découverte ?", "Le cours découverte est à 45 euros."),
    qa("Quels sont vos horaires ?", "Du mardi au samedi, de 10:00 à 18:30."),
    qa("Combien de personnes par atelier ?", "L'atelier accueille 8 personnes."),
    qa("Avez-vous une carte ?", "Oui, 10 cours pour 1 200 euros."),
  ],
  questions_en: [
    qa("How much is a first class?", "The first class is 45 euros."),
    qa("When are you open?", "Tuesday to Saturday, from 10:00 to 18:30."),
    qa("How many people per class?", "The studio takes 8 people."),
  ],
  names: ["Studio Mock", "Grand Brasier"],
});

export const PREPARED: DemoPrepared = {
  name: "Studio Mock",
  greeting: {
    fr: "Bonjour, je suis Tamara, une voix d'intelligence artificielle. Ceci est une démo : je joue l'accueil de Studio Mock, et je peux vous parler des cours et des horaires.",
    en: "Hello, I'm Tamara, an AI voice. This is a demo: I'm playing the front desk of Studio Mock, and I can tell you about classes and opening hours.",
  },
  questions: { fr: reply().questions_fr.slice(0, 3), en: reply().questions_en },
  names: ["Studio Mock", "Grand Brasier"],
};

export const PUBLISHED: DemoPublished = { text: TEXT, prepared: PREPARED, at: "2026-12-23T10:00:00.000Z", version: 1 };
