import { toast } from "sonner";
import { ExternalLink } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { openLocalFile, useLocalFileOpeners } from "@multica/views/platform";

/** Opens a file in the editor chosen in Settings. Draws nothing without one. */
export function OpenInEditor({ path, size = "icon-xs" }: { path: string; size?: "icon-xs" | "icon-sm" }) {
  const { effective } = useLocalFileOpeners();
  if (!effective) return null;
  return (
    <IconButton
      size={size}
      label={`Open in ${effective.name}`}
      onClick={() =>
        void openLocalFile(path, effective.id).then((result) => {
          if (!result.ok) toast.error(`${effective.name} could not open this file`, { description: result.error });
        })
      }
    >
      <ExternalLink />
    </IconButton>
  );
}
