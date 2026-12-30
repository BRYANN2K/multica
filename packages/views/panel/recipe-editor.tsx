"use client";

import { useState } from "react";
import type { PanelViewPatch } from "@multica/core/panel";
import { isImeComposing } from "@multica/core/utils";
import { Button } from "@multica/ui/components/ui/button";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { useT } from "../i18n";
import { parseRecipe, recipeOf, type RecipeError } from "./view-model";

interface RecipeProps {
  view: Parameters<typeof recipeOf>[0];
  onApply: (patch: PanelViewPatch) => void;
  onClose: () => void;
}

/** The view as its recipe: what an agent writes, readable and editable. */
export function RecipeEditor({ view, onApply, onClose }: RecipeProps) {
  const { t } = useT("panel");
  const [text, setText] = useState(() => recipeOf(view));
  const [error, setError] = useState<RecipeError | null>(null);
  const apply = () => {
    const read = parseRecipe(text, view.kind);
    if ("error" in read) return setError(read.error);
    onApply(read.recipe);
    onClose();
  };
  return (
    <form
      className="flex min-h-0 flex-1 flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
      onKeyDown={(event) => {
        if (isImeComposing(event)) return;
        if (event.key === "Escape") onClose();
      }}
    >
      <Textarea
        autoFocus
        value={text}
        spellCheck={false}
        aria-label={t(($) => $.recipe.title)}
        aria-invalid={!!error}
        onChange={(event) => {
          setText(event.target.value);
          setError(null);
        }}
        className="min-h-40 flex-1 resize-none bg-surface-hover font-mono text-micro"
      />
      {error && (
        <p role="alert" className="text-caption text-destructive">
          {t(($) => $.recipe.error[error.key], { at: "at" in error ? error.at : 0 })}
          {error.key === "syntax" && <span className="block text-muted-foreground">{error.detail}</span>}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" size="xs" variant="ghost" onClick={onClose}>
          {t(($) => $.recipe.close)}
        </Button>
        <Button type="submit" size="xs">
          {t(($) => $.recipe.apply)}
        </Button>
      </div>
    </form>
  );
}
