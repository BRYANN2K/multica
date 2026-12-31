"use client";

import { useState } from "react";
import { isImeComposing } from "@multica/core/utils";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Input } from "@multica/ui/components/ui/input";
import { useT } from "../i18n";
import { StepGlyph } from "./step-glyph";
import { useFactoryNames } from "./use-factory";

/**
 * A new step is a status of the workspace not yet in this factory, or a status
 * of its own, created when publishing (admins only).
 */
export function AddStepDialog({
  open,
  available,
  canCreateStatus,
  onClose,
  onExisting,
  onNew,
}: {
  open: boolean;
  available: readonly string[];
  canCreateStatus: boolean;
  onClose: () => void;
  onExisting: (statusKey: string) => void;
  onNew: (name: string) => void;
}) {
  const { t } = useT("factory");
  const names = useFactoryNames();
  const [value, setValue] = useState("");
  const wanted = value.trim().toLocaleLowerCase();
  const found = available.filter((key) => !wanted || names.labelOf(key).toLocaleLowerCase().includes(wanted));
  const exact = available.find((key) => names.labelOf(key).toLocaleLowerCase() === wanted);
  const submit = () => {
    if (!wanted) return;
    if (exact) onExisting(exact);
    else if (canCreateStatus) onNew(value.trim());
    else if (found[0]) onExisting(found[0]);
    else return;
    setValue("");
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        setValue("");
        onClose();
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t(($) => $.edit.add_step)}</DialogTitle>
        </DialogHeader>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Input
            autoFocus
            maxLength={64}
            value={value}
            aria-label={t(($) => $.edit.name_placeholder)}
            placeholder={t(($) => $.edit.name_placeholder)}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => isImeComposing(e) && e.stopPropagation()}
          />
          <Button type="submit" disabled={!wanted || (!canCreateStatus && found.length === 0)}>
            {t(($) => $.edit.add)}
          </Button>
        </form>
        {found.length > 0 ? (
          <div className="space-y-1">
            <p className="text-caption text-muted-foreground">{t(($) => $.edit.existing)}</p>
            <ul className="max-h-56 overflow-y-auto">
              {found.map((key) => (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => {
                      onExisting(key);
                      setValue("");
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-body hover:bg-accent"
                  >
                    <StepGlyph statusKey={key} status={names.statusOf(key)} size="sm" />
                    <span className="min-w-0 truncate">{names.labelOf(key)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          !canCreateStatus && <p className="text-caption text-muted-foreground">{t(($) => $.edit.no_status_left)}</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
