"use client";

/**
 * A save said in the line that was changed, without moving anything: the mark
 * hangs from a point of no width after the line's name.
 *
 * A switch, a choice or a slider that shows another value once nothing is being
 * sent was saved; one that went back to what it showed was not. A text field is
 * judged when it is left. Pages that already say what they save keep their own
 * words, drawn at the same point.
 */

import { useCallback, useEffect, useRef, useState, type FocusEvent } from "react";
import { Check } from "@multica/ui/icons";
import { useT } from "../../../i18n";
import type { SettingsBlock } from "./block-context";

const SHOWN_MS = 1800;
/** How long after a click a choice is read again: menus close and stores answer. */
const SETTLE_MS = [0, 250];
const WAIT_MS = 150;
/** A save still in flight after this is left to the page's own error. */
const PATIENCE_MS = 15_000;

const TEXT_FIELDS =
  "textarea, input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=range]):not([type=file]):not([type=search])";

export function choicesOf(row: HTMLElement): string {
  const parts: string[] = [];
  for (const el of row.querySelectorAll("[aria-checked], [aria-pressed]")) {
    parts.push(el.getAttribute("aria-checked") ?? el.getAttribute("aria-pressed") ?? "");
  }
  for (const el of row.querySelectorAll('[role="combobox"], [data-slot="select-trigger"]')) {
    parts.push(el.textContent ?? "");
  }
  for (const el of row.querySelectorAll<HTMLInputElement>("input[type=range]")) parts.push(el.value);
  return parts.join("\u0000");
}

const textOf = (row: HTMLElement) =>
  [...row.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(TEXT_FIELDS)].map((field) => field.value).join("\u0000");

export function useSaveMark(block: SettingsBlock | null) {
  const row = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLSpanElement>(null);
  const before = useRef<{ choices: string | null; text: string | null }>({ choices: null, text: null });
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [saved, setSaved] = useState(false);

  useEffect(
    () => () => {
      for (const timer of timers.current) clearTimeout(timer);
    },
    [],
  );

  const later = useCallback((run: () => void, ms: number) => {
    timers.current.push(setTimeout(run, ms));
  }, []);

  const judge = useCallback(
    (kind: "choices" | "text", since = Date.now()) => {
      const el = row.current;
      const was = before.current[kind];
      if (!el || was === null) return;
      if (block?.busy?.()) {
        if (Date.now() - since < PATIENCE_MS) later(() => judge(kind, since), WAIT_MS);
        return;
      }
      const now = kind === "choices" ? choicesOf(el) : textOf(el);
      if (now === was) return;
      before.current[kind] = kind === "choices" ? now : null;
      setSaved(true);
      later(() => setSaved(false), SHOWN_MS);
    },
    [block, later],
  );

  /** The person is about to change this line: remember what it shows. */
  const arm = useCallback(() => {
    block?.setSlot?.(slot.current);
    if (row.current && before.current.choices === null) before.current.choices = choicesOf(row.current);
  }, [block]);

  const settle = useCallback(() => {
    for (const ms of SETTLE_MS) later(() => judge("choices"), ms);
  }, [judge, later]);

  const mayMark = !!block && !block.saves;
  const rowProps = block
    ? {
        ref: row,
        onPointerDownCapture: arm,
        onKeyDownCapture: arm,
        onClickCapture: mayMark ? settle : undefined,
        onKeyUpCapture: mayMark ? settle : undefined,
        onFocusCapture: (event: FocusEvent) => {
          arm();
          if (row.current && event.target.matches(TEXT_FIELDS)) before.current.text = textOf(row.current);
        },
        onBlurCapture: mayMark
          ? (event: FocusEvent) => {
              // A field saves when it is left, and a refused value goes back before this runs.
              if (event.target.matches(TEXT_FIELDS)) later(() => judge("text"), 0);
            }
          : undefined,
      }
    : {};

  return { rowProps, mark: block ? <SaveSlot slot={slot} saved={saved} /> : null };
}

function SaveSlot({ slot, saved }: { slot: React.RefObject<HTMLSpanElement | null>; saved: boolean }) {
  const { t } = useT("settings");
  return (
    // Out of the flow: it takes no room and no line, whatever the name is made of.
    <span ref={slot} data-save-slot="" className="absolute h-0 w-0">
      <span role="status" className="pointer-events-none absolute top-0 left-1.5 flex h-5 items-center whitespace-nowrap">
        {saved ? (
          <>
            <Check aria-hidden="true" className="size-3.5 text-success" />
            <span className="sr-only">{t(($) => $.auto_save.toast_saved)}</span>
          </>
        ) : null}
      </span>
    </span>
  );
}
