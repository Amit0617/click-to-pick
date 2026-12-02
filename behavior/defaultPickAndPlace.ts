/**
 * Default single-target pick-and-place behavior.
 *
 * This is intentionally a behavior definition, not a robotics implementation.
 * The agent supplied to BehaviorTreeRunner provides the action functions.
 * Each motion action should be non-blocking and return RUNNING until its
 * interpolation/IK operation has completed.
 */
export const DEFAULT_PICK_AND_PLACE_TREE = `root {
  sequence {
    action [MoveAboveTarget]
    action [MoveToPreGrasp]
    action [OpenGripper]
    action [MoveToGrasp]
    wait [500]
    action [CloseGripper]
    wait [500]
    action [LiftTarget]
    action [MoveToDropoff]
    action [MoveToRelease]
    action [OpenGripper]
    wait [500]
    action [RetreatFromDropoff]
    action [CompleteTarget]
  }
}`;

/** Stable action identifiers for editor palettes and validation. */
export const PICK_AND_PLACE_ACTIONS = [
  "MoveAboveTarget",
  "MoveToPreGrasp",
  "OpenGripper",
  "MoveToGrasp",
  "CloseGripper",
  "LiftTarget",
  "MoveToDropoff",
  "MoveToRelease",
  "RetreatFromDropoff",
  "CompleteTarget",
] as const;

export type PickAndPlaceAction = (typeof PICK_AND_PLACE_ACTIONS)[number];
