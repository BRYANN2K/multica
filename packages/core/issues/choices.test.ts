import { expect, it } from "vitest";
import type { TimelineEntry } from "../types";
import { usePlanStore } from "../projects/plan-store";
import { choicesIn, DEFAULT_CHOICE_WORDS, FORMER_CHOICE_WORDS, readChoices } from "./choices";

const WORDS = "Choix, Choices";
const comment = (id: string, content: string, patch = {}) =>
  ({ id, type: "comment", actor_type: "agent", actor_id: "a", created_at: `2026-12-0${id}T00:00:00Z`, content, ...patch }) as TimelineEntry;

it("reads the section, up to the next title of its rank", () => {
  expect(choicesIn("# Report\n\n## Choix\n\n- A\n\n### Why\n\nB\n\n## Tests\n\nC", WORDS)).toBe("- A\n\n### Why\n\nB");
  expect(choicesIn("**Choices:**\n- A\n**Tests**\n- B", WORDS)).toBe("- A");
  expect(choicesIn("## Choix\n\n```\n# not a title\n```", WORDS)).toBe("```\n# not a title\n```");
});

it("is null without a section, whatever the text says of choices", () => {
  expect(choicesIn("Choix : aucun titre ici", WORDS)).toBeNull();
  expect(choicesIn("## Choix de la base\n\n- A", WORDS)).toBeNull();
  expect(choicesIn("```\n## Choix\n```", WORDS)).toBeNull();
});

it("takes the newest agent's report that declares some", () => {
  const timeline = [
    comment("1", "## Choix\n- old"),
    comment("2", "## Choix\n- new"),
    comment("3", "Done."),
    comment("4", "## Choix\n- a person", { actor_type: "member" }),
    comment("5", "## Choix\n"),
  ];
  expect(readChoices(timeline, WORDS)).toMatchObject({ commentId: "2", text: "- new" });
  expect(readChoices([comment("3", "Done.")], WORDS)).toBeNull();
});

it("knows the title the app itself gives the section, also when the earlier default was saved", () => {
  for (const title of ["Choix", "Décidé sans vous", "Decided without you"]) {
    expect(choicesIn(`## ${title}\n\n- A`, DEFAULT_CHOICE_WORDS)).toBe("- A");
  }
  const merge = usePlanStore.persist.getOptions().merge!;
  const now = usePlanStore.getState();
  const words = (choiceWords: string) => merge({ settings: { choiceWords } }, now).settings.choiceWords;
  expect(words(FORMER_CHOICE_WORDS)).toBe(DEFAULT_CHOICE_WORDS);
  expect(words("My choices")).toBe("My choices");
});
