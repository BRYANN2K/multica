// Entry point of the worker that builds the place, off the main thread.
import { buildPlace } from "./place";

const steps = buildPlace();
let step = steps.next();
while (!step.done) step = steps.next();
postMessage(step.value, { transfer: [step.value.buffer as ArrayBuffer] });
