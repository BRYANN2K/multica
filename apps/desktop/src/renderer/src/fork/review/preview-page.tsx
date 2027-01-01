// The running app of a task, inside its preview view. The main process locks
// the guest down as it does every page of the built-in browser.

import { useImperativeHandle, useRef, type Ref } from "react";
import type { HostPageHandle } from "@multica/views/platform";
import type { Webview } from "../browser/webview";

const PARTITION = "persist:multica-preview";

export function PreviewPage({ url, ref }: { url: string; ref?: Ref<HostPageHandle> }) {
  const view = useRef<Webview>(null);
  useImperativeHandle(ref, () => ({
    back: () => view.current?.canGoBack() && view.current.goBack(),
    reload: () => view.current?.reload(),
  }), []);
  return (
    <webview
      key={url}
      ref={view as never}
      src={url}
      partition={PARTITION}
      {...({ allowpopups: "true" } as object)}
      style={{ display: "flex", width: "100%", height: "100%" }}
    />
  );
}
