import type { useT } from "@multica/views/i18n";

/** The workbench's words, for what is written outside a component. */
export type WorkbenchT = ReturnType<typeof useT<"workbench">>["t"];
