"use client";

// A task that goes from one studio to another: one wave in the color of the
// studio it left, then one in the color of the studio it entered. Draws nothing.

import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { projectPipelineOptions } from "@multica/core/factory/queries";
import { beatPlace } from "@multica/core/window";
import { hueOfHex, studioMove } from "./dock-model";
import { useStudioList } from "./use-studios";

/** The place reads two waves closer than this as one. */
const APART_MS = 400;

export function StudioBeats({ wsId, projectId }: { wsId: string; projectId: string }) {
  const { data } = useQuery(projectPipelineOptions(wsId, projectId));
  const studios = useStudioList(wsId, data?.studios);
  const hexes = useRef(studios);
  hexes.current = studios;
  const before = useRef<{ projectId: string; counts: { key: string; total: number }[] } | null>(null);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    if (!data) return;
    const counts = data.studios.map((studio) => ({ key: studio.step_key, total: studio.total }));
    const was = before.current;
    before.current = { projectId, counts };
    const move = was?.projectId === projectId ? studioMove(was.counts, counts) : null;
    if (!move) return;
    // After the wave the change of status itself sends.
    [move.from, move.to].forEach((key, index) => {
      timers.current.push(
        window.setTimeout(
          () => beatPlace({ kind: "step", lane: key, hue: hueOfHex(hexes.current.find((s) => s.key === key)?.hex) }),
          APART_MS * (index + 1),
        ),
      );
    });
  }, [data, projectId]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  return null;
}
