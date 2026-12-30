"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { api } from "@multica/core/api";
import type { Attachment } from "@multica/core/types";
import { readEmbedTheme } from "../../common/embed-theme";
import { useT } from "../../i18n";
import { useAttachmentDownloadResolver } from "../attachment-download-context";
import {
  HTML_BLOCK_EMBED_OPTIONS,
  NO_HTML_BLOCK_THEME,
  buildHtmlBlockDocument,
  htmlBlockTheme,
  mentionsThemeTokens,
} from "../utils/html-block-document";
import {
  HTML_BLOCK_IMAGE_LIMITS,
  embedHtmlBlockImages,
  findHtmlBlockImages,
  loadHtmlBlockImages,
  placeholderImage,
  type HtmlBlockImageRefusal,
  type LoadedHtmlBlockImage,
} from "../utils/html-block-images";
import { useThemeVersion } from "./use-theme-version";

const NO_IMAGES: ReadonlyMap<string, LoadedHtmlBlockImage> = new Map();
const MB = 1024 * 1024;

// The download of an image that has a thumbnail may redirect to storage,
// which a script cannot read; its original is always served by the API.
function fetchImage(attachment: Attachment): Promise<Blob> {
  return attachment.thumbnail_url
    ? api.getAttachmentOriginalBlob(attachment.id)
    : api.getAttachmentBlob(attachment.id);
}

/**
 * The document a ```html block's frame shows, or null until it is ready:
 * the author's markup with the message's images written in, the theme, the
 * frame's policy and the bridge.
 *
 * Built after mount: the theme tokens come from the host's computed style.
 * A theme switch rebuilds the document, which reruns its scripts — a chart
 * reads its colors when it draws, so this is the only way it can follow.
 * HTML that names no token gets the same document under every theme, so a
 * switch does not reload it and lose what was typed or toggled inside.
 */
export function useHtmlBlockDocument(
  hostRef: RefObject<HTMLElement | null>,
  html: string,
  { paused = false, onBuilt }: { paused?: boolean; onBuilt?: () => void } = {},
): string | null {
  const { t } = useT("editor");
  const themeVersion = useThemeVersion();
  const { resolveAttachment, isLoading } = useAttachmentDownloadResolver();
  const images = useMemo(
    () => (paused ? [] : findHtmlBlockImages(html, resolveAttachment)),
    [html, paused, resolveAttachment],
  );
  const imagesKey = images.map(({ attachment, uses }) => `${attachment.id}:${uses}`).join(",");
  const [loaded, setLoaded] = useState({ key: "", images: NO_IMAGES });
  const [srcDoc, setSrcDoc] = useState<string | null>(null);

  useEffect(() => {
    if (!imagesKey) return;
    let live = true;
    void loadHtmlBlockImages(images, fetchImage).then((next) => {
      if (live) setLoaded({ key: imagesKey, images: next });
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key says when the list changed
  }, [imagesKey]);

  const limitMb = {
    image: HTML_BLOCK_IMAGE_LIMITS.bytesPerImage / MB,
    page: HTML_BLOCK_IMAGE_LIMITS.bytesPerPage / MB,
  };
  const reasons: Record<HtmlBlockImageRefusal | "blocked", string> = {
    tooLarge: t(($) => $.html_block.image_too_large, { limit: limitMb.image }),
    tooMany: t(($) => $.html_block.image_over_count, { limit: HTML_BLOCK_IMAGE_LIMITS.images }),
    pageFull: t(($) => $.html_block.image_page_full, { limit: limitMb.page }),
    unavailable: t(($) => $.html_block.image_unavailable),
    blocked: t(($) => $.html_block.image_blocked),
  };

  const ready = !paused && !isLoading && (!imagesKey || loaded.key === imagesKey);
  const builtRef = useRef<string | null>(null);
  const latest = useRef({ reasons, resolveAttachment, onBuilt });
  latest.current = { reasons, resolveAttachment, onBuilt };
  useEffect(() => {
    const host = hostRef.current;
    if (!ready || !host) return;
    const { reasons: say, resolveAttachment: resolve } = latest.current;
    const sources = new Map(
      [...(imagesKey ? loaded.images : NO_IMAGES)].map(([id, image]) => [
        id,
        "src" in image ? image.src : placeholderImage(say[image.refused]),
      ]),
    );
    const theme = mentionsThemeTokens(html)
      ? htmlBlockTheme(readEmbedTheme(host, HTML_BLOCK_EMBED_OPTIONS))
      : NO_HTML_BLOCK_THEME;
    const next = buildHtmlBlockDocument(
      embedHtmlBlockImages(html, resolve, sources),
      theme,
      placeholderImage(say.blocked),
    );
    if (next === builtRef.current) return;
    builtRef.current = next;
    latest.current.onBuilt?.();
    setSrcDoc(next);
  }, [hostRef, html, imagesKey, loaded, ready, themeVersion]);

  return srcDoc;
}
