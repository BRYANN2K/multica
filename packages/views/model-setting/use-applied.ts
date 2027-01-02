"use client";

import { toast } from "sonner";
import { clientErrorMessage } from "@multica/core/api";
import type { ModelSetting } from "@multica/core/types";
import { useT } from "../i18n";
import type { ModelCatalog } from "./catalog";

/** Says how a write of a setting ended: what was chosen and what it is for. */
export function useApplied() {
  const { t } = useT("model");
  return (
    write: Promise<unknown>,
    catalog: ModelCatalog,
    setting: ModelSetting | null,
    where: string,
    done: () => void,
  ) =>
    // Not the mutation's per-call callbacks: the screen that wrote may be gone.
    write.then(
      () => {
        done();
        const effort = setting ? catalog.effortOf(setting) : "";
        const title = !setting
          ? t(($) => $.setting.removed)
          : effort
            ? t(($) => $.setting.saved_effort, { model: catalog.labelOf(setting), effort })
            : catalog.labelOf(setting);
        toast.success(title, { description: where });
      },
      (error: unknown) => {
        toast.error(t(($) => $.setting.failed), { description: clientErrorMessage(error) });
      },
    );
}
