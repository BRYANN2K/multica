"use client";

/** The branch a repository publishes from: a merge into it puts a version online. */

import { Rocket } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { githubRefHasError } from "./github-ref-field";
import { RepoTextChip, type RepoTextChipProps } from "./repo-text-chip";

export function ReleaseBranchChip(props: RepoTextChipProps) {
  const { t } = useT("projects");
  return (
    <RepoTextChip
      {...props}
      field="release_branch"
      icon={Rocket}
      label={t(($) => $.resources.release_label)}
      none={t(($) => $.resources.release_none)}
      hint={t(($) => $.resources.release_hint)}
      hasError={githubRefHasError}
      errorText={t(($) => $.resources.ref_error_format)}
      failedText={t(($) => $.resources.toast_ref_update_failed)}
    />
  );
}
