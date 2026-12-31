/**
 * The light of an agent: a small body of points made from letters. Stored on
 * the agent as `light`; null means "made from the name", so every agent has one
 * without anybody choosing it.
 */
export interface AgentLight {
  /** Letters that shape the body. Absent: the agent's name. */
  letters?: string;
  /** Picks another body for the same letters. 0 to 9999. */
  seed?: number;
  /** How the threads are laid: 0 to 4. Absent: from the letters. */
  weave?: number;
  /** Color, in degrees of the oklch wheel, 0 to 359. Absent: from the letters. */
  hue?: number;
  /** The owner shows the uploaded picture instead; the light is kept meanwhile. */
  picture?: boolean;
}
