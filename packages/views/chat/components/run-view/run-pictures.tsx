"use client";

import { createContext, use, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { useAttachmentPreview } from "../../../editor/attachment-preview-modal";
import { useT } from "../../../i18n";
import { useRunHost } from "./run-host";

/** Where the run works, when that is on this computer. */
export const RunFolderContext = createContext<string | null>(null);

/** One row of thumbnails. The rest opens on demand. */
const PER_ROW = 3;

/**
 * The images the agent opened, read from the run's folder. Nothing is drawn
 * for a run that works on another machine, or for an image that is gone.
 */
export function RunPictures({ paths }: { paths: readonly string[] }) {
  const folder = use(RunFolderContext);
  const { readImage } = useRunHost();
  if (!folder || !readImage || paths.length === 0) return null;
  return <Pictures paths={paths} folder={folder} readImage={readImage} />;
}

function Pictures({ paths, folder, readImage }: { paths: readonly string[]; folder: string; readImage: (folder: string, path: string) => Promise<string | null> }) {
  const { t } = useT("chat");
  const [shown, setShown] = useState(PER_ROW);
  const { tryOpen, modal } = useAttachmentPreview();
  const images = useQueries({
    queries: paths.slice(0, shown).map((path) => ({
      queryKey: ["run-picture", folder, path],
      queryFn: () => readImage(folder, path),
      staleTime: Infinity,
      // An image weighs a few megabytes: it leaves memory soon after the row.
      gcTime: 30_000,
      retry: false,
    })),
  });
  // An image that is gone gives its place to the next one.
  const gone = images.filter((image) => image.isError || image.data === null).length;
  const wanted = Math.min(paths.length, Math.ceil((shown - gone) / PER_ROW) * PER_ROW + gone);
  if (gone > 0 && wanted > shown) setShown(wanted);
  const found = images.flatMap(({ data }, index) => (data ? [{ url: data, path: paths[index]! }] : []));
  if (found.length === 0) return null;
  const more = paths.length - shown;
  return (
    <div className="grid grid-cols-3 gap-2 pt-2 pb-3">
      {found.map(({ url, path }, index) => {
        const name = path.split("/").pop() ?? path;
        const last = more > 0 && index === found.length - 1;
        return (
          <button
            key={path}
            type="button"
            aria-label={last ? t(($) => $.run.more_pictures, { n: more }) : t(($) => $.run.open_picture, { name })}
            onClick={() => (last ? setShown(shown + PER_ROW * 2) : tryOpen({ kind: "url", url, filename: name, forceKind: "image" }))}
            className="relative h-26 overflow-hidden rounded-lg border outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img src={url} alt="" className="size-full object-cover object-left-top" />
            {last && (
              <span aria-hidden className="absolute inset-0 grid place-items-center bg-background/70 text-title font-medium">+{more}</span>
            )}
          </button>
        );
      })}
      {modal}
    </div>
  );
}
