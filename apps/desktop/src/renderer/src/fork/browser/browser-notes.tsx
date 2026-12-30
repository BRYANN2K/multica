import { toast } from "sonner";
import { Copy, Trash2 } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { copyText } from "@multica/ui/lib/clipboard";
import { useT } from "@multica/views/i18n";
import type { ForkBrowserTabAnnotation } from "@shared/fork-workbench";
import { SendToIssue } from "../shared/send-to-issue";
import { useSource } from "../shared/use-source";
import { annotationsToMarkdown } from "./annotations";
import { SidePane } from "./side-pane";

export function BrowserNotes({
  annotations,
  onRemove,
  onClear,
  onClose,
}: {
  annotations: ForkBrowserTabAnnotation[];
  onRemove: (id: string) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const { t } = useT("workbench");
  const { source } = useSource();
  const markdown = () => annotationsToMarkdown(annotations);
  return (
    <SidePane title={t(($) => $.browser.notes)} onClose={onClose}>
      {annotations.length === 0 ? (
        <p className="p-3 text-label text-muted-foreground">
          {t(($) => $.browser.notes_how)}
        </p>
      ) : (
        <>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {annotations.map((item) => (
              <li key={item.id} className="group/note border-b p-3">
                <div className="flex items-start gap-2">
                  <p className="min-w-0 flex-1 text-label whitespace-pre-wrap">{item.note}</p>
                  <IconButton size="icon-xs" label={t(($) => $.notes.delete)} onClick={() => onRemove(item.id)}>
                    <Trash2 />
                  </IconButton>
                </div>
                {item.screenshotDataUrl ? (
                  <img
                    src={item.screenshotDataUrl}
                    alt=""
                    className="mt-2 max-h-40 max-w-full rounded-md object-contain ring-1 ring-border"
                  />
                ) : null}
                <p className="mt-1.5 truncate font-mono text-micro text-muted-foreground" title={item.selector}>
                  {item.componentName ?? item.selector}
                </p>
              </li>
            ))}
          </ul>
          <div className="flex shrink-0 flex-col gap-2 border-t p-2">
            <SendToIssue worktreeTask={source?.worktreeTask} content={markdown} onSent={onClear} />
            <div className="flex justify-between">
              <Button
                variant="ghost"
                size="xs"
                onClick={() =>
                  void copyText(markdown()).then((ok) =>
                    ok ? toast.success(t(($) => $.common.markdown_copied)) : toast.error(t(($) => $.common.copy_failed)),
                  )
                }
              >
                <Copy />
                {t(($) => $.common.copy_markdown)}
              </Button>
              <Button variant="ghost" size="xs" onClick={onClear}>
                <Trash2 />
                {t(($) => $.common.delete_all)}
              </Button>
            </div>
          </div>
        </>
      )}
    </SidePane>
  );
}
