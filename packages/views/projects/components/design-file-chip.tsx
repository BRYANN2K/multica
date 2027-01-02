"use client";

/** The file of a repository that holds the project's design rules. */

import { DEFAULT_DESIGN_FILE, designFileHasError } from "@multica/core/design-canvas";
import { Palette } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { RepoTextChip, type RepoTextChipProps } from "./repo-text-chip";

export function DesignFileChip(props: RepoTextChipProps) {
  const { t } = useT("projects");
  return (
    <RepoTextChip
      {...props}
      field="design_file"
      icon={Palette}
      label={t(($) => $.resources.design_file_label)}
      none={DEFAULT_DESIGN_FILE}
      hint={t(($) => $.resources.design_file_hint, { file: DEFAULT_DESIGN_FILE })}
      hasError={designFileHasError}
      errorText={t(($) => $.resources.design_file_error)}
      failedText={t(($) => $.resources.design_file_failed)}
    />
  );
}
