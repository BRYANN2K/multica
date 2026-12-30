"use client";

import { useState } from "react";
import { Button } from "@multica/ui/components/ui/button";
import { Zap } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { usePanelContext } from "../panel-context";
import { listOf, recordOf, textOf } from "./config";
import { BlockFrame, type BlockProps } from "./frame";

/** Characters that are sent but not drawn, or that reorder what is drawn. */
const UNSEEN = /[\u200B\u202A-\u202E\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu;
const readable = (value: unknown) => textOf(value)?.replace(UNSEEN, "") || null;

/**
 * A button posts its message to the main agent's chat, once. It can do nothing else. An agent writes
 * both texts and the message goes out in the person's name: one that differs from the label is shown
 * in full, and only the second press sends it.
 */
export function ButtonsBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const { agent, say } = usePanelContext();
  // By content, so a button an agent rewrites has to be read again.
  const [state, setState] = useState<Record<string, "open" | "sent" | "failed">>({});
  const buttons = listOf(block.config?.items).flatMap((item) => {
    const record = recordOf(item);
    const message = readable(record.message);
    return message ? [{ label: readable(record.label) ?? message, message }] : [];
  });
  if (!agent || buttons.length === 0) return null;
  const set = (key: string, next: "open" | "sent" | "failed" | undefined) =>
    setState(({ [key]: _old, ...others }) => (next ? { ...others, [key]: next } : others));
  const send = (key: string, message: string) => {
    set(key, "sent");
    say(message).catch(() => set(key, "failed"));
  };
  return (
    <BlockFrame block={block} title={t(($) => $.block.buttons)} icon={Zap}>
      <ul className="flex flex-col gap-2">
        {buttons.map(({ label, message }, index) => {
          const key = JSON.stringify([index, label, message]);
          const at = state[key];
          const direct = label === message;
          return (
            <li key={key} className="flex min-w-0 flex-col items-start gap-1">
              <Button
                size="xs"
                variant="outline"
                className="h-auto max-w-full py-1 text-left break-words whitespace-pre-wrap"
                disabled={at === "sent"}
                aria-expanded={direct ? undefined : at === "open"}
                onClick={() => (direct ? send(key, message) : at !== "sent" && set(key, "open"))}
              >
                {label}
              </Button>
              {at === "open" && (
                <div className="w-full rounded-md bg-surface-hover p-2">
                  <p data-testid="message" className="text-caption break-words whitespace-pre-wrap">
                    {message}
                  </p>
                  <div className="mt-2 flex justify-end gap-2">
                    <Button size="xs" variant="ghost" onClick={() => set(key, undefined)}>
                      {t(($) => $.buttons.cancel)}
                    </Button>
                    <Button size="xs" onClick={() => send(key, message)}>
                      {t(($) => $.buttons.send)}
                    </Button>
                  </div>
                </div>
              )}
              <span className="text-caption text-muted-foreground" aria-live="polite">
                {at === "sent" ? t(($) => $.buttons.sent, { agent: agent.name }) : at === "failed" ? t(($) => $.buttons.failed) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </BlockFrame>
  );
}
