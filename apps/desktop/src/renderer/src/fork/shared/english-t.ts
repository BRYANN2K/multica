import { createI18n } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import type { WorkbenchT } from "./workbench-t";

/** The workbench's words in English, for tests of what has no component. */
export const englishT = createI18n("en", RESOURCES).getFixedT(null, "workbench") as WorkbenchT;
