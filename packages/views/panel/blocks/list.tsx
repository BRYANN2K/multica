"use client";

import { List } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { useWindowHost } from "../../window";
import { listOf, recordOf, textOf, webUrl } from "./config";
import { BlockFrame, ROW, ROW_BUTTON, StateDot, type BlockProps } from "./frame";

export function ListBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const host = useWindowHost();
  const items = listOf(block.config?.items).flatMap((item) => {
    const record = recordOf(item);
    const text = textOf(record.text);
    return text ? [{ text, done: typeof record.done === "boolean" ? record.done : null, url: webUrl(record.url) }] : [];
  });
  if (items.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.list)} icon={List}>
      <ul>
        {items.map(({ text, done, url }, index) => {
          const content = (
            <>
              {done !== null && (
                <>
                  <StateDot tone={done ? "success" : "muted"} />
                  <span className="sr-only">{done ? t(($) => $.steps.done) : t(($) => $.steps.todo)}</span>
                </>
              )}
              <span className="min-w-0 flex-1 truncate" title={text}>
                {text}
              </span>
            </>
          );
          return (
            <li key={index}>
              {url ? (
                <button type="button" className={ROW_BUTTON} onClick={() => (host ? host.open({ kind: "link", url }) : window.open(url, "_blank", "noopener"))}>
                  {content}
                </button>
              ) : (
                <div className={ROW}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
    </BlockFrame>
  );
}
