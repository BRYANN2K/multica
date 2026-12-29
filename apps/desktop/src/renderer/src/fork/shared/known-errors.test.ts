import { expect, it } from "vitest";
import { createI18n } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import { explain } from "./known-errors";
import type { WorkbenchT } from "./workbench-t";

const french = createI18n("fr", RESOURCES).getFixedT(null, "workbench") as WorkbenchT;

it("says our own errors in the language of the app", () => {
  expect(explain(french, "It did not answer within 3 minutes")).toBe("L’app n’a pas répondu en 3 minutes");
  expect(explain(french, "pnpm install failed")).toBe("pnpm install a échoué");
  expect(explain(french, new Error("Error invoking remote method 'x': Error: Linear refused the key"))).toBe(
    "Linear a refusé la clé",
  );
});

it("leaves what others wrote as it came", () => {
  expect(explain(french, "fatal: not a git repository")).toBe("fatal: not a git repository");
});
