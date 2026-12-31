/**
 * Lets the app draw an agent in place of its stored picture, wherever the base
 * avatar shows one. The app registers how; with nothing registered, the avatar
 * keeps the picture it was given.
 */

import { useSyncExternalStore } from "react";

export interface ActorPictureInput {
  name: string;
  avatarUrl?: string | null;
  /** Diameter in pixels. */
  size: number;
}

export type ActorPictureSource = (input: ActorPictureInput) => string | null;

// The last one registered answers; leaving gives the word back to the one before.
const sources: ActorPictureSource[] = [];
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};

export function addActorPictureSource(source: ActorPictureSource): () => void {
  sources.push(source);
  changed();
  return () => {
    const at = sources.indexOf(source);
    if (at >= 0) sources.splice(at, 1);
    changed();
  };
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useActorPicture(input: ActorPictureInput, enabled: boolean): string | null {
  return useSyncExternalStore(
    subscribe,
    () => (enabled ? (sources.at(-1)?.(input) ?? null) : null),
    () => null,
  );
}
