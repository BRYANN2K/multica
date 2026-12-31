import { describe, expect, it } from "vitest";
import { RESOURCES } from "./index";

type Tree = { [key: string]: string | Tree };

function texts(tree: Tree, path = ""): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === "string" ? [[`${path}${key}`, value] as [string, string]] : texts(value, `${path}${key}.`),
  );
}

const french = texts(RESOURCES.fr as unknown as Tree);
const english = new Map(texts(RESOURCES.en as unknown as Tree));
const withoutNames = (text: string) => text.replace(/\{\{[^}]*\}\}/g, "");

/** One thing has one name: what it is called, and what it is not. */
const WORDS: [name: string, not: RegExp, except?: RegExp][] = [
  ["tâche, or issue for one of Linear, GitHub or Jira", /\btickets?\b/i],
  // A bank card, a chart and a drawing are cards too.
  ["tâche", /\bcartes?\b/i, /sans carte|aucune carte|carte de chaleur|cartes tarifs|une même carte|^Carte( de \{\{name\}\})?$|la carte de l’usine/i],
  ["exécution", /\bruns?\b/i],
  ["automatisation", /\broutines?\b|\bautopilot/i],
  ["étiquette", /\blibellés?\b/i],
  ["notifications", /boîte de réception/i],
  ["agent principal", /\blead agent\b/i],
];

describe("French texts", () => {
  it.each(WORDS)("say %s", (_name, not, except) => {
    expect(french.filter(([, text]) => not.test(withoutNames(text)) && !except?.test(text))).toEqual([]);
  });

  it("are in French", () => {
    const sentence = /(?:\b[a-z']+\b[ ,.]+){2}[a-z']+/;
    expect(french.filter(([key, text]) => text === english.get(key) && sentence.test(withoutNames(text)))).toEqual([]);
  });
});
