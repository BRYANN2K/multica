"use client";

import { Button } from "@multica/ui/components/ui/button";
import { useWorkspacePaths } from "@multica/core/paths";
import { useT } from "../../../i18n";
import { useNavigation } from "../../../navigation";

/** A provider that cannot answer now: why, and the page where its machine is looked after. */
export function UnavailableRuntime({
  runtimeId,
  reason,
  provider,
  machine,
}: {
  runtimeId: string;
  reason: "offline" | "signed_out";
  provider: string;
  machine: string;
}) {
  const { t } = useT("model");
  const paths = useWorkspacePaths();
  const navigation = useNavigation();
  return (
    <div data-slot="model-unavailable" className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <p className="text-body font-medium">
        {reason === "offline"
          ? t(($) => $.offline, { machine })
          : t(($) => $.signed_out, { provider, machine })}
      </p>
      <p className="text-caption text-muted-foreground">
        {reason === "offline" ? t(($) => $.offline_hint) : t(($) => $.signed_out_hint)}
      </p>
      <Button variant="outline" size="sm" onClick={() => navigation.push(paths.runtimeDetail(runtimeId))}>
        {t(($) => $.open_runtime)}
      </Button>
    </div>
  );
}
