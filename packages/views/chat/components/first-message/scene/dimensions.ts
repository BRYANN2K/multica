/** The place, in metres: x to the right, y up, z ahead of the person at the start. */
export const DOOR = { z: 7, halfWidth: 1.22, height: 3.15 } as const;
export const CHAMBER_Z = 15.5;
export const SHRINE = { scale: 1.5, y: 1.27, z: 12.6, yaw: 0.42 } as const;
/** Where the light rests, inside the shrine. */
export const LIGHT_Y = SHRINE.y - 0.25 * SHRINE.scale;
export const EYE_HEIGHT = 1.6;

/** What a point belongs to: the shader treats each its own way. */
export const KIND = { hall: 0, chamber: 1, shrine: 2, beam: 4, soul: 5 } as const;

/** Floats per point: x, y, z, size, light, tall, kind, seed. */
export const STRIDE = 8;
