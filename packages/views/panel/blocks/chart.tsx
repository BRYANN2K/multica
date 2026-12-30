"use client";

import { BarChart3 } from "@multica/ui/icons";
import { useLocale, useT } from "../../i18n";
import { listOf, numberOf, recordOf, textOf } from "./config";
import { BlockFrame, ROW, type BlockProps } from "./frame";

/** Bars by default; `kind: "line"` for points that follow an order. */
export function ChartBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const locale = useLocale();
  const series = listOf(block.config?.points).flatMap((point) => {
    const record = recordOf(point);
    const value = numberOf(record.value);
    return value === null ? [] : [{ label: textOf(record.label) ?? "", value }];
  });
  if (series.length === 0) return null;
  const top = Math.max(...series.map((p) => p.value), 0);
  const bottom = Math.min(...series.map((p) => p.value), 0);
  const span = top - bottom || 1;
  const number = new Intl.NumberFormat(locale);
  const unit = textOf(block.config?.unit);
  const format = (value: number) => (unit ? `${number.format(value)} ${unit}` : number.format(value));
  const line = block.config?.kind === "line" && series.length > 1;
  return (
    <BlockFrame block={block} title={t(($) => $.block.chart)} icon={BarChart3}>
      {line ? (
        <figure>
          <svg
            viewBox="0 0 100 40"
            preserveAspectRatio="none"
            className="h-16 w-full overflow-visible"
            role="img"
            aria-label={series.map((p) => `${p.label} ${format(p.value)}`).join(", ")}
          >
            <polyline
              points={series.map((p, i) => `${(i / (series.length - 1)) * 100},${40 - ((p.value - bottom) / span) * 40}`).join(" ")}
              fill="none"
              className="stroke-brand"
              strokeWidth={1.5}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <figcaption className="flex justify-between gap-2 text-caption text-muted-foreground">
            <span className="truncate">{series[0]!.label}</span>
            <span className="truncate">{series.at(-1)!.label}</span>
          </figcaption>
        </figure>
      ) : (
        series.map((point, index) => (
          <div key={index} className={ROW}>
            <span className="w-24 shrink-0 truncate" title={point.label}>
              {point.label}
            </span>
            <svg className="h-1.5 min-w-0 flex-1" aria-hidden>
              <rect width="100%" height="100%" rx="3" className="fill-muted" />
              <rect width={`${(Math.max(0, point.value) / (top || 1)) * 100}%`} height="100%" rx="3" className="fill-brand" />
            </svg>
            <span className="shrink-0 text-muted-foreground tabular-nums">{format(point.value)}</span>
          </div>
        ))
      )}
    </BlockFrame>
  );
}
