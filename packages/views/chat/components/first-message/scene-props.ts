/** What the first-message screen tells the place drawn behind it. */
export interface FirstSceneProps {
  /** From `soulNameOf`: the body of light in the middle of the place. */
  soul: string;
  /** 0 to 1, null when the model has no levels. */
  effort: number | null;
  /** The person is choosing an agent: the light comes out, large, in front. */
  picking: boolean;
  /** Something is typed or open: the place wakes up. */
  awake: boolean;
  /** Goes up by one per key typed: each sends a wave through the place. */
  beat: number;
  /** Top of the message box, in pixels from the top of the scene. The light never goes under it. */
  boxTop: number;
  /** Band kept calm behind the title, in pixels from the top of the scene. Null when no title shows. */
  title: { top: number; bottom: number } | null;
  /** The message left: the camera goes through the door, then `onArrived` is called once. */
  leaving: boolean;
  onArrived: () => void;
  /**
   * The room left free by what stands over the scene, in pixels from its left
   * edge: the door, the light and the title share its middle. Absent: all of it.
   */
  room?: { left: number; right: number };
  className?: string;
}
