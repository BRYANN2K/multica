import { hall } from "./hall";
import { PointCloud } from "./points";
import { createRandom } from "./random";
import { shrine } from "./shrine";

/** Every point of the place, built step by step so a caller can breathe between steps. */
export function* buildPlace(): Generator<void, Float32Array> {
  const random = createRandom(7);
  const cloud = new PointCloud(random);
  yield* hall(cloud, random);
  yield* shrine(cloud, random);
  return cloud.take();
}
