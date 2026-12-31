"use client";

/** Where the usage and results pages were: their numbers are the factory's measures now. */

import { useEffect } from "react";
import { useWorkspacePaths } from "@multica/core/paths";
import { useNavigation } from "../navigation";

export function MeasuresRedirect() {
  const paths = useWorkspacePaths();
  const { replace } = useNavigation();
  const target = `${paths.issues()}?measures=1`;
  useEffect(() => replace(target), [replace, target]);
  return null;
}
