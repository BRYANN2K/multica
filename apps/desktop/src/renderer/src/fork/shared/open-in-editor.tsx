import { toast } from "sonner";
import { ExternalLink } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { openLocalFile, useLocalFileOpeners } from "@multica/views/platform";
import { useT } from "@multica/views/i18n";

/** Opens a file in the editor chosen in Settings. Draws nothing without one. */
export function OpenInEditor({ path, size = "icon-xs" }: { path: string; size?: "icon-xs" | "icon-sm" }) {
  const { t } = useT("workbench");
  const { effective } = useLocalFileOpeners();
  if (!effective) return null;
  return (
    <IconButton
      size={size}
      label={t(($) => $.editor.open_in, { app: effective.name })}
      onClick={() =>
        void openLocalFile(path, effective.id).then((result) => {
          if (!result.ok) toast.error(t(($) => $.editor.failed, { app: effective.name }), { description: result.error });
        })
      }
    >
      <ExternalLink />
    </IconButton>
  );
}
