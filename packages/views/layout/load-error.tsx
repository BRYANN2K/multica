"use client";

import type { ReactNode } from "react";
import { AlertTriangle, Loader2 } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { useT } from "../i18n";
import { CollectionPageState } from "./collection-page";

/**
 * Something could not be read. Never to be mistaken for "empty" or "deleted":
 * it says so, offers to try again, and leaves the way back to its page.
 */
export function LoadError({ title, onRetry, isRetrying = false, back, compact = false }: {
  title: string;
  onRetry: () => unknown;
  isRetrying?: boolean;
  /** The way out, when the page has one. */
  back?: ReactNode;
  compact?: boolean;
}) {
  const { t } = useT("common");
  return (
    <CollectionPageState
      role="alert"
      size={compact ? "compact" : "default"}
      icon={AlertTriangle}
      title={title}
      actions={
        <>
          <Button size="sm" disabled={isRetrying} aria-busy={isRetrying} onClick={() => void onRetry()}>
            {isRetrying && <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />}
            {t(($) => $.retry)}
          </Button>
          {back}
        </>
      }
    />
  );
}
