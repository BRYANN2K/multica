import type { PlaceSpot } from "@multica/core/window";

/** What the first-message screen tells the place drawn behind it. */
export interface FirstSceneProps {
  /** From `soulNameOf`: the body of light in the middle of the place. */
  soul: string;
  /** The color of the light, in oklch degrees, when the person chose one. */
  hue?: number;
  /** 0 to 1, null when the model has no levels. */
  effort: number | null;
  /** The person is choosing an agent: the light comes out, large, in front. */
  picking: boolean;
  /** Something is typed or open: the place wakes up. */
  awake: boolean;
  /** Goes up by one per key typed: each sends a wave through the place. */
  beat: number;
  /** Top of the message box, in pixels from the top of the place. The light never goes under it. */
  boxTop: number;
  /** The message left: the camera goes through the light, then `onArrived` is called once. */
  leaving: boolean;
  onArrived: () => void;
  /**
   * The room left free by what stands over the place, in pixels from its left
   * edge: the shrine and the light share its middle. Absent: all of it.
   */
  room?: { left: number; right: number };
  /** Where the first answer shows, in viewport pixels: the light lands there. */
  land?: () => PlaceSpot | null;
  /** Drawn behind the whole window, by its frame: nothing is drawn here. */
  framed?: boolean;
  className?: string;
}
