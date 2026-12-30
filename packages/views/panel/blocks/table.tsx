"use client";

import { Table2 } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { listOf, textOf } from "./config";
import { BlockFrame, type BlockProps } from "./frame";

export function TableBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const columns = listOf(block.config?.columns).map((c) => textOf(c) ?? "");
  const rows = listOf(block.config?.rows)
    .filter(Array.isArray)
    .map((row: unknown[]) => row.map((cell) => textOf(cell) ?? ""));
  if (rows.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.table)} icon={Table2}>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-caption tabular-nums">
          {columns.length > 0 && (
            <thead>
              <tr>
                {columns.map((column, index) => (
                  <th key={index} scope="col" className="pr-2 pb-1 font-medium text-muted-foreground last:pr-0">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                {row.map((cell, at) => (
                  <td key={at} className="py-0.5 pr-2 align-top last:pr-0">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </BlockFrame>
  );
}
