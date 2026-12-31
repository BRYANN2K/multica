"use client";

/** Where an agent's owner shapes its light: letters, seed, threads and color. */

import { useDeferredValue, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { StoredAgentLight } from "@multica/core/types";
import { Dices, Undo2 } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { Slider } from "@multica/ui/components/ui/slider";
import { useT } from "../i18n";
import { SegmentedToggle } from "./segmented-toggle";
import {
  LIGHT_HUE_MAX,
  LIGHT_LETTERS_MAX,
  LIGHT_SEED_MAX,
  lightLetters,
  lightOf,
  randomLight,
  storedLight,
  type ResolvedLight,
} from "./soul-light";
import { SoulOrb } from "./soul-orb";
import { soulStill, soulThemeVersion, subscribeSoulTheme } from "./soul-still";

/** The sizes agents really show at: rows, lists, cards, headers. */
const SIZES = [16, 20, 24, 32, 40, 56];
const UNDO_KEPT = 50;
/** In the order the threads are numbered; null leaves the choice to the letters. */
const WEAVES = [
  [null, "threads_name"],
  [0, "threads_rings"],
  [1, "threads_ribs"],
  [2, "threads_thread"],
  [3, "threads_braid"],
  [4, "threads_mesh"],
] as const;

function Still({ light, size }: { light: ResolvedLight; size: number }) {
  const src = soulStill(light, size);
  return src ? (
    <img src={src} alt="" draggable={false} width={size} height={size} className="shrink-0 rounded-full" />
  ) : (
    <span aria-hidden className="shrink-0 rounded-full bg-muted" style={{ width: size, height: size }} />
  );
}

export interface SoulLightEditorProps {
  /** What makes the body while the letters are empty. */
  name: string;
  value: StoredAgentLight | null;
  onChange: (next: StoredAgentLight | null) => void;
  disabled?: boolean;
  /** How a picture is chosen, shown while the picture stands in for the light. */
  picture: ReactNode;
}

export function SoulLightEditor({ name, value, onChange, disabled = false, picture }: SoulLightEditorProps) {
  const { t } = useT("soul");
  const id = useId();
  const current = value ?? {};
  const light = useMemo(() => lightOf({ name, light: value }), [name, value]);
  // A dragged slider keeps the large light live; the small stills follow.
  const settled = useDeferredValue(light);
  useSyncExternalStore(subscribeSoulTheme, soulThemeVersion, () => 0);
  const asPicture = current.picture === true;

  const [history, setHistory] = useState<(StoredAgentLight | null)[]>([]);
  // One drag or one stretch of typing is one step to undo.
  const gesture = useRef<string | null>(null);
  const change = (patch: StoredAgentLight, step?: string) => {
    if (disabled) return;
    if (!step || gesture.current !== step) setHistory((past) => [...past.slice(1 - UNDO_KEPT), value]);
    gesture.current = step ?? null;
    onChange(storedLight({ ...current, ...patch }));
  };
  const settle = () => {
    gesture.current = null;
  };
  const undo = () => {
    const previous = history.at(-1);
    if (previous === undefined) return;
    setHistory(history.slice(0, -1));
    settle();
    onChange(previous);
  };
  const shaped =
    !!current.letters || current.seed !== undefined || current.weave !== undefined || current.hue !== undefined;

  return (
    <div className="@container" data-slot="soul-light-editor">
      <div className="flex flex-col gap-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SegmentedToggle
            value={asPicture ? "picture" : "light"}
            options={[
              ["light", t(($) => $.editor.use_light)],
              ["picture", t(($) => $.editor.use_picture)],
            ]}
            onChange={(next) => change({ picture: next === "picture" })}
          />
          <Button type="button" variant="ghost" size="sm" disabled={disabled || history.length === 0} onClick={undo}>
            <Undo2 aria-hidden />
            {t(($) => $.editor.undo)}
          </Button>
        </div>

        {asPicture ? (
          <div className="flex items-center gap-4">
            {picture}
            <p className="text-caption text-muted-foreground">{t(($) => $.editor.picture_hint)}</p>
          </div>
        ) : (
          <div className="grid gap-6 @[34rem]:grid-cols-[14.5rem_minmax(0,1fr)]">
            <div className="flex min-w-0 flex-col items-center gap-3">
              <div role="img" aria-label={t(($) => $.editor.preview_label, { name })} className="flex justify-center">
                <SoulOrb
                  name={light.letters}
                  seed={light.seed}
                  weave={light.weave}
                  hue={light.hue}
                  effort={null}
                  size={192}
                  interactive
                />
              </div>
              <div role="img" aria-label={t(($) => $.editor.sizes_label)} className="flex flex-wrap items-end justify-center gap-2">
                {SIZES.map((size) => (
                  <Still key={size} light={settled} size={size} />
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-center gap-1">
                <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => change(randomLight(current))}>
                  <Dices aria-hidden />
                  {t(($) => $.editor.random)}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={disabled || !shaped}
                  onClick={() => change({ letters: undefined, seed: undefined, weave: undefined, hue: undefined })}
                >
                  {t(($) => $.editor.reset)}
                </Button>
              </div>
            </div>

            <div className="flex min-w-0 flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`${id}-letters`} className="text-caption font-medium">
                  {t(($) => $.editor.letters)}
                </label>
                <Input
                  id={`${id}-letters`}
                  value={current.letters ?? ""}
                  placeholder={name}
                  autoComplete="off"
                  disabled={disabled}
                  aria-describedby={`${id}-letters-hint`}
                  onChange={(event) => {
                    const typed = event.target.value;
                    const composing = (event.nativeEvent as InputEvent).isComposing;
                    change(
                      { letters: composing ? typed : lightLetters(typed).slice(0, LIGHT_LETTERS_MAX).join("") },
                      "letters",
                    );
                  }}
                  onBlur={settle}
                />
                <p id={`${id}-letters-hint`} className="text-caption text-muted-foreground">
                  {t(($) => $.editor.letters_hint)}
                </p>
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex justify-between gap-2 text-caption">
                  <span className="font-medium">{t(($) => $.editor.seed)}</span>
                  <span className="tabular-nums text-muted-foreground">{light.seed}</span>
                </div>
                <Slider
                  aria-label={t(($) => $.editor.seed)}
                  min={0}
                  max={LIGHT_SEED_MAX}
                  value={[light.seed]}
                  disabled={disabled}
                  onValueChange={(next) => {
                    const seed = Array.isArray(next) ? next[0]! : next;
                    change({ seed: seed === 0 ? undefined : seed }, "seed");
                  }}
                  onValueCommitted={settle}
                />
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex justify-between gap-2 text-caption">
                  <span className="font-medium">{t(($) => $.editor.color)}</span>
                  <span className="tabular-nums text-muted-foreground">{light.hue}°</span>
                </div>
                <Slider
                  className="soul-hue-track"
                  aria-label={t(($) => $.editor.color)}
                  min={0}
                  max={LIGHT_HUE_MAX}
                  value={[light.hue]}
                  disabled={disabled}
                  onValueChange={(next) => change({ hue: Array.isArray(next) ? next[0]! : next }, "hue")}
                  onValueCommitted={settle}
                />
              </div>

              <fieldset className="flex min-w-0 flex-col gap-1.5" disabled={disabled}>
                <legend className="mb-1.5 text-caption font-medium">{t(($) => $.editor.threads)}</legend>
                <div className="grid grid-cols-3 gap-1.5">
                  {WEAVES.map(([weave, label]) => (
                    <label
                      key={label}
                      className="flex min-w-0 cursor-pointer flex-col items-center gap-1 rounded-lg border border-transparent px-1 py-2 text-center hover:bg-muted has-checked:border-border has-checked:bg-muted has-focus-visible:outline-2 has-focus-visible:outline-solid has-focus-visible:outline-ring has-disabled:cursor-not-allowed has-disabled:opacity-50"
                    >
                      <input
                        type="radio"
                        name={`${id}-threads`}
                        className="sr-only"
                        checked={light.weave === weave}
                        onChange={() => change({ weave: weave ?? undefined })}
                      />
                      <Still light={{ ...settled, weave }} size={40} />
                      <span className="w-full text-caption leading-tight">{t(($) => $.editor[label])}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
