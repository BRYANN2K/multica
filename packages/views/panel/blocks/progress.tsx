"use client";

import { CircleCheck } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { listOf, numberOf, recordOf, textOf } from "./config";
import { BlockFrame, Meter, type BlockProps } from "./frame";

export function ProgressBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const items = listOf(block.config?.items).flatMap((item) => {
    const record = recordOf(item);
    const value = numberOf(record.value);
    const max = numberOf(record.max);
    return value !== null && max !== null && max > 0 ? [{ label: textOf(record.label) ?? "", value, max }] : [];
  });
  if (items.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.progress)} icon={CircleCheck}>
      {items.map(({ label, value, max }, index) => (
        <Meter key={index} label={label} percent={(value / max) * 100} value={t(($) => $.progress.of, { done: value, total: max })} />
      ))}
    </BlockFrame>
  );
}
