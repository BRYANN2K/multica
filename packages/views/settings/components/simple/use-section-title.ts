"use client";

import { useCallback } from "react";
import { useT } from "../../../i18n";
import { useInStudio } from "../../../window/window-host";
import type { SectionId } from "./sections";

/** What a section is called. The Studio frame names three of them after what they hold there. */
export function useSectionTitle(): (id: SectionId) => string {
  const { t } = useT("settings");
  const { t: tWindow } = useT("window");
  const studio = useInStudio();
  return useCallback(
    (id) => {
      if (studio && id === "tasks") return tWindow(($) => $.studio.steps);
      if (studio && id === "workspace") return tWindow(($) => $.studio.members);
      if (studio && id === "tools") return tWindow(($) => $.studio.tools);
      return t(($) => $.sections.title[id]);
    },
    [studio, t, tWindow],
  );
}
