import { buildPlace } from "./place";

/** How long one step may hold the main thread when there is no worker. */
const SLICE_MS = 6;

let kept: Promise<Float32Array> | null = null;

function inWorker(): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./place-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<Float32Array>) => {
      worker.terminate();
      resolve(event.data);
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message));
    };
  });
}

function inSlices(): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const steps = buildPlace();
    const slice = () => {
      try {
        const until = performance.now() + SLICE_MS;
        do {
          const step = steps.next();
          if (step.done) return resolve(step.value);
        } while (performance.now() < until);
        setTimeout(slice);
      } catch (error) {
        reject(error);
      }
    };
    setTimeout(slice);
  });
}

/** The points of the place: built once per session, then kept in memory. */
export function loadPlace(): Promise<Float32Array> {
  if (!kept) {
    // A platform without workers, or one that refuses this one, builds it here.
    kept = (typeof Worker === "undefined" ? inSlices() : inWorker().catch(inSlices)).catch((error: unknown) => {
      kept = null;
      throw error;
    });
  }
  return kept;
}
