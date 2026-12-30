"use client";

import { useMemo, useState } from "react";
import { EMBED_TOKENS } from "@multica/core/appearance";
import { readEmbedTheme, type EmbedTheme } from "../common/embed-theme";
import { useThemeVersion } from "../editor/hooks/use-theme-version";

export const PAGE_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:";

const COLORS = new Set(EMBED_TOKENS.filter((token) => token.kind === "color").map((token) => token.name));

/**
 * The document of a free page. The policy comes before anything the page wrote,
 * so its markup can only add restrictions. It receives the theme's colors and
 * nothing else.
 */
export function pageDocument(html: string, theme: EmbedTheme): string {
  const tokens = Object.entries(theme.tokens)
    .filter(([name]) => COLORS.has(name))
    .map(([name, value]) => `${name}:${value}`)
    .join(";");
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${PAGE_CSP}"><meta charset="utf-8"><style>:root{${tokens};color-scheme:${theme.colorScheme}}body{margin:0;background:var(--background);color:var(--foreground);font:13px/1.5 system-ui,sans-serif}</style></head><body>${html}</body></html>`;
}

/**
 * Runs scripts in an origin of its own: no key, no storage, no parent, no
 * popup, no form, no network (see `PAGE_CSP`).
 */
export function FreePage({ html, title, className }: { html: string; title: string; className?: string }) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const version = useThemeVersion();
  // `version` changes with the theme: the colors are read again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const source = useMemo(() => (host ? pageDocument(html, readEmbedTheme(host)) : ""), [host, html, version]);
  return (
    <div ref={setHost} className={className}>
      {source && (
        <iframe
          title={title}
          srcDoc={source}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          className="size-full rounded-xl border-0 bg-background ring-1 ring-surface-border"
        />
      )}
    </div>
  );
}
