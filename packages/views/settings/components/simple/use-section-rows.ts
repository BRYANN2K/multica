"use client";

/**
 * The settings side list in ten sections: the machines, skills and apps rows of
 * before are reached from inside their section, which also carries their alerts
 * and stays lit while one of them is open.
 */

import { useCallback, useMemo } from "react";
import { useWorkspacePaths } from "@multica/core/paths";
import { isPathWithin } from "../../../layout/panel-nav";
import { useNavigation } from "../../../navigation";
import { resolveSettingsLocation } from "../settings-navigation";
import { placeOf, type SectionId } from "./sections";
import { simpleSettings, useSettingsState } from "./use-settings-state";

interface Row {
  id: string;
  active: boolean;
  alertCount?: number;
}

interface Group {
  key: string;
  items: Row[];
}

export function useSectionRows(tabs: readonly { value: string; scopeKey: string }[]) {
  const simple = simpleSettings();
  const paths = useWorkspacePaths();
  const { pathname, searchParams } = useNavigation();
  const devicePages = useMemo(() => tabs.filter((tab) => tab.scopeKey === "device").map((tab) => tab.value), [tabs]);
  const state = useSettingsState(devicePages);

  let lit: SectionId | null = null;
  if (isPathWithin(pathname, paths.settings())) {
    const location = resolveSettingsLocation(searchParams);
    lit = placeOf(location.tab, location.section, state).section;
  } else if ([paths.runtimes(), paths.skills()].some((path) => isPathWithin(pathname, path))) {
    lit = "agents";
  } else if (isPathWithin(pathname, paths.apps())) {
    lit = "connections";
  }

  const rows = useCallback(
    <S extends { subgroups: Group[] }>(scopes: S[]): S[] => {
      if (!simple) return scopes;
      const dropped = scopes.flatMap((scope) => scope.subgroups).find((group) => group.key === "capabilities");
      const alertOf = (id: string) => dropped?.items.find((row) => row.id === id)?.alertCount;
      const carried: Record<string, number | undefined> = {
        "settings:agents": alertOf("route:runtimes"),
        "settings:connections": alertOf("route:apps"),
      };
      return scopes.map((scope) => ({
        ...scope,
        subgroups: scope.subgroups
          .filter((group) => group.key !== "capabilities")
          .map((group) => ({
            ...group,
            items: group.items.map((row) => ({
              ...row,
              active: row.id === `settings:${lit}`,
              alertCount: carried[row.id] ?? row.alertCount,
            })),
          })),
      }));
    },
    [simple, lit],
  );

  return { simple, rows };
}
