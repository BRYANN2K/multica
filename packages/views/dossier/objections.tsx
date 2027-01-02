"use client";

/**
 * What is held against a section. Open ones stand under its words; settled ones
 * are folded. They stop nobody: a person decides with them in view.
 */

import { useState } from "react";
import { toast } from "sonner";
import { clientErrorMessage } from "@multica/core/api";
import type { DossierObjection } from "@multica/core/dossier";
import { useObjectToDossierSection } from "@multica/core/dossier/queries";
import { isImeComposing } from "@multica/core/utils";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { ChevronDown, ChevronRight } from "@multica/ui/icons";
import { useT } from "../i18n";

interface ObjectionProps {
  issueId: string;
  sectionKey: string;
}

export function Objections({ issueId, sectionKey, objections, readOnly }: ObjectionProps & { objections: readonly DossierObjection[]; readOnly: boolean }) {
  const { t } = useT("dossier");
  const write = useObjectToDossierSection(issueId);
  const [shown, setShown] = useState(false);
  const open = objections.filter((o) => !o.settled);
  const settled = objections.filter((o) => o.settled);
  if (objections.length === 0) return null;
  const words = (o: DossierObjection) => t(($) => $.objection.by, { name: o.by, text: o.text });
  const answers = (o: DossierObjection) =>
    o.answers?.map((a, i) => (
      <p key={i} dir="auto" className="ml-3 break-words text-muted-foreground">
        {t(($) => $.objection.answer, { name: a.by, text: a.text })}
      </p>
    ));
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-label">
      {open.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-1.5">
          {open.map((o) => (
            <li key={o.number} className="flex min-w-0 items-start gap-2 text-warning">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p dir="auto" className="break-words">{words(o)}</p>
                {answers(o)}
              </div>
              {!readOnly && (
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={t(($) => $.objection.settle_this, { name: o.by, text: o.text })}
                  disabled={write.isPending}
                  className="-my-0.5 shrink-0 text-muted-foreground opacity-0 transition-opacity duration-100 group-focus-within/section:opacity-100 group-hover/section:opacity-100 [@media(hover:none)]:opacity-100"
                  onClick={() =>
                    void write
                      .mutateAsync({ key: sectionKey, settle: o.number })
                      .catch((error: unknown) => toast.error(t(($) => $.objection.failed), { description: clientErrorMessage(error) }))
                  }
                >
                  {t(($) => $.objection.settle)}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {settled.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={shown}
            onClick={() => setShown(!shown)}
            className="flex items-center gap-1 self-start rounded-xs text-caption text-muted-foreground hover:text-foreground"
          >
            {shown ? <ChevronDown aria-hidden className="size-3" /> : <ChevronRight aria-hidden className="size-3" />}
            {t(($) => $.objection.settled, { count: settled.length })}
          </button>
          {shown && (
            <ul className="flex min-w-0 flex-col gap-1 text-muted-foreground">
              {settled.map((o) => (
                <li key={o.number} className="flex min-w-0 flex-col gap-1">
                  <p dir="auto" className="break-words">{words(o)}</p>
                  {answers(o)}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

/** Says why, in one line, under the reader's own name. */
export function ObjectForm({ issueId, sectionKey, title, onClose }: ObjectionProps & { title: string; onClose: () => void }) {
  const { t } = useT("dossier");
  const write = useObjectToDossierSection(issueId);
  const [text, setText] = useState("");
  const say = () => {
    if (!text.trim() || write.isPending) return;
    void write
      .mutateAsync({ key: sectionKey, text: text.trim() })
      .then(onClose, (error: unknown) => toast.error(t(($) => $.objection.failed), { description: clientErrorMessage(error) }));
  };
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Input
        autoFocus
        dir="auto"
        value={text}
        maxLength={1000}
        aria-label={t(($) => $.objection.object, { name: title })}
        placeholder={t(($) => $.objection.why)}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (isImeComposing(event)) return;
          if (event.key === "Enter") {
            event.preventDefault();
            say();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
        className="h-7 min-w-0 flex-1"
      />
      <Button size="xs" disabled={!text.trim() || write.isPending} onClick={say}>{t(($) => $.objection.say)}</Button>
      <Button size="xs" variant="ghost" onClick={onClose}>{t(($) => $.view.cancel)}</Button>
    </div>
  );
}
