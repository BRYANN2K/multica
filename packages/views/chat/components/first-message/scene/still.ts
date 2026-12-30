import { DOOR, STRIDE } from "./dimensions";
import { cssColor, effortColor, type ScenePalette } from "./palette";
import type { SceneFrame } from "./simulation";

/** Without WebGL2: the ground, the door and the light, drawn flat and left still. */
export function drawStill(
  context: CanvasRenderingContext2D,
  frame: SceneFrame,
  palette: ScenePalette,
  soul: Float32Array,
): void {
  const { width, height, camera, focal, horizon, core } = frame;
  const project = (x: number, y: number, z: number): [number, number] => {
    const depth = Math.max(0.4, z - camera[2]);
    return [frame.centre + ((x - camera[0]) / depth) * focal, horizon - ((y - camera[1]) / depth) * focal];
  };
  const glow = effortColor(palette, frame.effort);

  context.globalAlpha = 1;
  context.fillStyle = cssColor(palette.ground);
  context.fillRect(0, 0, width, height);

  context.strokeStyle = cssColor(palette.mid, 0.7);
  context.lineWidth = 2;
  context.setLineDash([1, 4]);
  for (const grow of [1, 1.16]) {
    const half = DOOR.halfWidth * grow;
    const top = DOOR.height * grow;
    context.beginPath();
    context.moveTo(...project(-half, 0, DOOR.z));
    context.lineTo(...project(-half, top, DOOR.z));
    context.lineTo(...project(half, top, DOOR.z));
    context.lineTo(...project(half, 0, DOOR.z));
    context.stroke();
  }
  context.setLineDash([]);

  const halo = context.createRadialGradient(core.x, core.y, 0, core.x, core.y, core.radius * 2);
  halo.addColorStop(0, cssColor(glow, 0.4));
  halo.addColorStop(1, cssColor(glow, 0));
  context.fillStyle = halo;
  context.fillRect(core.x - core.radius * 2, core.y - core.radius * 2, core.radius * 4, core.radius * 4);

  context.fillStyle = cssColor(glow);
  for (let at = 0; at < soul.length; at += STRIDE) {
    const z = soul[at + 2]!;
    const [x, y] = project(
      frame.light[0] + soul[at]! * frame.radius,
      frame.light[1] + soul[at + 1]! * frame.radius,
      frame.light[2] + z * frame.radius,
    );
    context.globalAlpha = 0.35 + 0.45 * Math.max(0, -z);
    context.fillRect(x, y, 1.2, 1.2);
  }
  context.globalAlpha = 1;
}
