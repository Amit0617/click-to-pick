/**
 * Transitional default scenario.
 *
 * The legacy animator is intentionally wrapped as one asynchronous leaf while
 * its internal motion phases are extracted into independent behavior actions.
 */
export const DEFAULT_PICK_AND_PLACE_TREE = `root {
  action [ExecutePickAndPlaceBatch]
}`;

/** Action identifiers reserved for the extracted robotics action library. */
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
