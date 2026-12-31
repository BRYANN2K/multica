"use client";

import { useRef, useState, type Ref } from "react";
import { usePanelStore, type PanelPlaceKind } from "@multica/core/panel";
import { Button } from "@multica/ui/components/ui/button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Input } from "@multica/ui/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { ArrowUp, Pencil } from "@multica/ui/icons";
import { useT } from "../i18n";

const MOST = 4;
const SLOTS = ["a", "b", "c"] as const;

/** The suggestions of a place: the person's own, else the usual ones. */
export function useSuggestions(kind: PanelPlaceKind): string[] {
  const { t } = useT("panel");
  const own = usePanelStore((s) => s.suggestions[kind]);
  return own ?? SLOTS.map((slot) => t(($) => $.suggest[kind][slot]));
}

export function EditSuggestions({ kind }: { kind: PanelPlaceKind }) {
  const { t } = useT("panel");
  const list = useSuggestions(kind);
  const save = usePanelStore((s) => s.setSuggestions);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>([]);
  const change = (is: boolean) => {
    if (is) setDraft(Array.from({ length: MOST }, (_, i) => list[i] ?? ""));
    setOpen(is);
  };
  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger render={<IconButton size="icon-xs" label={t(($) => $.suggest.edit)} />}>
        <Pencil />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            save(kind, draft.map((line) => line.trim()).filter(Boolean));
            setOpen(false);
          }}
        >
          {draft.map((line, index) => (
            <Input
              key={index}
              value={line}
              aria-label={t(($) => $.suggest.number, { number: index + 1 })}
              onChange={(event) => setDraft((all) => all.map((old, i) => (i === index ? event.target.value : old)))}
            />
          ))}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => {
                save(kind, null);
                setOpen(false);
              }}
            >
              {t(($) => $.suggest.reset)}
            </Button>
            <Button type="submit" size="xs">
              {t(($) => $.suggest.save)}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

interface AskBarProps {
  kind: PanelPlaceKind;
  agent: string;
  text: string;
  onText: (text: string) => void;
  /** Rejects when the message did not leave. */
  onAsk: (text: string) => Promise<void>;
  busy: boolean;
  inputRef: Ref<HTMLInputElement>;
  /** Inside a column that already frames it, and holds the button that edits the suggestions. */
  bare?: boolean;
}

/** Suggestions and the field that asks the main agent for a view. */
export function AskBar({ kind, agent, text, onText, onAsk, busy, inputRef, bare }: AskBarProps) {
  const { t } = useT("panel");
  const suggestions = useSuggestions(kind);
  const sending = useRef(false);
  const [failed, setFailed] = useState(false);
  const send = (value: string) => {
    const asked = value.trim();
    if (!asked || busy || sending.current) return;
    sending.current = true;
    setFailed(false);
    onAsk(asked)
      .then(() => onText(""))
      .catch(() => setFailed(true))
      .finally(() => (sending.current = false));
  };
  return (
    <div className={bare ? "shrink-0" : "shrink-0 border-t border-surface-border px-4 pt-2 pb-3"}>
      <div className="mb-2 flex items-start gap-1">
        <div className="flex min-w-0 flex-1 flex-wrap gap-2">
          {suggestions.map((suggestion, index) => (
            <Button key={index} size="xs" variant="ghost" className="max-w-full bg-foreground/6 font-normal text-muted-foreground hover:bg-foreground/10 dark:hover:bg-foreground/10" disabled={busy} onClick={() => send(suggestion)}>
              <span className="truncate">{suggestion}</span>
            </Button>
          ))}
        </div>
        {!bare && <EditSuggestions kind={kind} />}
      </div>
      {failed && (
        <p role="alert" className="mb-2 text-caption text-destructive">
          {t(($) => $.ask.failed)}
        </p>
      )}
      <form
        className="flex h-10 items-center gap-2 rounded-xl bg-popover pr-1 pl-3 ring-1 ring-surface-border focus-within:ring-ring"
        onSubmit={(event) => {
          event.preventDefault();
          send(text);
        }}
      >
        <input
          ref={inputRef}
          value={text}
          onChange={(event) => onText(event.target.value)}
          aria-label={t(($) => $.ask.field, { agent })}
          placeholder={t(($) => $.ask.field, { agent })}
          className="min-w-0 flex-1 bg-transparent text-label outline-none placeholder:text-muted-foreground"
        />
        <IconButton
          type="submit"
          variant="default"
          size="icon-sm"
          // eslint-disable-next-line no-restricted-syntax -- composer send button, the one round button
          className="rounded-full"
          label={t(($) => $.ask.send)}
          disabled={busy || !text.trim()}
        >
          <ArrowUp />
        </IconButton>
      </form>
    </div>
  );
}
