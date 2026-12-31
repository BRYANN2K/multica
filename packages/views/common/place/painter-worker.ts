// Entry point of the worker that draws the place, off the page's thread.
import { createPainter, type Canvases, type Painter, type ToPainter } from "./painter";

export type ToWorker = { type: "open"; canvases: Canvases; still: boolean } | ToPainter;

let painter: Painter | null = null;

self.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  if (message.type === "open") painter = createPainter(message.canvases, message.still, (out) => self.postMessage(out));
  else painter?.send(message);
};
