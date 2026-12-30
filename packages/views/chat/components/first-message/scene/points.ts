import { STRIDE } from "./dimensions";

/** A growing list of points, in the layout the renderer reads. */
export class PointCloud {
  private data = new Float32Array(STRIDE * 65536);
  private length = 0;

  constructor(private readonly random: () => number) {}

  put(x: number, y: number, z: number, size: number, light: number, tall: number, kind: number): void {
    if (this.length === this.data.length) {
      const larger = new Float32Array(this.length * 2);
      larger.set(this.data);
      this.data = larger;
    }
    const at = this.length;
    this.data[at] = x;
    this.data[at + 1] = y;
    this.data[at + 2] = z;
    this.data[at + 3] = size;
    this.data[at + 4] = light;
    this.data[at + 5] = tall;
    this.data[at + 6] = kind;
    this.data[at + 7] = this.random();
    this.length += STRIDE;
  }

  take(): Float32Array {
    return this.data.slice(0, this.length);
  }
}
